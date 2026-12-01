import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/* O CI cancelava o job inteiro aos 20 minutos no meio de `pnpm test:e2e`
   (PR #28, 22/11/2026). Os 656 testes rodavam contra `next dev`, que compila
   cada rota sob demanda e cresce em memória a cada página servida (mais de
   3 GB num run local): no executor do GitHub, com 2 workers, cada teste ia
   de 4 s no começo a 20 s no fim. Mesmo os runs verdes levavam de 10 a 15
   minutos só nessa etapa. No CI, o servidor isolado agora serve o build de
   produção (`next build` + `next start`), que é o que o pacote instalado
   roda, e o job tem margem para as etapas seguintes. */

const root = new URL('../../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

test('no CI o servidor de e2e serve o build de produção, não o next dev', async () => {
  const server = await read('scripts/e2e-server.mjs');
  assert.match(server, /TALENTUM_E2E_SERVER/, 'o servidor de e2e não tem modo de produção');
  assert.match(server, /'build'/, 'o modo de produção não roda next build');
  assert.match(server, /'start'/, 'o modo de produção não roda next start');
  assert.match(server, /process\.env\.CI/, 'o CI não escolhe o modo de produção por padrão');

  const ci = await read('.github/workflows/ci.yml');
  assert.doesNotMatch(ci, /TALENTUM_E2E_SERVER:\s*dev/, 'o CI força o next dev');
});

test('o Playwright espera o build de produção subir e usa os núcleos do executor', async () => {
  const config = await read('playwright.config.ts');
  const timeout = Number(config.match(/webServer:[\s\S]*?timeout:\s*([\d_]+)/)?.[1].replaceAll('_', ''));
  assert.ok(timeout >= 600_000, `webServer.timeout de ${timeout} ms não cobre next build no CI`);
  assert.match(config, /workers:\s*process\.env\.CI\s*\?\s*4/, 'no CI o Playwright fica com 2 workers num executor de 4 núcleos');
});
