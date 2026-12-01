import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/* O app de desktop embarcava o Electron 37, fora de suporte (o projeto Electron
   mantém só as três últimas versões principais), com 45 avisos de segurança
   abertos, 16 deles altos, corrigidos só a partir da 42.11.16. Achado na revisão
   ofensiva antes do push de 30/11/2026 (`pnpm audit`; docs/SECURITY.md,
   checklist do Electron, item 16). O Electron vai dentro do instalador, então
   um aviso dele chega à pessoa mesmo sendo devDependency.
   Ao subir de versão principal, atualize o mínimo abaixo. */

const MINIMUM_MAJOR = 45;

test('o Electron empacotado está numa versão principal com suporte', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const declared = pkg.devDependencies.electron;
  const major = Number(/(\d+)\./.exec(declared)?.[1]);
  assert.ok(major >= MINIMUM_MAJOR, `package.json declara electron ${declared}`);
  const installed = JSON.parse(readFileSync(new URL('../../node_modules/electron/package.json', import.meta.url), 'utf8')).version;
  assert.ok(Number(installed.split('.')[0]) >= MINIMUM_MAJOR, `instalado: electron ${installed}`);
});
