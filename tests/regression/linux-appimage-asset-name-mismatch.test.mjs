import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installerAssetName } from '../../src/server/updates.ts';

/* O aviso de nova versão procurava `Talentum-<v>-Linux-x64.AppImage`, mas o
   electron-builder chama a arquitetura do AppImage de `x86_64`
   (`Talentum-<v>-Linux-x86_64.AppImage`, docs/BEST_PRACTICES.md, "Releases").
   No Linux o aviso nunca achava o instalador publicado. */

test('o nome do AppImage procurado é o que o electron-builder gera', async () => {
  const { build } = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(build.linux.artifactName, 'Talentum-${version}-Linux-${arch}.${ext}');
  // `${arch}` do AppImage x64 é `x86_64` no electron-builder.
  assert.equal(installerAssetName('0.2.0', 'linux', 'x64'), 'Talentum-0.2.0-Linux-x86_64.AppImage');
});
