import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/* Fusíveis do Electron (docs/SECURITY.md, item aberto 20).

   Sem `electronFuses`, o executável instalado aceitava `NODE_OPTIONS` e
   `--inspect`: qualquer programa do usuário podia abrir o Talentum com um
   depurador ou injetar código no processo principal, que tem acesso ao banco e
   à chave do dispositivo. Os fusíveis desligam isso no binário. `runAsNode`
   ficou ligado enquanto o backend empacotado subia com `ELECTRON_RUN_AS_NODE`;
   desde a migração para `utilityProcess` (item 20) ele está desligado, e o app
   vem num app.asar com validação de integridade. */

const root = new URL('../../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

test('o instalador grava os fusíveis que o app não usa como desligados', async () => {
  const { build } = JSON.parse(await read('package.json'));
  const fuses = build.electronFuses;
  assert.ok(fuses, 'build.electronFuses existe');
  assert.equal(fuses.enableNodeOptionsEnvironmentVariable, false);
  assert.equal(fuses.enableNodeCliInspectArguments, false);
  assert.equal(fuses.grantFileProtocolExtraPrivileges, false);
  assert.equal(fuses.enableCookieEncryption, true);
});

test('runAsNode acompanha a forma como o backend sobe e está desligado', async () => {
  const { build } = JSON.parse(await read('package.json'));
  const main = await read('electron/main.cjs');
  const usesRunAsNode = /ELECTRON_RUN_AS_NODE/.test(main);
  assert.equal(build.electronFuses.runAsNode, usesRunAsNode, 'o fusível acompanha a forma como o backend sobe');
  // Desde novembro de 2026 o backend roda em utilityProcess (electron/backend.cjs): o fusível fica desligado.
  assert.equal(build.electronFuses.runAsNode, false);
  assert.match(main, /utilityProcess/);
});

test('o app vem num app.asar validado e só carrega de lá', async () => {
  const { build } = JSON.parse(await read('package.json'));
  assert.equal(build.asar, true);
  assert.equal(build.electronFuses.enableEmbeddedAsarIntegrityValidation, true);
  assert.equal(build.electronFuses.onlyLoadAppFromAsar, true);
});
