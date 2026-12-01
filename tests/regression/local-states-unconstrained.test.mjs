import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/* docs/DATABASE.md, Open items 1, 3 e 14.

   1. Estados finitos locais (status, kind, type, format, recurrence, severity,
      source, matchType, frequency, pillar, currentStep) eram texto livre: só o
      código da API impedia `status = 'qualquer'`. Um caminho de escrita novo
      que esquecesse a validação gravaria um estado que nenhuma fórmula conhece.
   2. Um lote de importação apagado fora da rota de desfazer deixava os
      lançamentos dele sem lote (`ON DELETE SET NULL`), e o histórico perdia a
      origem.
   3. O saldo não tinha origem explícita: só `importBatchId` sugeria se veio de
      extrato.

   O teste aplica todas as migrations anteriores, grava linhas sintéticas
   representativas (inclusive um valor antigo fora da lista), aplica as novas e
   confere que os dados e as chaves estrangeiras ficaram intactos, que a origem
   do saldo foi preenchida, e que o banco recusa valor inválido e a exclusão de
   lote com histórico. */

const root = new URL('../../', import.meta.url);
const runner = await import(new URL('src/server/vault/migrations.ts', root).href);
const { createClient } = await import('@libsql/client');

const FIRST_NEW = '20261201003659_balance_snapshot_origin';
const directory = await mkdtemp(join(tmpdir(), 'talentum-states-'));
const client = createClient({ url: `file:${join(directory, 'states.db')}`, intMode: 'bigint' });
test.after(async () => {
  client.close();
  await rm(directory, { recursive: true, force: true });
});

const all = await runner.readMigrations(resolve(new URL('prisma/migrations', root).pathname));
const before = all.filter((migration) => migration.name < FIRST_NEW);
const after = all.filter((migration) => migration.name >= FIRST_NEW);

const columnsCache = new Map();
async function columns(table) {
  if (!columnsCache.has(table)) columnsCache.set(table, (await client.execute(`PRAGMA table_info("${table}")`)).rows);
  return columnsCache.get(table);
}

