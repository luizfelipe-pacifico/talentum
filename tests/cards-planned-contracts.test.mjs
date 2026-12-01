import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/* Contratos do que completou o Stage 8: parcelas projetadas, limite
   disponível, regras de acúmulo, eventos de fatura na linha do tempo e o bloco
   de cartões do primeiro acesso. As regras puras estão em
   tests/cards-instalments.test.mjs. */

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

test('a migration cards_instalments_limits só acrescenta colunas e índices únicos', async () => {
  const sql = await read('prisma/migrations/20261130120000_cards_instalments_limits/migration.sql');
  for (const column of ['"earnRate" INTEGER', '"earnCurrency" TEXT', '"earnUsdRateCents" BIGINT']) {
    assert.ok(sql.includes(`ALTER TABLE "CardBenefit" ADD COLUMN ${column}`), column);
  }
  for (const table of ['CreditCard', 'CardStatement', 'CardBenefit']) {
    assert.ok(sql.includes(`ALTER TABLE "${table}" ADD COLUMN "idempotencyKey" TEXT`), table);
    assert.ok(sql.includes(`CREATE UNIQUE INDEX "${table}_profileId_idempotencyKey_key"`), table);
  }
  assert.doesNotMatch(sql, /DROP |DELETE FROM|TRUNCATE|CREATE TABLE "new_/, 'a migration não reconstrói tabela');
});

test('o comprometido do painel inclui as parcelas projetadas pela mesma função', async () => {
  const queries = await read('src/server/dashboard-queries.ts');
  const loader = queries.slice(queries.indexOf('export async function loadCommittedObligations('));
  assert.match(loader, /loadInstalmentProjections\(profileId, new Date\(\)\)/);
  assert.match(loader, /projectedInstalmentsDue\(projected, scheduled, until\)/);
  assert.match(loader, /isEstimated: true/, 'parcela projetada é sempre estimativa');
  const store = await read('src/server/card-store.ts');
  assert.match(store, /export async function loadInstalmentProjections\([\s\S]*?where: \{\s*profileId,/, 'escopada por perfil');
  assert.match(store, /take: MAX_INSTALMENT_ITEMS/, 'leitura limitada');
});

test('cada escrita de fatura grava um evento redigido na mesma transação', async () => {
  const routes = {
    'src/app/api/cards/[cardId]/statements/route.ts': ['Fatura de cartão cadastrada'],
    'src/app/api/card-statements/[statementId]/route.ts': [
      'Fatura de cartão alterada',
      'Fatura de cartão cancelada',
      'Fatura de cartão reaberta',
      'Fatura de cartão excluída',
    ],
    'src/app/api/card-statements/[statementId]/payments/route.ts': ['Pagamento de fatura conciliado'],
    'src/app/api/card-statements/[statementId]/payments/[paymentId]/route.ts': ['Conciliação de pagamento de fatura desfeita'],
  };
  for (const [path, titles] of Object.entries(routes)) {
    const source = await read(path);
    for (const title of titles) assert.ok(source.includes(`'${title}'`), `${path}: ${title}`);
    assert.match(source, /\$transaction\(async \(tx\)[\s\S]*tx\.timelineEvent\.create\(/, `${path}: mesma transação`);
    // Redigido: título e descrição são texto fixo, sem valor, apelido ou data interpolados.
    for (const match of source.matchAll(/cardStatementEvent\(([\s\S]*?)\)/g)) {
      assert.doesNotMatch(match[1], /\$\{|`/, `${path}: evento com dado interpolado`);
    }
  }
  const store = await read('src/server/card-store.ts');
  assert.match(store, /kind: 'card_statement'/);
  const filter = await read('src/server/timeline-filter.ts');
  assert.match(filter, /cards: \['card_statement'\]/);
  assert.match(await read('src/components/timeline.tsx'), /\{ value: 'cards', label: 'Cartões' \}/);
});

test('a regra de acúmulo é validada no backend nas duas rotas que a gravam', async () => {
  for (const path of ['src/app/api/cards/[cardId]/benefits/route.ts', 'src/app/api/card-benefits/[benefitId]/route.ts']) {
    const source = await read(path);
    assert.match(source, /checkEarnRule\(/, path);
    assert.match(source, /if \('problem' in checked\) return fail\('INVALID_BENEFIT', checked\.problem, 400\)/, path);
  }
});

test('as telas mostram limite, parcelas e estimativa como estimativa', async () => {
  const cards = await read('src/components/cards.tsx');
  assert.match(cards, /Limite disponível estimado/);
  const detail = await read('src/components/card-detail.tsx');
  assert.match(detail, /<FutureInstalments card=\{card\} \/>/);
  assert.match(detail, /<span className="chip chip-warn">Estimativa<\/span>/);
  assert.match(detail, /O valor creditado pelo programa pode ser diferente\./, 'estimativa de benefício não promete valor');
  assert.match(detail, /confira o disponível exato no app do banco/);
});

test('o primeiro acesso cadastra cartão e fatura pelas mesmas rotas, com chaves e botão travado', async () => {
  const onboarding = await read('src/components/onboarding.tsx');
  assert.match(onboarding, /step === 'position'[\s\S]*<OnboardingCards \/>/);
  const block = await read('src/components/onboarding-cards.tsx');
  assert.doesNotMatch(block, /@prisma|server\/db|window\.confirm|window\.alert/);
  assert.match(block, /postJson<\{ card: \{ id: string \} \}>\('\/api\/cards'/);
  assert.match(block, /\/api\/cards\/\$\{created\.card\.id\}\/statements/);
  assert.match(block, /\/api\/card-statements\/\$\{statement\.statement\.id\}\/items/);
  assert.match(block, /idempotencyKey: keys\.card/);
  assert.match(block, /idempotencyKey: keys\.statement/);
  assert.match(block, /clientKey: instalment\.clientKey/);
  assert.match(block, /disabled=\{busy\}/);
  assert.doesNotMatch(block, /cardNumber|cvv|senha do cartão/i);
});
