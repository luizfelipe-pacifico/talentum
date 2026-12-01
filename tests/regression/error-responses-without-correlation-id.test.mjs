import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createWorker } from './helpers/worker.mjs';

/* docs/ARCHITECTURE.md, Open items, item 4, e §5.1.

   1. Rotas de formulário do BFF respondiam erro em formatos diferentes do
      contrato: `{ error: 'invalid_artifact' }` (texto solto), `{ error: { code:
      'forbidden' } }` (sem mensagem, código em minúsculas) e os 503 do Worker
      fora do ar sem mensagem.
   2. Nenhuma resposta de erro (API local, BFF ou Worker) trazia identificador
      de correlação: quem relatava um problema não tinha como apontar qual
      resposta viu.

   O formato único é `{ error: { code, message, requestId } }`, com o mesmo
   `requestId` em `X-Request-Id`, aleatório e novo a cada resposta. */

const root = new URL('../../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const REQUEST_ID = /^req_[0-9a-f]{32}$/;
const CODE = /^[A-Z][A-Z0-9_]*$/;

async function assertContract(response, code) {
  const body = await response.json();
  assert.equal(body.error.code, code);
  assert.match(body.error.code, CODE, 'código estável em maiúsculas');
  assert.equal(typeof body.error.message, 'string');
  assert.ok(body.error.message.length > 0, 'mensagem segura presente');
  assert.match(body.error.requestId, REQUEST_ID);
  assert.equal(response.headers.get('X-Request-Id'), body.error.requestId, 'corpo e cabeçalho levam o mesmo identificador');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  return body.error.requestId;
}

async function sources(directory) {
  const out = [];
  for (const entry of await readdir(new URL(directory, root), { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && /\.tsx?$/.test(entry.name)) out.push(join(entry.parentPath ?? entry.path, entry.name));
  }
  return out;
}

test('BFF: erro de formulário segue o formato único, com identificador novo a cada resposta', async () => {
  const { bffError } = await import(new URL('apps/web/src/server/errors.ts', root).href);
  const first = await assertContract(bffError('FORBIDDEN', 403), 'FORBIDDEN');
  const second = await assertContract(bffError('FORBIDDEN', 403), 'FORBIDDEN');
  assert.notEqual(first, second, 'o identificador não se repete nem identifica quem chamou');
});

test('BFF: Worker fora do ar e Worker sem configuração respondem com mensagem', async () => {
  const { fetchWorker } = await import(new URL('apps/web/src/server/worker-fetch.ts', root).href);
  const offline = await fetchWorker('http://127.0.0.1:1/api/me', {}, async () => {
    throw new TypeError('fetch failed');
  });
  assert.equal(offline.status, 503);
  await assertContract(offline, 'WORKER_UNAVAILABLE');
  const cloudflare = await read('apps/web/src/server/cloudflare.ts');
  assert.match(cloudflare, /bffError\('WORKER_NOT_CONFIGURED', 503\)/);
});

test('BFF: nenhuma rota responde erro como texto solto nem monta JSON de erro à mão', async () => {
  for (const file of await sources('apps/web/src/app/api/')) {
    const source = await readFile(file, 'utf8');
    assert.doesNotMatch(source, /error:\s*'/, `${file} responde erro como texto solto`);
    assert.doesNotMatch(source, /json\(\s*\{\s*error/, `${file} monta o JSON de erro fora de bffError`);
    for (const [, code] of source.matchAll(/bffError\('([^']+)'/g)) assert.match(code, CODE, `${file}: código ${code}`);
  }
});

test('Worker: erro esperado e rota desconhecida levam requestId no corpo e no cabeçalho', async () => {
  const { worker, env } = await createWorker();
  const unknown = await worker.fetch(new Request('https://worker.test/api/inexistente', { method: 'GET' }), env);
  assert.equal(unknown.status, 403);
  const first = await assertContract(unknown, 'BFF_REQUIRED');
  const again = await worker.fetch(new Request('https://worker.test/api/inexistente', { method: 'GET' }), env);
  assert.notEqual(await assertContract(again, 'BFF_REQUIRED'), first);
});

test('API local: toda resposta de erro passa pelo formato único', async () => {
  const { errorJson } = await import(new URL('src/server/error-response.ts', root).href);
  const id = await assertContract(errorJson('INVALID_ACTION_CODE', 'A ação não pôde ser validada.', 403), 'INVALID_ACTION_CODE');
  assert.notEqual(await assertContract(errorJson('INVALID_ACTION_CODE', 'A ação não pôde ser validada.', 403), 'INVALID_ACTION_CODE'), id);

  const http = await read('src/server/http.ts');
  assert.match(http, /errorParts\(code, message, extra\)/, 'fail() usa o formato único');
  for (const file of [...(await sources('src/app/api/')), new URL('src/middleware.ts', root).pathname, new URL('src/server/vault/http.ts', root).pathname]) {
    const source = await readFile(file, 'utf8');
    assert.doesNotMatch(source, /json\(\s*\{\s*error/, `${file} monta o JSON de erro fora de errorJson/fail`);
  }
});
