import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/next-alias.mjs';

/* Defeito (docs/SECURITY.md, item aberto 7): o `403` de `GET /api/system/status`
   sem código de ação saía sem `Cache-Control: no-store`, e o mesmo valia para
   as recusas `BOOTSTRAP_DENIED` e `INVALID_ACTION_TARGET` da emissão de código.
   Resposta privada da API local nunca pode ficar em cache, nem a de erro.

   A correção tem duas camadas: as rotas passam a mandar o cabeçalho, e o
   middleware o aplica a toda resposta de `/api`, para que uma rota nova que
   esqueça o cabeçalho não reabra o defeito. Os handlers reais são chamados. */

const { NextRequest } = await import('next/server');
const status = await import('../../src/app/api/system/status/route.ts');
const actionCodes = await import('../../src/app/api/action-codes/route.ts');
const { middleware } = await import('../../src/middleware.ts');

const base = 'http://127.0.0.1:3000';

test('o 403 de /api/system/status sem código de ação não fica em cache', async () => {
  const response = await status.GET(new Request(`${base}/api/system/status`, { headers: { Host: '127.0.0.1:3000' } }));
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('as recusas da emissão de código não ficam em cache', async () => {
  const previous = process.env.TALENTUM_LOCAL_BOOTSTRAP_SECRET;
  process.env.TALENTUM_LOCAL_BOOTSTRAP_SECRET = 'segredo-sintetico-do-teste-de-regressao';
  try {
    const denied = await actionCodes.POST(
      new Request(`${base}/api/action-codes`, {
        method: 'POST',
        headers: { Host: '127.0.0.1:3000', 'Content-Type': 'application/json' },
        body: JSON.stringify({ method: 'GET', path: '/api/vault/status' }),
      }),
    );
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('Cache-Control'), 'no-store', 'BOOTSTRAP_DENIED');
  } finally {
    if (previous === undefined) delete process.env.TALENTUM_LOCAL_BOOTSTRAP_SECRET;
    else process.env.TALENTUM_LOCAL_BOOTSTRAP_SECRET = previous;
  }

  const invalid = await actionCodes.POST(
    new Request(`${base}/api/action-codes`, {
      method: 'POST',
      headers: { Host: '127.0.0.1:3000', 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'GET', path: '/api/action-codes' }),
    }),
  );
  assert.equal(invalid.status, 400);
  assert.equal(invalid.headers.get('Cache-Control'), 'no-store', 'INVALID_ACTION_TARGET');
});

test('o middleware marca toda resposta de /api como no-store', () => {
  for (const [method, path] of [['GET', '/api/system/status'], ['GET', '/api/health/live'], ['POST', '/api/accounts'], ['GET', '/api/dashboard']]) {
    const headers = { Host: '127.0.0.1:3000' };
    if (method === 'POST') Object.assign(headers, { 'Content-Type': 'application/json', 'Content-Length': '2' });
    const response = middleware(new NextRequest(`${base}${path}`, { method, headers }));
    assert.equal(response.headers.get('Cache-Control'), 'no-store', `${method} ${path}`);
  }
});
