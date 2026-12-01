/* Chave criptográfica do dispositivo.

   Existe por uma exigência de `docs/PRODUCT.md`: uma chave PIX é CPF, CNPJ,
   telefone ou e-mail, e esses espaços de valores são pequenos e previsíveis.
   Um hash simples de CPF é quebrado por força bruta em segundos — só existem
   10^11 combinações. Por isso o índice de comparação usa **HMAC com segredo do
   dispositivo**, e o valor recuperável usa cifragem autenticada.

   A chave mora em arquivo próprio ao lado do SQLite, nunca dentro dele: se o
   banco for copiado sozinho — um backup, um arquivo esquecido numa pasta
   sincronizada — os identificadores continuam ilegíveis.

   O arquivo é embrulhado com AES-256-GCM sob a subchave `device-key` da chave
   do banco (DEK, docs/decisions/0009-local-vault-and-encrypted-database.md):
   sem a senha do cofre ele não abre, como o próprio banco. A chave em claro só
   existe na memória do backend enquanto o cofre está desbloqueado, e o cache
   é descartado no bloqueio. Arquivos antigos, de antes do embrulho (inclusive
   os que voltam de pontos de restauração antigos), continuam sendo lidos e são
   embrulhados na abertura seguinte do banco, sem trocar a chave: as chaves Pix
   já gravadas continuam legíveis. docs/decisions/0003-local-device-key.md
   (emenda de novembro de 2026); tests/regression/device-key-readable-without-unlock.test.mjs. */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { subkey } from './vault/crypto.ts';
import { currentDek, onLock } from './vault/session.ts';

const KEY_BYTES = 32;
const SALT = 'talentum-local-key-v1';

/* Formato embrulhado: cabeçalho fixo de 8 bytes, IV de 12, tag de 16 e a
   chave cifrada (32). O formato antigo é a chave crua de 32 bytes; a chance de
   uma chave aleatória começar pelo cabeçalho é de 1 em 2^64. */
const WRAPPED_MAGIC = Buffer.from('TLDKEY02', 'ascii');
const WRAPPED_BYTES = WRAPPED_MAGIC.length + 12 + 16 + KEY_BYTES;
const WRAP_AAD = Buffer.from('talentum-device-key:v2', 'utf8');

/** A chave do dispositivo só é usada com o cofre aberto. */
export class DeviceKeyLockedError extends Error {
  readonly code = 'VAULT_LOCKED';
  constructor() {
    super('VAULT_LOCKED');
    this.name = 'DeviceKeyLockedError';
  }
}

export function isWrappedDeviceKey(bytes: Buffer): boolean {
  return bytes.length === WRAPPED_BYTES && bytes.subarray(0, WRAPPED_MAGIC.length).equals(WRAPPED_MAGIC);
}

export function wrapDeviceKey(raw: Buffer, dek: Buffer): Buffer {
  const key = subkey(dek, 'device-key');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(WRAP_AAD);
  const ciphertext = Buffer.concat([cipher.update(raw.subarray(0, KEY_BYTES)), cipher.final()]);
  key.fill(0);
  return Buffer.concat([WRAPPED_MAGIC, iv, cipher.getAuthTag(), ciphertext]);
}

/** Devolve `null` quando a DEK não é a que embrulhou o arquivo ou o conteúdo foi alterado. */
export function unwrapDeviceKey(bytes: Buffer, dek: Buffer): Buffer | null {
  if (!isWrappedDeviceKey(bytes)) return null;
  const key = subkey(dek, 'device-key');
  try {
    const offset = WRAPPED_MAGIC.length;
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(offset, offset + 12));
    decipher.setAAD(WRAP_AAD);
    decipher.setAuthTag(bytes.subarray(offset + 12, offset + 28));
    return Buffer.concat([decipher.update(bytes.subarray(offset + 28)), decipher.final()]);
  } catch {
    return null;
  } finally {
    key.fill(0);
  }
}

/** Chave crua de um arquivo em qualquer um dos dois formatos. */
function rawFromFile(bytes: Buffer, dek: Buffer): Buffer {
  if (isWrappedDeviceKey(bytes)) {
    const raw = unwrapDeviceKey(bytes, dek);
    if (!raw) throw new Error('LOCAL_KEY_UNREADABLE');
    return raw;
  }
  // Formato antigo, em claro. Arquivo truncado: seguir com ele produziria chave fraca em silêncio.
  if (bytes.byteLength >= KEY_BYTES) return Buffer.from(bytes.subarray(0, KEY_BYTES));
  throw new Error('LOCAL_KEY_TOO_SHORT');
}

