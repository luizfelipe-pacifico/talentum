import { type APIRequestContext, expect as baseExpect, type Page, test } from '@playwright/test';

/* Cartões, faturas, parcelas e benefícios (Stage 8) na interface e na API local.
   Só dados sintéticos. Cada teste usa um apelido próprio, porque o servidor
   pode ser reaproveitado entre execuções locais (reuseExistingServer) e o
   apelido é único por perfil. Nenhum teste cria conta: o Dashboard dos testes
   de smoke continua no estado vazio. */

/* Cada gravação passa por três rotas que o `next dev` compila no primeiro uso;
   com a máquina carregada isso passa dos 5 s padrão sem ser defeito. */
const expect = baseExpect.configure({ timeout: 30_000 });
test.describe.configure({ timeout: 180_000 });

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

/** Chamada à API local com um código de ação novo, como o cliente faz. */
async function api(request: APIRequestContext, method: 'GET' | 'POST', path: string, data?: unknown) {
  // O código vale para o caminho, sem a query string (src/server/http.ts).
  const issued = await request.post('/api/action-codes', { data: { method, path: path.split('?')[0] } });
  expect(issued.ok(), `código de ação para ${method} ${path}`).toBe(true);
  const { actionCode } = await issued.json();
  const headers = { 'X-Action-Code': actionCode };
  return method === 'GET' ? request.get(path, { headers }) : request.post(path, { headers, data });
}

