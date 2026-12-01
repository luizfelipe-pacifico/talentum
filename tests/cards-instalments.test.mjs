import test from 'node:test';
import assert from 'node:assert/strict';
import {
  availableLimit,
  checkEarnRule,
  currentStatementBasis,
  estimateEarnings,
  instalmentBaseDescription,
  projectedByMonth,
  projectedInstalmentsDue,
  projectInstalments,
} from '../src/server/cards.ts';

/* Parcelas projetadas, limite disponível e regras de acúmulo (Stage 8).
   Dados sintéticos; datas locais. */

const d = (year, month, day) => new Date(year, month - 1, day);

const item = (overrides) => ({
  creditCardId: 'card-a',
  dueDay: 10,
  statementId: 'st-oct',
  statementDueDate: d(2026, 10, 10),
  description: 'LOJA SINTETICA PARC 02/05',
  amountCents: 10_000n,
  installmentNumber: 2,
  installmentCount: 5,
  ...overrides,
});

test('a descrição base tira o sufixo de parcela e ignora caixa', () => {
  assert.equal(instalmentBaseDescription('Loja Sintética PARC 02/10'), 'LOJA SINTÉTICA');
  assert.equal(instalmentBaseDescription('loja sintética 3/10'), 'LOJA SINTÉTICA');
  assert.equal(instalmentBaseDescription('Loja Sintética - 3 de 10'), 'LOJA SINTÉTICA');
  assert.equal(instalmentBaseDescription('Mercado'), 'MERCADO');
});

test('parcela k de N projeta k+1 a N nos meses seguintes, no dia de vencimento do cartão', () => {
  const projected = projectInstalments([item({})], [], d(2026, 10, 1));
  assert.deepEqual(
    projected.map((p) => [p.installmentNumber, p.dueDate.getFullYear(), p.dueDate.getMonth() + 1, p.dueDate.getDate()]),
    [
      [3, 2026, 11, 10],
      [4, 2026, 12, 10],
      [5, 2027, 1, 10],
    ],
  );
  assert.ok(projected.every((p) => p.amountCents === 10_000n));
});

test('dia de vencimento 31 cai no último dia dos meses curtos', () => {
  const projected = projectInstalments(
    [item({ dueDay: 31, statementDueDate: d(2027, 1, 31), installmentNumber: 1, installmentCount: 3 })],
    [],
    d(2027, 1, 1),
  );
  assert.deepEqual(projected.map((p) => p.dueDate.getDate()), [28, 31]);
});

test('o mês com fatura cadastrada não recebe projeção; fatura cancelada não cobre', () => {
  const projected = projectInstalments(
    [item({})],
    [
      { creditCardId: 'card-a', dueDate: d(2026, 11, 10), status: 'open' },
      { creditCardId: 'card-a', dueDate: d(2026, 12, 12), status: 'cancelled' },
      { creditCardId: 'card-b', dueDate: d(2027, 1, 10), status: 'open' },
    ],
    d(2026, 10, 1),
  );
  assert.deepEqual(projected.map((p) => p.installmentNumber), [4, 5]);
});

test('a mesma compra lançada em duas faturas projeta uma vez, a partir da parcela mais avançada', () => {
  const october = item({});
  const november = item({ statementId: 'st-nov', statementDueDate: d(2026, 11, 10), description: 'Loja sintetica 3/5', installmentNumber: 3 });
  const projected = projectInstalments(
    [october, november],
    [
      { creditCardId: 'card-a', dueDate: d(2026, 10, 10), status: 'open' },
      { creditCardId: 'card-a', dueDate: d(2026, 11, 10), status: 'open' },
    ],
    d(2026, 10, 1),
  );
  assert.deepEqual(projected.map((p) => p.installmentNumber), [4, 5]);
});

test('duas compras idênticas na mesma fatura continuam sendo duas', () => {
  const projected = projectInstalments([item({}), item({})], [], d(2026, 10, 1));
  assert.equal(projected.length, 6);
  const months = projectedByMonth(projected);
  assert.deepEqual(months.map((m) => [m.count, m.amountCents]), [
    [2, 20_000n],
    [2, 20_000n],
    [2, 20_000n],
  ]);
});

test('estorno, parcela única, última parcela e vencimento passado não projetam', () => {
  assert.equal(projectInstalments([item({ amountCents: -10_000n })], [], d(2026, 10, 1)).length, 0);
  assert.equal(projectInstalments([item({ installmentNumber: 1, installmentCount: 1 })], [], d(2026, 10, 1)).length, 0);
  assert.equal(projectInstalments([item({ installmentNumber: 5 })], [], d(2026, 10, 1)).length, 0);
  // Referência em dezembro: novembro já passou e fica de fora.
  assert.deepEqual(projectInstalments([item({})], [], d(2026, 12, 1)).map((p) => p.installmentNumber), [4, 5]);
});

