#!/usr/bin/env node
/* Gera o par de chaves Ed25519 que assina o manifesto das releases
   (docs/BEST_PRACTICES.md, "Releases"; docs/SECURITY.md, "Release integrity").

   Uso: pnpm release:keygen --out <arquivo fora do repositório>

   - grava a chave **privada** (PKCS#8 PEM) só no caminho escolhido, com modo
     0600, e nunca sobrescreve um arquivo existente;
   - recusa qualquer caminho dentro do repositório, para a chave nunca ser
     versionada por engano;
   - imprime só a chave **pública**, que vai para `UPDATE_SIGNING_PUBLIC_KEY`
     em electron/update-verify.cjs. A chave privada nunca é impressa. */

import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** `true` quando `target` fica dentro de `root` (ou é o próprio `root`). */
export function isInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Gera o par e grava a privada em `outPath`. Devolve a pública em PEM. */
export function generateReleaseKey(outPath, { root = REPOSITORY_ROOT } = {}) {
  if (typeof outPath !== 'string' || outPath.trim() === '') throw new Error('Informe onde gravar a chave privada: --out <arquivo>.');
  const target = path.resolve(outPath);
  if (isInside(root, target)) throw new Error('A chave privada não pode ficar dentro do repositório. Escolha um caminho fora dele.');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  // `wx`: falha se o arquivo existir, para nunca trocar uma chave em uso sem querer.
  writeFileSync(target, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
  return { publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), privateKeyPath: target };
}

function main(argv) {
  const index = argv.indexOf('--out');
  const out = index >= 0 ? argv[index + 1] : undefined;
  try {
    const { publicKeyPem, privateKeyPath } = generateReleaseKey(out);
    process.stdout.write(
      [
        `Chave privada gravada em ${privateKeyPath} (modo 0600). Guarde uma cópia offline; ela nunca entra no repositório.`,
        '',
        'Chave pública (cole em UPDATE_SIGNING_PUBLIC_KEY, electron/update-verify.cjs):',
        '',
        publicKeyPem.trim(),
        '',
        'Para assinar no GitHub Actions, crie o segredo RELEASE_SIGNING_KEY no ambiente "release" com o conteúdo do arquivo da chave privada.',
        '',
      ].join('\n'),
    );
    return 0;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'Falha ao gerar a chave.'}\n`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
