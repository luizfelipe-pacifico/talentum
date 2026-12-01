import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/* Defeitos encontrados na revisão do Stage 8 (30/11/2026).

   1. Cadastrar cartão, fatura ou programa de benefício não era idempotente. A
      proteção era só a restrição única de apelido, vencimento ou programa: se a
      primeira requisição gravava e a resposta se perdia (rede, aba fechada,
      reenvio do formulário), o reenvio recebia 409 "já existe" e a tela dizia
      que o cadastro falhou, embora ele existisse. CLAUDE.md exige toda escrita
      idempotente, e a regra da casa é a do compromisso e da renda
      (tests/regression/double-submit-duplicates-obligation-and-income.test.mjs):
      chave UUID por envio, única por perfil, e o reenvio devolve o registro já
      criado.

   2. As rotas de cartão traduziam só P2002 e devolviam 500 com código próprio
      para todo o resto. Um P2025 (a linha sumiu entre a leitura e a escrita,
      por exemplo alterar um benefício que outra janela acabou de remover)
      virava "não pôde ser alterado" com status 500 em vez de 404, fora do
      mapeamento único de docs/SECURITY.md (item 18). */

const root = new URL('../../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

const schema = await read('prisma/schema.prisma');
const model = (name) => schema.slice(schema.indexOf(`model ${name} {`), schema.indexOf('\n}', schema.indexOf(`model ${name} {`)));

const CREATES = [
  ['CreditCard', 'src/app/api/cards/route.ts', 'cardCreateSchema'],
  ['CardStatement', 'src/app/api/cards/[cardId]/statements/route.ts', 'statementCreateSchema'],
  ['CardBenefit', 'src/app/api/cards/[cardId]/benefits/route.ts', 'benefitCreateSchema'],
];

for (const [name, route, schemaName] of CREATES) {
  test(`${name}: a chave de idempotência é única por perfil`, () => {
    const body = model(name);
    assert.match(body, /idempotencyKey\s+String\?/);
    assert.match(body, /@@unique\(\[profileId, idempotencyKey\]\)/);
  });

  test(`${route}: exige a chave e devolve o registro existente no reenvio`, async () => {
    const store = await read('src/server/card-store.ts');
    const start = store.indexOf(`export const ${schemaName}`);
    const block = store.slice(start, store.indexOf('\nexport ', start + 1));
    assert.match(block, /idempotencyKey/, `${schemaName} sem a chave`);
    assert.match(store, /const idempotencyKey = z\.string\(\)\.uuid\(\)/);

    const source = await read(route);
    const post = source.slice(source.indexOf('export async function POST'));
    const lookup = post.search(/idempotencyKey: input\.idempotencyKey/);
    assert.ok(lookup > 0, 'procura o envio anterior pela chave');
    assert.ok(lookup < post.search(/\.create\(/), 'antes de criar');
    assert.match(post, /prismaErrorKind\(error\) === 'conflict'[\s\S]{0,120}replay\(\)/, 'a corrida devolve o vencedor');
  });
}

test('as telas mandam uma chave por formulário aberto', async () => {
  const cards = await read('src/components/cards.tsx');
  assert.match(cards, /idempotencyKey: submitKey\.key/, 'cadastro de cartão');
  const detail = await read('src/components/card-detail.tsx');
  assert.equal(detail.match(/idempotencyKey: submitKey\.key/g)?.length, 2, 'fatura e benefício');
});

test('nenhuma rota de cartão devolve 500 próprio para erro do Prisma', async () => {
  const routes = [
    'src/app/api/cards/route.ts',
    'src/app/api/cards/[cardId]/route.ts',
    'src/app/api/cards/[cardId]/statements/route.ts',
    'src/app/api/cards/[cardId]/benefits/route.ts',
    'src/app/api/card-benefits/[benefitId]/route.ts',
    'src/app/api/card-statements/[statementId]/route.ts',
    'src/app/api/card-statements/[statementId]/items/route.ts',
    'src/app/api/card-statements/[statementId]/payments/route.ts',
  ];
  for (const path of routes) {
    const source = await read(path);
    assert.match(source, /prismaFailure\(error/, `${path}: usa o mapeamento único`);
    assert.doesNotMatch(source, /fail\('[A-Z_]+_FAILED', [^)]*, 500\)/, `${path}: 500 próprio esconde 404 e 409`);
  }
});
