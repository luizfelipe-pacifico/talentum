import test from 'node:test';
import assert from 'node:assert/strict';
import { hkdfSync, randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/* Defeito (docs/SECURITY.md, item aberto 28): a chave do dispositivo
   (`talentum-local.key`, ADR 0003), que protege as chaves Pix próprias, ficava
   em claro ao lado do banco cifrado. Quem copiasse a pasta de dados tinha a
   chave sem precisar da senha, ao contrário do banco. Agora o arquivo é
   embrulhado com uma subchave da chave do banco (DEK): sem desbloquear, ele
   não abre. Arquivos antigos em claro (e os que voltam de pontos de
   restauração antigos) são embrulhados no desbloqueio, sem mudar a chave, para
   que as chaves Pix já gravadas continuem legíveis. Valores sintéticos. */

const directory = await mkdtemp(join(tmpdir(), 'talentum-device-key-'));
const databaseFile = join(directory, 'talentum-local.db');
process.env.DATABASE_URL = `file:${databaseFile}`;
process.env.TALENTUM_LOCAL_KEY_FILE = join(directory, 'talentum-local.key');
process.env.TALENTUM_MIGRATIONS_DIR = resolve(new URL('../../prisma/migrations', import.meta.url).pathname);

const localKey = await import('../../src/server/local-key.ts');
const session = await import('../../src/server/vault/session.ts');
const database = await import('../../src/server/vault/database.ts');

const keyFile = process.env.TALENTUM_LOCAL_KEY_FILE;
const pixIndexOf = (raw) => Buffer.from(hkdfSync('sha256', raw, 'talentum-local-key-v1', 'pix-index', 32));

test.after(async () => {
  await session.resetVaultRuntime();
  await rm(directory, { recursive: true, force: true });
});

test('a chave criada no cofre aberto fica embrulhada pela DEK no disco', async () => {
  await session.resetVaultRuntime();
  await rm(keyFile, { force: true });
  localKey.resetLocalKeyCache();
  const dek = randomBytes(32);
  session.unlockWith(dek, 10);

  const index = await localKey.deriveKey('pix-index');
  const stored = await readFile(keyFile);
  assert.ok(localKey.isWrappedDeviceKey(stored), 'arquivo no formato embrulhado');
  const raw = localKey.unwrapDeviceKey(stored, dek);
  assert.equal(raw?.length, 32);
  assert.ok(!stored.includes(raw), 'a chave em claro não aparece no arquivo');
  assert.deepEqual(index, pixIndexOf(raw), 'a subchave continua sendo derivada da mesma chave');
  assert.equal(localKey.unwrapDeviceKey(stored, randomBytes(32)), null, 'outra DEK não abre o arquivo');

  await session.lock();
  await assert.rejects(localKey.deriveKey('pix-index'), { code: 'VAULT_LOCKED' }, 'bloqueado, a chave não é usada nem criada');
});

test('o arquivo antigo em claro é embrulhado no desbloqueio, com a mesma chave', async () => {
  await session.resetVaultRuntime();
  localKey.resetLocalKeyCache();
  const legacy = randomBytes(32);
  await writeFile(keyFile, legacy, { mode: 0o600 });
  const dek = randomBytes(32);

  // O desbloqueio abre o banco; a abertura embrulha a chave antiga.
  await database.openDatabase(dek, databaseFile);
  session.unlockWith(dek, 10);

  const stored = await readFile(keyFile);
  assert.ok(localKey.isWrappedDeviceKey(stored), 'embrulhado na abertura');
  assert.ok(!stored.includes(legacy), 'nenhum byte da chave antiga em claro');
  assert.deepEqual(localKey.unwrapDeviceKey(stored, dek), legacy, 'a chave é a mesma: as chaves Pix gravadas continuam legíveis');
  assert.deepEqual(await localKey.deriveKey('pix-index'), pixIndexOf(legacy));

  // O backup cifrado leva a chave em claro dentro do arquivo cifrado com senha, para restaurar em outro cofre.
  assert.deepEqual(await localKey.exportDeviceKey(), legacy);
  await session.lock();
});

test('uma chave em claro restaurada de um ponto antigo continua legível e é embrulhada', async () => {
  await session.resetVaultRuntime();
  // Cofre recriado: a chave embrulhada pela DEK anterior não abre mais e é guardada ao lado, não apagada.
  const dek = randomBytes(32);
  const restoredDatabase = join(directory, 'restaurado.db');
  await database.openDatabase(dek, restoredDatabase);
  session.unlockWith(dek, 10);
  const names = await readdir(directory);
  assert.ok(names.some((name) => name.startsWith('talentum-local.key.unreadable-')), 'a chave de outra DEK foi guardada ao lado');
  assert.ok(!names.includes('talentum-local.key'));
  await localKey.deriveKey('pix-index');
  const current = localKey.unwrapDeviceKey(await readFile(keyFile), dek);
  assert.equal(current?.length, 32, 'uma chave nova, embrulhada pela DEK atual');

  // A restauração agendada troca o arquivo da chave pelo do ponto (cópia byte a byte, em claro nos pontos antigos).
  const fromOldPoint = randomBytes(32);
  await writeFile(keyFile, fromOldPoint, { mode: 0o600 });
  localKey.resetLocalKeyCache();
  assert.deepEqual(await localKey.deriveKey('pix-index'), pixIndexOf(fromOldPoint), 'lida mesmo antes do embrulho');
  assert.ok(localKey.isWrappedDeviceKey(await readFile(keyFile)), 'e embrulhada no primeiro uso');
  await writeFile(keyFile, fromOldPoint, { mode: 0o600 });
  await database.openDatabase(dek, restoredDatabase);
  assert.deepEqual(localKey.unwrapDeviceKey(await readFile(keyFile), dek), fromOldPoint, 'ou na abertura seguinte do banco');
  assert.notDeepEqual(fromOldPoint, current);
  await session.lock();
});
