import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/* L-4 de docs/PRODUCT.md, a parte que sobrou depois do painel: orçamento
   (planejado x realizado), modo sobrevivência e metas liam `loadTransactions`,
   que somava os lançamentos de todas as contas em qualquer moeda. Um gasto de
   US$ 100,00 consumia R$ 100,00 do limite da categoria. Essas telas passam a
   ler só a moeda de referência, como o painel, e a dizer quantas contas ficaram
   de fora (tests/regression/spending-aggregates-mix-currencies.test.mjs). */

const root = new URL('../../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

test('a leitura do planejamento separa pela moeda de referência', async () => {
  const source = await read('src/server/planning-queries.ts');
  const body = source.slice(source.indexOf('export async function loadTransactions'));
  const fn = body.slice(0, body.indexOf('\n}\n') + 3);
  assert.match(fn, /loadSpendingTransactions|splitTransactionsByReferenceCurrency/, 'loadTransactions soma todas as moedas');
});

test('orçamento e sobrevivência dizem quantas contas em outra moeda ficaram de fora', async () => {
  for (const route of ['src/app/api/budgets/route.ts', 'src/app/api/survival/route.ts']) {
    assert.match(await read(route), /accountsInOtherCurrency/, `${route} não informa as contas deixadas de fora`);
  }
});