const unique = (prefix: string) => `${prefix} ${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

/** Garante o perfil local passando pelo primeiro acesso, como a pessoa faria. */
async function ensureProfile(request: APIRequestContext) {
  const created = await api(request, 'POST', '/api/onboarding', {});
  expect([200, 201]).toContain(created.status());
}

test('primeiro acesso: cartão, fatura atual e compra parcelada viram limite disponível e parcelas futuras', async ({ page }) => {
  const errors = collectErrors(page);
  const name = unique('Cartão E2E');

  await page.goto('/onboarding/posicao-atual');
  // Com outro cartão já cadastrado (testes em paralelo), o botão diz "Cadastrar outro cartão".
  await page.getByRole('button', { name: /^Cadastrar (cartão e fatura|outro cartão)$/ }).click();
  await page.getByLabel('Apelido do cartão').fill(name);
  await page.getByLabel('Dia do vencimento').fill('10');
  await page.getByLabel('Dia do fechamento (opcional)').fill('3');
  await page.getByLabel('Limite (opcional)').fill('5.000,00');
  await page.getByLabel('Valor da fatura').fill('1.200,00');
  await page.getByRole('button', { name: 'Adicionar compra parcelada' }).click();
  await page.getByLabel('Descrição da compra 1').fill('Notebook sintético');
  await page.getByLabel('Valor da parcela').fill('300,00');
  await page.getByLabel('Parcela desta fatura').fill('2/4');
  // Clique duplo: o botão trava e as chaves de idempotência evitam o segundo cartão.
  await page.getByRole('button', { name: 'Salvar cartão' }).dblclick();
  await expect(page.getByRole('listitem').filter({ hasText: name })).toContainText('R$ 1.200,00');

  await page.goto('/extratos/cartoes');
  const tile = page.getByRole('link', { name: new RegExp(name) });
  await expect(tile).toHaveCount(1);
  // 5.000 − 1.200 da fatura − 2 × 300 das parcelas 3 e 4 = 3.200.
  await expect(tile).toContainText('Limite disponível estimado');
  await expect(tile).toContainText('R$ 3.200,00');

  await tile.click();
  const future = page.getByRole('region', { name: 'Parcelas futuras' });
  await expect(future).toContainText('Estimativa');
  await expect(future.getByRole('listitem')).toHaveCount(2);
  await expect(page.getByText('Limite disponível estimado')).toBeVisible();
  expect(errors).toEqual([]);
});

test('regra de acúmulo mostra a estimativa da fatura sem prometer o valor', async ({ page, request }) => {
  const errors = collectErrors(page);
  await ensureProfile(request);
  const card = await api(request, 'POST', '/api/cards', { name: unique('Cartão benefício'), dueDay: 15, idempotencyKey: crypto.randomUUID() });
  expect(card.status()).toBe(201);
  const { card: created } = await card.json();
  const today = new Date();
  const due = new Date(today.getFullYear(), today.getMonth() + 1, 15);
  const closing = new Date(due.getFullYear(), due.getMonth(), 8);
  const civil = (date: Date) => `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}-${`${date.getDate()}`.padStart(2, '0')}`;
  const statement = await api(request, 'POST', `/api/cards/${created.id}/statements`, {
    closingDate: civil(closing),
    dueDate: civil(due),
    totalCents: '200000',
    isEstimated: true,
    idempotencyKey: crypto.randomUUID(),
  });
  expect(statement.status()).toBe(201);

  await page.goto(`/extratos/cartoes/${created.id}`);
  const benefits = page.getByRole('region', { name: 'Benefícios' });
  await benefits.getByRole('button', { name: 'Adicionar programa' }).click();
  await benefits.getByLabel('Tipo').selectOption('cashback');
  await benefits.getByLabel('Programa').fill('Cashback sintético');
  await benefits.getByLabel('Saldo atual').fill('10,00');
  await benefits.getByLabel('Cashback sobre o gasto (%)').fill('1,5');
  // Clique duplo: um programa só.
  await benefits.getByRole('button', { name: 'Salvar programa' }).dblclick();

  await expect(benefits.getByRole('listitem')).toHaveCount(1);
  await expect(benefits).toContainText('Regra informada: 1,5% do gasto em cashback.');
  // Fatura sem itens: o gasto é o total, R$ 2.000,00; 1,5% = R$ 30,00.
  await expect(benefits).toContainText('cerca de R$ 30,00');
  await expect(benefits).toContainText('O valor creditado pelo programa pode ser diferente.');
  expect(errors).toEqual([]);
});

test('API: reenviar o mesmo cadastro devolve o registro criado; fatura entra na linha do tempo', async ({ request }) => {
  await ensureProfile(request);
  const key = crypto.randomUUID();
  const body = { name: unique('Cartão reenvio'), dueDay: 5, idempotencyKey: key };
  const first = await api(request, 'POST', '/api/cards', body);
  const second = await api(request, 'POST', '/api/cards', body);
  expect(first.status()).toBe(201);
  expect(second.status()).toBe(200);
  const [a, b] = [await first.json(), await second.json()];
  expect(b.card.id).toBe(a.card.id);
  expect(b.replayed).toBe(true);

  // Outro envio (outra chave) com o mesmo apelido é outro cadastro: 409 no formato único.
  const clash = await api(request, 'POST', '/api/cards', { ...body, idempotencyKey: crypto.randomUUID() });
  expect(clash.status()).toBe(409);
  expect((await clash.json()).error.code).toBe('CARD_ALREADY_EXISTS');

  // Sem chave, o cadastro é recusado.
  const missing = await api(request, 'POST', '/api/cards', { name: unique('Cartão sem chave'), dueDay: 5 });
  expect(missing.status()).toBe(400);

  const statement = await api(request, 'POST', `/api/cards/${a.card.id}/statements`, {
    closingDate: '2030-01-03',
    dueDate: '2030-01-10',
    totalCents: '1000',
    idempotencyKey: crypto.randomUUID(),
  });
  expect(statement.status()).toBe(201);

  const timeline = await api(request, 'GET', '/api/timeline-events?domain=cards');
  expect(timeline.ok()).toBe(true);
  const { events } = await timeline.json();
  const event = events.find((row: { title: string }) => row.title === 'Fatura de cartão cadastrada');
  expect(event).toBeTruthy();
  // Redigido: sem valor e sem apelido do cartão.
  expect(event.description).not.toContain(body.name);
  expect(event.description).not.toMatch(/R\$|\d/);
});
