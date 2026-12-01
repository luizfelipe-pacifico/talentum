#!/usr/bin/env node
/* Versão, canal e instaladores esperados de uma release (workflow `Release`,
   docs/BEST_PRACTICES.md, "Releases").

   Uso:
     node scripts/release-version.mjs info        # imprime version=… e channel=… (para $GITHUB_OUTPUT)
     node scripts/release-version.mjs check-assets --dir <pasta>

   `info` lê a versão de package.json; quando o workflow roda por uma tag
   (`GITHUB_REF_TYPE=tag`), a tag precisa ser exatamente `v<versão>`. O canal
   sai da versão: `X.Y.Z` é estável, `X.Y.Z-beta.N` é beta. `check-assets`
   exige os sete instaladores com os nomes que o app procura e nenhum arquivo de
   outra versão. Valores vêm do ambiente, nunca interpolados no shell. */

import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const update = require('../electron/update-verify.cjs');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Versão e canal da release; lança erro quando a versão ou a tag não servem. */
export function releaseInfo({ version, refType, refName }) {
  const channel = update.channelOfVersion(version);
  if (!channel) throw new Error(`A versão de package.json precisa ser X.Y.Z ou X.Y.Z-beta.N (está "${version}").`);
  if (refType === 'tag' && refName !== `v${version}`) throw new Error(`A tag "${refName}" não corresponde à versão v${version} de package.json.`);
  return { version, channel };
}

/** Os instaladores de uma release, com os nomes de `build.*.artifactName`. */
export function expectedInstallers(version) {
  return [
    `Talentum-${version}-Windows-x64.exe`,
    `Talentum-${version}-macOS-arm64.dmg`,
    `Talentum-${version}-macOS-arm64.zip`,
    `Talentum-${version}-macOS-x64.dmg`,
    `Talentum-${version}-macOS-x64.zip`,
    `Talentum-${version}-Linux-x86_64.AppImage`,
    `Talentum-${version}-Linux-amd64.deb`,
  ];
}

/** Lista o que falta e o que sobra numa pasta de instaladores. */
export function checkAssets(names, version) {
  const expected = expectedInstallers(version);
  return { missing: expected.filter((name) => !names.includes(name)), unexpected: names.filter((name) => !expected.includes(name)) };
}

function main([command, ...argv]) {
  try {
    const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    if (command === 'info') {
      const info = releaseInfo({ version, refType: process.env.GITHUB_REF_TYPE, refName: process.env.GITHUB_REF_NAME });
      process.stdout.write(`version=${info.version}\nchannel=${info.channel}\n`);
      return 0;
    }
    if (command === 'check-assets') {
      const index = argv.indexOf('--dir');
      const directory = index >= 0 ? argv[index + 1] : undefined;
      if (!directory) throw new Error('Use: check-assets --dir <pasta>');
      const { missing, unexpected } = checkAssets(readdirSync(directory), version);
      for (const name of missing) process.stderr.write(`Falta o instalador ${name}.\n`);
      for (const name of unexpected) process.stderr.write(`Arquivo inesperado: ${name}.\n`);
      return missing.length === 0 && unexpected.length === 0 ? 0 : 1;
    }
    throw new Error('Comandos: info, check-assets.');
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'Falha ao ler a versão.'}\n`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