/** Insere uma linha preenchendo as colunas obrigatórias que o teste não informou. */
async function insert(table, values) {
  const row = { id: randomUUID(), ...values };
  for (const column of await columns(table)) {
    const name = String(column.name);
    if (name in row || Number(column.notnull) === 0 || column.dflt_value !== null) continue;
    const type = String(column.type).toUpperCase();
    row[name] = type.includes('DATETIME') ? Date.now() : type.includes('INT') || type.includes('BOOLEAN') ? 0 : `sintetico-${randomUUID()}`;
  }
  const names = Object.keys(row);
  await client.execute({
    sql: `INSERT INTO "${table}" (${names.map((name) => `"${name}"`).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
    args: names.map((name) => row[name]),
  });
  return row.id;
}

const count = async (table) => Number((await client.execute(`SELECT count(*) AS n FROM "${table}"`)).rows[0].n);
const value = async (table, column, id) => (await client.execute({ sql: `SELECT "${column}" AS v FROM "${table}" WHERE id = ?`, args: [id] })).rows[0]?.v;

const legacy = {};

test('migrations novas preservam linhas, valores antigos e chaves estrangeiras', async () => {
  await client.execute('PRAGMA foreign_keys = ON');
  assert.ok(before.length > 0 && after.length > 0, 'há migrations novas a aplicar');
  await runner.applyMigrations(client, before);

  legacy.profile = await insert('LocalProfile', {});
  // Valor fora da lista atual, de uma versão antiga hipotética: a migration não pode falhar por ele.
  legacy.oldAccount = await insert('Account', { profileId: legacy.profile, name: 'Conta antiga', type: 'tipo_antigo' });
  legacy.account = await insert('Account', { profileId: legacy.profile, name: 'Conta corrente', type: 'checking' });
  legacy.batch = await insert('ImportBatch', { profileId: legacy.profile, accountId: legacy.account, format: 'csv', status: 'completed' });
  legacy.imported = await insert('Transaction', { profileId: legacy.profile, accountId: legacy.account, importBatchId: legacy.batch, description: 'Mercado', amountCents: -1500n, status: 'posted' });
  legacy.manual = await insert('Transaction', { profileId: legacy.profile, accountId: legacy.account, description: 'Padaria', amountCents: -800n, status: 'pending' });
  legacy.bankBalance = await insert('BalanceSnapshot', { accountId: legacy.account, balanceCents: 100_000n, capturedAt: Date.now(), importBatchId: legacy.batch });
  legacy.typedBalance = await insert('BalanceSnapshot', { accountId: legacy.account, balanceCents: 90_000n, capturedAt: Date.now() });

  const tables = ['LocalProfile', 'Account', 'ImportBatch', 'Transaction', 'BalanceSnapshot'];
  const counts = Object.fromEntries(await Promise.all(tables.map(async (table) => [table, await count(table)])));

  const applied = await runner.applyMigrations(client, after);
  assert.deepEqual(applied, after.map((migration) => migration.name));

  for (const table of tables) assert.equal(await count(table), counts[table], `${table} manteve as linhas`);
  assert.equal(await value('Account', 'type', legacy.oldAccount), 'tipo_antigo', 'linha antiga intocada');
  assert.equal(await value('Transaction', 'importBatchId', legacy.imported), legacy.batch);
  assert.equal(await value('BalanceSnapshot', 'source', legacy.bankBalance), 'BANK_REPORTED', 'saldo com lote veio do extrato');
  assert.equal(await value('BalanceSnapshot', 'source', legacy.typedBalance), 'USER_DECLARED', 'saldo sem lote foi digitado');
  assert.equal((await client.execute('PRAGMA foreign_key_check')).rows.length, 0, 'nenhuma chave estrangeira quebrada');
  assert.equal((await client.execute('PRAGMA integrity_check')).rows[0][0], 'ok');
});

/* Cada coluna restrita, com os valores que o código grava hoje. */
const RESTRICTED = [
  ['OnboardingSession', 'status', ['draft', 'completed']],
  ['OnboardingSession', 'currentStep', ['profile', 'accounts', 'position', 'review']],
  ['Account', 'type', ['checking', 'payment', 'savings', 'brokerage', 'wallet', 'cash']],
  ['PixIdentifier', 'type', ['cpf', 'cnpj', 'phone', 'email', 'random']],
  ['PixIdentifier', 'source', ['declared', 'detected']],
  ['Category', 'kind', ['income', 'expense', 'transfer']],
  ['ImportBatch', 'format', ['csv', 'ofx', 'pdf']],
  ['ImportBatch', 'status', ['completed']],
  ['ImportIssue', 'severity', ['error', 'warning']],
  ['Transaction', 'status', ['pending', 'posted']],
  ['ScheduledObligation', 'status', ['open', 'paid', 'cancelled']],
  ['ScheduledObligation', 'recurrence', ['none', 'weekly', 'monthly', 'yearly']],
  ['IncomeSource', 'frequency', ['once', 'weekly', 'biweekly', 'monthly', 'variable']],
  ['MerchantRule', 'matchType', ['contains', 'startsWith', 'exact']],
  ['ReconciliationItem', 'status', ['pending', 'resolved']],
  ['ReconciliationDecision', 'kind', ['confirm', 'category', 'obligation', 'adjustment', 'transfer', 'rule']],
  ['FinancialAdjustment', 'kind', ['interest', 'fee', 'discount', 'correction']],
  ['DatabaseBackup', 'status', ['verified']],
  ['DatabaseBackup', 'kind', ['manual', 'pre_migration', 'pre_restore', 'pre_deletion']],
  ['Goal', 'status', ['active', 'archived']],
  ['GoalContribution', 'kind', ['deposit', 'withdrawal']],
  ['Debt', 'status', ['open', 'paid']],
  ['Asset', 'pillar', ['stocks', 'real_estate', 'cash', 'international', 'outside']],
  ['BalanceSnapshot', 'source', ['USER_DECLARED']],
];

/** Pais de cada tabela restrita, criados uma vez. */
async function parents() {
  const p = legacy.profile;
  const category = await insert('Category', { profileId: p, name: `Mercado ${randomUUID()}`, kind: 'expense' });
  const transaction = await insert('Transaction', { profileId: p, accountId: legacy.account, description: 'Farmácia', amountCents: -100n, status: 'posted' });
  const item = await insert('ReconciliationItem', { profileId: p, transactionId: transaction, reason: 'category_unknown', confidence: 0, status: 'pending' });
  const decision = await insert('ReconciliationDecision', { profileId: p, reconciliationItemId: item, kind: 'confirm' });
  const goal = await insert('Goal', { profileId: p, name: 'Reserva', status: 'active' });
  return { category, transaction, item, decision, goal };
}

let fk;
const baseRow = (table) => {
  const p = legacy.profile;
  switch (table) {
    case 'OnboardingSession': return { profileId: p };
    case 'Account': return { profileId: p, name: 'Conta', type: 'checking' };
    case 'PixIdentifier': return { profileId: p, accountId: legacy.account, type: 'random', source: 'declared' };
    case 'Category': return { profileId: p, kind: 'expense' };
    case 'ImportBatch': return { profileId: p, format: 'csv', status: 'completed' };
    case 'ImportIssue': return { importBatchId: legacy.batch, severity: 'error', lineNumber: 1 };
    case 'Transaction': return { profileId: p, accountId: legacy.account, amountCents: -1n, status: 'posted' };
    case 'ScheduledObligation': return { profileId: p, amountCents: 100n };
    case 'IncomeSource': return { profileId: p, amountCents: 100n, frequency: 'monthly' };
    case 'MerchantRule': return { profileId: p, categoryId: fk.category };
    case 'ReconciliationItem': return { profileId: p, transactionId: null, reason: 'category_unknown', confidence: 0 };
    case 'ReconciliationDecision': return { profileId: p, reconciliationItemId: fk.item, kind: 'confirm' };
    case 'FinancialAdjustment': return { profileId: p, transactionId: fk.transaction, decisionId: null, kind: 'fee', deltaCents: 1n };
    case 'DatabaseBackup': return { profileId: p, status: 'verified', kind: 'manual' };
    case 'Goal': return { profileId: p, targetCents: 100n };
    case 'GoalContribution': return { profileId: p, goalId: fk.goal, kind: 'deposit', amountCents: 1n };
    case 'Debt': return { profileId: p };
    case 'Asset': return { profileId: p, pillar: 'cash' };
    case 'BalanceSnapshot': return { accountId: legacy.account, balanceCents: 1n, capturedAt: Date.now() };
    default: throw new Error(table);
  }
};

/** Linha válida nova, com pais exclusivos onde a tabela exige unicidade do pai. */
async function validRow(table, column, allowed) {
  const row = { ...baseRow(table), [column]: allowed };
  if (table === 'ReconciliationItem') {
    row.transactionId = await insert('Transaction', { profileId: legacy.profile, accountId: legacy.account, description: 'x', amountCents: -1n, status: 'posted' });
  }
  if (table === 'FinancialAdjustment') {
    row.decisionId = await insert('ReconciliationDecision', { profileId: legacy.profile, reconciliationItemId: fk.item, kind: 'adjustment' });
  }
  return row;
}

/* Os gatilhos dizem `CHECK constraint failed: Tabela.coluna`; o CHECK de coluna
   de `BalanceSnapshot.source` (migration `balance_snapshot_origin`) diz só o
   nome da coluna. Os dois são o banco recusando o valor. */
const rejected = (table, column) => (error) => {
  assert.match(String(error.message), new RegExp(`CHECK constraint failed: (${table}\\.${column}|${column}$)`));
  return true;
};

test('o banco aceita cada estado conhecido e recusa os demais, ao gravar e ao alterar', async () => {
  fk = await parents();
  for (const [table, column, values] of RESTRICTED) {
    const id = await insert(table, await validRow(table, column, values[0]));
    for (const allowed of values) {
      await client.execute({ sql: `UPDATE "${table}" SET "${column}" = ? WHERE id = ?`, args: [allowed, id] });
      assert.equal(await value(table, column, id), allowed, `${table}.${column} aceita ${allowed}`);
    }
    await assert.rejects(
      client.execute({ sql: `UPDATE "${table}" SET "${column}" = ? WHERE id = ?`, args: ['valor_invalido', id] }),
      rejected(table, column),
      `${table}.${column} recusa valor inválido ao alterar`,
    );
    await assert.rejects(insert(table, await validRow(table, column, 'valor_invalido')), rejected(table, column), `${table}.${column} recusa valor inválido ao gravar`);
  }
});

test('saldo do extrato sempre tem lote, saldo digitado nunca tem, e a origem não muda', async () => {
  const bank = { accountId: legacy.account, balanceCents: 1n, capturedAt: Date.now() };
  await assert.rejects(insert('BalanceSnapshot', { ...bank, source: 'BANK_REPORTED' }), rejected('BalanceSnapshot', 'source'));
  await assert.rejects(insert('BalanceSnapshot', { ...bank, source: 'USER_DECLARED', importBatchId: legacy.batch }), rejected('BalanceSnapshot', 'source'));
  await assert.rejects(
    client.execute({ sql: `UPDATE "BalanceSnapshot" SET "source" = 'USER_DECLARED', "importBatchId" = NULL WHERE id = ?`, args: [legacy.bankBalance] }),
    rejected('BalanceSnapshot', 'source'),
  );
});

test('lote com lançamentos só sai pela ordem da rota de desfazer, e o lançamento não perde o lote', async () => {
  await assert.rejects(client.execute({ sql: 'DELETE FROM "ImportBatch" WHERE id = ?', args: [legacy.batch] }), /IMPORT_BATCH_HAS_ENTRIES/);
  await assert.rejects(
    client.execute({ sql: 'UPDATE "Transaction" SET "importBatchId" = NULL WHERE id = ?', args: [legacy.imported] }),
    /IMPORTED_TRANSACTION_BATCH_IMMUTABLE/,
  );
  await assert.rejects(
    client.execute({ sql: 'UPDATE "Transaction" SET "importBatchId" = ? WHERE id = ?', args: [legacy.batch, legacy.manual] }),
    /IMPORTED_TRANSACTION_BATCH_IMMUTABLE/,
    'lançamento digitado não vira importado',
  );
  assert.equal(await value('Transaction', 'importBatchId', legacy.imported), legacy.batch);

  // Mesma ordem de revertImport (src/server/import/persist.ts).
  const issues = await client.execute({ sql: 'DELETE FROM "Transaction" WHERE "importBatchId" = ?', args: [legacy.batch] });
  assert.ok(Number(issues.rowsAffected) >= 1);
  await client.execute({ sql: 'DELETE FROM "BalanceSnapshot" WHERE "importBatchId" = ?', args: [legacy.batch] });
  await client.execute({ sql: 'DELETE FROM "ImportBatch" WHERE id = ?', args: [legacy.batch] });
  assert.equal(await value('ImportBatch', 'id', legacy.batch), undefined, 'o lote saiu depois do que ele gravou');
});

test('apagar o perfil inteiro continua apagando tudo em cascata', async () => {
  const batch = await insert('ImportBatch', { profileId: legacy.profile, accountId: legacy.account, format: 'ofx', status: 'completed' });
  await insert('Transaction', { profileId: legacy.profile, accountId: legacy.account, importBatchId: batch, description: 'Luz', amountCents: -9000n, status: 'posted' });
  await insert('BalanceSnapshot', { accountId: legacy.account, balanceCents: 5n, capturedAt: Date.now(), importBatchId: batch, source: 'BANK_REPORTED' });
  await client.execute({ sql: 'DELETE FROM "LocalProfile" WHERE id = ?', args: [legacy.profile] });
  for (const table of ['Account', 'ImportBatch', 'Transaction', 'BalanceSnapshot', 'ReconciliationItem', 'Goal']) {
    assert.equal(await count(table), 0, `${table} saiu com o perfil`);
  }
});