test('no comprometido entram só as parcelas até o fim do período e fora de mês com conta digitada', () => {
  const projected = projectInstalments([item({})], [], d(2026, 10, 1));
  const due = projectedInstalmentsDue(
    projected,
    [{ creditCardId: 'card-a', dueDate: d(2026, 12, 5) }, { creditCardId: null, dueDate: d(2026, 11, 5) }],
    d(2026, 12, 31),
  );
  // Novembro entra; dezembro tem a conta do cartão digitada; janeiro passa do período.
  assert.deepEqual(due.map((m) => [m.dueDate.getMonth() + 1, m.amountCents]), [[11, 10_000n]]);
});

test('limite disponível: limite menos faturas em aberto e parcelas projetadas; negativo acima do limite', () => {
  assert.equal(availableLimit(null, 1n, 1n), null);
  assert.deepEqual(availableLimit(500_000n, 120_000n, 30_000n), {
    limitCents: 500_000n,
    usedCents: 150_000n,
    openStatementsCents: 120_000n,
    projectedCents: 30_000n,
    availableCents: 350_000n,
  });
  assert.equal(availableLimit(100_000n, 90_000n, 20_000n).availableCents, -10_000n);
});

test('estimativa de benefício arredonda para baixo e nunca promete mais', () => {
  // 1,5% de R$ 1.234,56 = R$ 18,5184 → 1.851 centavos.
  assert.equal(estimateEarnings({ kind: 'cashback', earnRate: 150, earnCurrency: null, earnUsdRateCents: null }, 123_456n), 1851n);
  // 2,2 pontos por real em R$ 1.000,99 = 2.202,178 → 2.202 pontos.
  assert.equal(estimateEarnings({ kind: 'points', earnRate: 2200, earnCurrency: 'BRL', earnUsdRateCents: null }, 100_099n), 2202n);
  // 2 milhas por dólar, dólar a R$ 5,40, gasto de R$ 1.080,00 = US$ 200 → 400 milhas.
  assert.equal(estimateEarnings({ kind: 'miles', earnRate: 2000, earnCurrency: 'USD', earnUsdRateCents: 540n }, 108_000n), 400n);
  // Regra em dólar sem cotação: sem estimativa, em vez de um número inventado.
  assert.equal(estimateEarnings({ kind: 'miles', earnRate: 2000, earnCurrency: 'USD', earnUsdRateCents: null }, 108_000n), null);
  assert.equal(estimateEarnings({ kind: 'points', earnRate: 2200, earnCurrency: 'BRL', earnUsdRateCents: null }, 0n), 0n);
});

test('a regra de acúmulo é conferida contra o tipo do programa e normalizada', () => {
  assert.deepEqual(checkEarnRule('cashback', { earnRate: 150, earnCurrency: 'USD', earnUsdRateCents: 540n }), {
    rule: { earnRate: 150, earnCurrency: null, earnUsdRateCents: null },
  });
  assert.ok('problem' in checkEarnRule('cashback', { earnRate: 10_001, earnCurrency: null, earnUsdRateCents: null }));
  assert.ok('problem' in checkEarnRule('points', { earnRate: 2200, earnCurrency: null, earnUsdRateCents: null }));
  assert.ok('problem' in checkEarnRule('miles', { earnRate: 2000, earnCurrency: 'USD', earnUsdRateCents: null }));
  assert.deepEqual(checkEarnRule('points', { earnRate: 2200, earnCurrency: 'BRL', earnUsdRateCents: 540n }), {
    rule: { earnRate: 2200, earnCurrency: 'BRL', earnUsdRateCents: null },
  });
  assert.deepEqual(checkEarnRule('miles', { earnRate: null, earnCurrency: 'USD', earnUsdRateCents: 540n }), {
    rule: { earnRate: null, earnCurrency: null, earnUsdRateCents: null },
  });
});

test('"esta fatura" é a em aberto mais próxima; sem aberta, a mais recente; cancelada nunca', () => {
  const statements = [
    { dueDate: d(2026, 9, 10), status: 'paid' },
    { dueDate: d(2026, 11, 10), status: 'open' },
    { dueDate: d(2026, 10, 10), status: 'open' },
    { dueDate: d(2026, 12, 10), status: 'cancelled' },
  ];
  assert.equal(currentStatementBasis(statements).dueDate.getMonth() + 1, 10);
  assert.equal(currentStatementBasis(statements.filter((s) => s.status !== 'open')).dueDate.getMonth() + 1, 9);
  assert.equal(currentStatementBasis([{ dueDate: d(2026, 1, 1), status: 'cancelled' }]), null);
});
