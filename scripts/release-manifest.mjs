#!/usr/bin/env node
/* Manifesto de release assinado (docs/BEST_PRACTICES.md, "Releases").

   O formato e a verificação são os de electron/update-verify.cjs, a mesma
   função que o app usa antes de instalar: este script nunca define outro.

   Uso:
     pnpm release:manifest create --dir <pasta> --version <X.Y.Z[-beta.N]> [--minimum <versão>] [--out <arquivo>]
     pnpm release:manifest sign --manifest <arquivo> (--key-file <arquivo> | --key-env <VARIÁVEL>)
     pnpm release:manifest verify --manifest <arquivo> --public-key <arquivo>

   `create` lista os arquivos da pasta (sem subpastas, sem o próprio manifesto
   e a assinatura) com nome, tamanho e SHA-256. `sign` grava `<manifesto>.sig`
   (Ed25519 em base64); a chave privada vem de um arquivo ou de uma variável
   de ambiente e nunca é impressa. `verify` confere assinatura e formato com a
   chave pública. */

import { createHash, createPrivateKey, createPublicKey, sign as signBytes, verify as verifyBytes } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const update = require('../electron/update-verify.cjs');

const SKIPPED = new Set([update.MANIFEST_ASSET_NAME, update.MANIFEST_SIGNATURE_ASSET_NAME]);

/** Monta o texto do manifesto a partir de `{ name, bytes }`. Lança erro se o resultado não passar em `parseManifest`. */
export function buildManifest({ files, version, minimumVersion = '0.0.0' }) {
  const channel = update.channelOfVersion(version);
  if (!channel) throw new Error(`Versão inválida: use X.Y.Z ou X.Y.Z-beta.N (recebido "${version}").`);
  const assets = files
    .filter((file) => !SKIPPED.has(file.name))
    .map((file) => ({ name: file.name, size: file.bytes.length, sha256: createHash('sha256').update(file.bytes).digest('hex') }))
    .sort((left, right) => left.name.localeCompare(right.name));
  const manifest = { schema: update.MANIFEST_SCHEMA, repository: update.OFFICIAL_REPOSITORY, version, channel, minimumVersion, assets };
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  if (!update.parseManifest(text)) throw new Error('O manifesto gerado é inválido: confira a versão mínima (menor que a versão) e os nomes dos arquivos.');
  return text;
}

/** Assina o texto exato do manifesto. Devolve a assinatura em base64. */
export function signManifest(manifestText, privateKeyPem) {
  if (!update.parseManifest(manifestText)) throw new Error('O manifesto é inválido; nada foi assinado.');
  const key = createPrivateKey(privateKeyPem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('A chave de release precisa ser Ed25519.');
  return signBytes(null, update.manifestSigningPayload(manifestText), key).toString('base64');
}

/** Confere só a assinatura e o formato, sem versão instalada (uso do mantenedor e do CI). */
export function verifyManifestSignature(manifestText, signatureBase64, publicKeyPem) {
  const key = createPublicKey(publicKeyPem);
  if (key.asymmetricKeyType !== 'ed25519') return false;
  try {
    return verifyBytes(null, update.manifestSigningPayload(manifestText), key, Buffer.from(signatureBase64.trim(), 'base64')) && update.parseManifest(manifestText) !== null;
  } catch {
    return false;
  }
}

function readFiles(directory) {
  return readdirSync(directory)
    .filter((name) => statSync(path.join(directory, name)).isFile())
    .map((name) => ({ name, bytes: readFileSync(path.join(directory, name)) }));
}

const option = (argv, name) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};

function main([command, ...argv]) {
  try {
    if (command === 'create') {
      const directory = option(argv, '--dir');
      const version = option(argv, '--version');
      if (!directory || !version) throw new Error('Use: create --dir <pasta> --version <versão> [--minimum <versão>] [--out <arquivo>]');
      const out = option(argv, '--out') ?? path.join(directory, update.MANIFEST_ASSET_NAME);
      const text = buildManifest({ files: readFiles(directory), version, minimumVersion: option(argv, '--minimum') ?? '0.0.0' });
      writeFileSync(out, text);
      process.stdout.write(`Manifesto gravado em ${out}.\n`);
      return 0;
    }
    if (command === 'sign') {
      const manifest = option(argv, '--manifest');
      const keyFile = option(argv, '--key-file');
      const keyEnv = option(argv, '--key-env');
      if (!manifest || (!keyFile && !keyEnv)) throw new Error('Use: sign --manifest <arquivo> (--key-file <arquivo> | --key-env <VARIÁVEL>)');
      const pem = keyFile ? readFileSync(keyFile, 'utf8') : process.env[keyEnv];
      if (!pem) throw new Error('A chave privada está vazia; nada foi assinado.');
      writeFileSync(`${manifest}.sig`, `${signManifest(readFileSync(manifest, 'utf8'), pem)}\n`);
      process.stdout.write(`Assinatura gravada em ${manifest}.sig.\n`);
      return 0;
    }
    if (command === 'verify') {
      const manifest = option(argv, '--manifest');
      const publicKey = option(argv, '--public-key');
      if (!manifest || !publicKey) throw new Error('Use: verify --manifest <arquivo> --public-key <arquivo>');
      const valid = verifyManifestSignature(readFileSync(manifest, 'utf8'), readFileSync(`${manifest}.sig`, 'utf8'), readFileSync(publicKey, 'utf8'));
      process.stdout.write(valid ? 'Assinatura e formato conferidos.\n' : 'Assinatura ou formato inválidos.\n');
      return valid ? 0 : 1;
    }
    throw new Error('Comandos: create, sign, verify.');
  } catch (error) {
    // Só a mensagem: nunca o conteúdo da chave.
    process.stderr.write(`${error instanceof Error ? error.message : 'Falha no manifesto.'}\n`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
