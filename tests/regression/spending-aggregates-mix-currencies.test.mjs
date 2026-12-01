import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/* L-4 e item 6 de Open items de docs/PRODUCT.md: gastos do mês (I-2), média
   diária (I-3), gastos por categoria (G-2) e entradas e saídas por mês (G-3)
   somavam os centavos de todas as contas, em qualquer moeda. Um gasto de
   US$ 100,00 entrava como R$ 100,00. O veredito já filtrava pela moeda de
   referência e dizia quantas contas ficaram de fora; os agregados de gasto
   precisam seguir a mesma regra e dizer o mesmo. */

const root = new URL('../../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const metrics = await import(new URL('src/server/dashboard-metrics.ts', root).href);

const day = new Date(2026, 10, 10);
const row = (accountId, currency, amountCents, kind = 'expense') => ({
  accountId,
  currency,
  occurredOn: day,
  amountCents,
  status: 'posted',
  categoryId: kind ? `cat-${kind}` : null,
  categoryKind: kind,
});

test('lançamentos em outra moeda ficam fora e as contas são contadas uma vez', () => {
  const rows = [
    row('brl-1', 'BRL', -10_000n),
    row('usd-1', 'USD', -10_000n),
    row('usd-1', 'USD', -5_000n),
    row('eur-1', 'EUR', 20_000n, 'income'),
    row('brl-2', 'BRL', -2_500n),
  ];
  const { included, accountsInOtherCurrency } = metrics.splitTransactionsByReferenceCurrency(rows);
  assert.deepEqual(included.map((entry) => entry.accountId), ['brl-1', 'brl-2']);
  assert.equal(accountsInOtherCurrency, 2, 'usd-1 e eur-1, cada conta contada uma vez');
  assert.equal(metrics.expensesCents(included), 12_500n, 'só os gastos em real');
});

test('sem conta em outra moeda nada fica de fora', () => {
  const { included, accountsInOtherCurrency } = metrics.splitTransactionsByReferenceCurrency([row('a', 'BRL', -1n)]);
  assert.equal(included.length, 1);
  assert.equal(accountsInOtherCurrency, 0);
});

test('as rotas de gasto filtram pela moeda de referência e dizem quantas contas ficaram de fora', async () => {
  const routes = {
    'GET /api/dashboard (I-2, I-3)': ['src/app/api/dashboard/route.ts', /spendingAccountsInOtherCurrency/],
    'GET /api/dashboard/categories (G-2)': ['src/app/api/dashboard/categories/route.ts', /accountsInOtherCurrency/],
    'GET /api/dashboard/cash-flow (G-3)': ['src/app/api/dashboard/cash-flow/route.ts', /accountsInOtherCurrency/],
  };
  for (const [name, [path, field]] of Object.entries(routes)) {
    const source = await read(path);
    assert.match(source, /loadSpendingTransactions\(/, `${name} lê pela consulta única de gastos`);
    assert.match(source, field, `${name} devolve as contas deixadas de fora`);
    assert.doesNotMatch(source, /db\.transaction\.findMany/, `${name} não soma lançamentos sem olhar a moeda`);
  }
  const queries = await read('src/server/dashboard-queries.ts');
  assert.match(queries, /splitTransactionsByReferenceCurrency\(/);
});

test('a tela diz quantas contas em outra moeda ficaram fora dos gastos', async () => {
  const dashboard = await read('src/components/dashboard.tsx');
  assert.match(dashboard, /spendingAccountsInOtherCurrency > 0/);
  assert.match(dashboard, /accountsInOtherCurrency > 0/);
  const charts = await read('src/components/dashboard-charts.tsx');
  assert.match(charts, /accountsInOtherCurrency > 0/);
});
