import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/next-alias.mjs';

/* Defeito (docs/SECURITY.md, item aberto 14): a API local não tinha limite de
   ritmo. Em desenvolvimento e no Docker, qualquer processo da máquina podia
   pedir códigos das rotas públicas do cofre sem parar (cada um fica 60 s no
   mapa em memória) e disparar derivações scrypt de 128 MiB pelas rotas de
   senha. Toda chamada passa pela emissão de código, então o limite mora lá.
   O handler real de `POST /api/action-codes` é chamado. */

const { POST } = await import('../../src/app/api/action-codes/route.ts');
const limits = await import('../../src/server/rate-limit.ts');

const issue = (method, path) =>
  POST(
    new Request('http://127.0.0.1:3000/api/action-codes', {
      method: 'POST',
      headers: { Host: '127.0.0.1:3000', 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, path }),
    }),
  );

test('rotas que derivam chave com scrypt recebem 429 depois do limite', async () => {
  limits.resetRateLimits();
  for (let index = 0; index < limits.RATE_RULES.kdf.limit; index += 1) {
    const response = await issue('POST', '/api/vault/unlock');
    assert.equal(response.status, 200, `pedido ${index + 1}`);
  }
  const refused = await issue('POST', '/api/vault/unlock');
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get('Cache-Control'), 'no-store');
  const seconds = Number(refused.headers.get('Retry-After'));
  assert.ok(seconds >= 1 && seconds <= 60, 'Retry-After em segundos');
  const body = await refused.json();
  assert.equal(body.error.code, 'RATE_LIMITED');
  assert.equal(body.error.retryAfterSeconds, seconds);
  assert.match(body.error.message, /Aguarde/);

  // Outro balde continua aberto: ler o estado do cofre não depende da cota de senha.
  assert.equal((await issue('GET', '/api/vault/status')).status, 200);
  limits.resetRateLimits();
});

test('códigos das rotas públicas do cofre têm teto por minuto', async () => {
  limits.resetRateLimits();
  let refusedAt = null;
  for (let index = 0; index <= limits.RATE_RULES.public.limit; index += 1) {
    const response = await issue('GET', '/api/vault/status');
    if (response.status === 429) {
      refusedAt = index;
      break;
    }
  }
  assert.equal(refusedAt, limits.RATE_RULES.public.limit);
  limits.resetRateLimits();
});

test('um pedido recusado não gasta a cota dos outros baldes e a janela reabre', () => {
  limits.resetRateLimits();
  const start = 1_000_000;
  for (let index = 0; index < limits.RATE_RULES.kdf.limit; index += 1) assert.equal(limits.take(['all', 'write', 'kdf'], start).ok, true);
  const refused = limits.take(['all', 'write', 'kdf'], start + 1000);
  assert.equal(refused.ok, false);
  assert.equal(refused.bucket, 'kdf');
  assert.equal(refused.retryAfterSeconds, 59);
  // O pedido recusado não contou em `write`: sobram exatamente limite - kdf.
  let writes = 0;
  while (limits.take(['write'], start + 2000).ok) writes += 1;
  assert.equal(writes, limits.RATE_RULES.write.limit - limits.RATE_RULES.kdf.limit);
  assert.equal(limits.take(['all', 'write', 'kdf'], start + 60_000).ok, true, 'nova janela');
  limits.resetRateLimits();
});

test('cada caminho sensível cai no balde certo', () => {
  assert.deepEqual(limits.bucketsFor('GET', '/api/dashboard', false), ['all']);
  assert.deepEqual(limits.bucketsFor('GET', '/api/vault/status', true), ['all', 'public']);
  assert.deepEqual(limits.bucketsFor('POST', '/api/vault/unlock', true), ['all', 'public', 'write', 'kdf']);
  assert.deepEqual(limits.bucketsFor('POST', '/api/vault/password', false), ['all', 'write', 'kdf']);
  assert.deepEqual(limits.bucketsFor('POST', '/api/encrypted-backups', false), ['all', 'write', 'kdf']);
  assert.deepEqual(limits.bucketsFor('POST', '/api/imports', false), ['all', 'write', 'heavy']);
  assert.deepEqual(limits.bucketsFor('POST', '/api/card-statements/abc/items/import', false), ['all', 'write', 'heavy']);
  assert.deepEqual(limits.bucketsFor('POST', '/api/restore-points/abc/restore', false), ['all', 'write', 'heavy']);
  assert.deepEqual(limits.bucketsFor('PATCH', '/api/transactions/abc', false), ['all', 'write']);
});