/** Grava por arquivo temporário e `rename`: uma queda no meio nunca deixa a chave pela metade. */
async function writeAtomically(path: string, bytes: Buffer): Promise<void> {
  const partial = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(partial, bytes, { flag: 'wx', mode: 0o600 });
  try {
    await rename(partial, path);
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
}

/**
 * Caminho do arquivo de chave.
 *
 * Derivado do `DATABASE_URL` para que chave e banco vivam juntos — inclusive
 * dentro do volume do Docker, que é o que preserva os dois entre recriações do
 * container. Prisma resolve caminho relativo a partir do diretório do schema,
 * e aqui a regra é a mesma, senão os dois apontariam para lugares diferentes.
 */
export function localKeyPath(): string {
  const override = process.env.TALENTUM_LOCAL_KEY_FILE;
  if (override && override.trim().length > 0) return override.trim();

  const url = process.env.DATABASE_URL ?? 'file:../temp/talentum-local.db';
  const raw = url.startsWith('file:') ? url.slice('file:'.length) : url;
  const databasePath = isAbsolute(raw) ? raw : resolve(process.cwd(), 'prisma', raw);

  return join(dirname(databasePath), 'talentum-local.key');
}

let cached: Promise<Buffer> | null = null;
// A chave em claro sai da memória junto com a DEK.
onLock(() => {
  cached = null;
});

/**
 * Lê a chave mestra, criando-a na primeira execução, sempre com o cofre aberto.
 *
 * A promessa é memoizada: chamadas concorrentes no mesmo processo não podem
 * gerar duas chaves e sobrescrever uma com a outra.
 */
function loadMasterKey(): Promise<Buffer> {
  if (cached) return cached;
  const dek = currentDek();
  if (!dek) return Promise.reject(new DeviceKeyLockedError());

  const loading = (async () => {
    try {
      const path = localKeyPath();

      try {
        const existing = await readFile(path);
        const raw = rawFromFile(existing, dek);
        // Arquivo antigo em claro (ou restaurado de um ponto antigo): embrulha agora.
        if (!isWrappedDeviceKey(existing)) await writeAtomically(path, wrapDeviceKey(raw, dek));
        return raw;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }

      const generated = randomBytes(KEY_BYTES);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      // `wx` falha se outro processo criou o arquivo nesse intervalo.
      try {
        await writeFile(path, wrapDeviceKey(generated, dek), { flag: 'wx', mode: 0o600 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return rawFromFile(await readFile(path), dek);
        throw error;
      }

      // Permissão restrita onde o sistema de arquivos suporta. No Windows a
      // chamada é inócua, e o controle efetivo é a ACL do diretório do usuário.
      try {
        await chmod(path, 0o600);
      } catch {
        /* sistema de arquivos sem suporte a modo POSIX */
      }

      return generated;
    } finally {
      dek.fill(0);
    }
  })();
  cached = loading;
  // Uma falha não fica memoizada: o próximo pedido tenta de novo.
  loading.catch(() => {
    if (cached === loading) cached = null;
  });
  return loading;
}

/**
 * Na abertura do banco, com a DEK em mãos: embrulha o arquivo antigo em claro.
 * Um arquivo embrulhado por outra DEK pertence a um banco que não abre mais
 * (cofre recriado); é guardado ao lado, nunca apagado em silêncio, e uma chave
 * nova é criada quando for preciso.
 */
export async function upgradeDeviceKeyFile(dek: Buffer, path = localKeyPath()): Promise<'absent' | 'wrapped' | 'upgraded' | 'set-aside'> {
  let existing: Buffer;
  try {
    existing = await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'absent';
    throw error;
  }
  cached = null;
  if (isWrappedDeviceKey(existing)) {
    if (unwrapDeviceKey(existing, dek)) return 'wrapped';
    await rename(path, `${path}.unreadable-${Date.now()}`);
    return 'set-aside';
  }
  const raw = rawFromFile(existing, dek);
  try {
    await writeAtomically(path, wrapDeviceKey(raw, dek));
  } finally {
    raw.fill(0);
  }
  return 'upgraded';
}

/**
 * Chave crua para o backup cifrado com senha (src/server/backup/encrypted.ts):
 * o arquivo de backup pode ser restaurado num cofre com outra DEK, então leva
 * a chave em claro dentro do conteúdo cifrado. `null` quando ainda não existe.
 */
export async function exportDeviceKey(): Promise<Buffer | null> {
  const dek = currentDek();
  if (!dek) throw new DeviceKeyLockedError();
  try {
    return rawFromFile(await readFile(localKeyPath()), dek);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  } finally {
    dek.fill(0);
  }
}

export type KeyPurpose = 'pix-index' | 'pix-value';

/**
 * Deriva uma subchave por finalidade.
 *
 * Separar as finalidades por HKDF impede que a chave do índice de comparação e
 * a chave de cifragem sejam a mesma: comprometer uma não entrega a outra, e
 * nenhuma delas é a chave mestra.
 */
export async function deriveKey(purpose: KeyPurpose): Promise<Buffer> {
  const master = await loadMasterKey();
  return Buffer.from(hkdfSync('sha256', master, SALT, purpose, KEY_BYTES));
}

/** Somente para teste: descarta o cache do processo. */
export function resetLocalKeyCache(): void {
  cached = null;
}
