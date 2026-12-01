import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/* Regras da comunidade e pedido de revisão na LP (Stage 20). Cada teste
   descreve a falha que impede: rota que aceita formulário de outro site, ID de
   formulário virando outro caminho do Worker, pedido sem chave de idempotência
   ou sem desafio, regra citada sem seção correspondente, minuta apresentada
   como texto final e listas de regras divergentes entre a LP e o Worker. */

const root = new URL('../../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const forms = await import(new URL('apps/web/src/server/community-forms.ts', root).href);
const moderation = await import(new URL('cloudflare/src/moderation.ts', root).href);

const APPEAL_ROUTE = 'apps/web/src/app/api/comunidade/revisoes/route.ts';
const DECIDE_ROUTE = 'apps/web/src/app/api/comunidade/moderacao/revisoes/route.ts';

test('as rotas de revisão conferem a origem, validam IDs e não mudam estado num GET', async () => {
  for (const path of [APPEAL_ROUTE, DECIDE_ROUTE]) {
    const source = await read(path);
    assert.match(source, /if \(!sameOrigin\(request\.headers\)\) return bffError\('FORBIDDEN', 403\)/, path);
    assert.doesNotMatch(source, /export async function GET/, path);
    assert.match(source, /isOpaqueId\((decisionId|appealId)\)/, path);
    assert.match(source, /isIdempotencyKey\(key\)/, path);
    // O ID só entra no caminho do Worker depois de validado.
    assert.ok(source.indexOf('isOpaqueId(') < source.indexOf('forwardForm('), path);
  }
  const appeal = await read(APPEAL_ROUTE);
  assert.match(appeal, /turnstileToken: formText\(form, TURNSTILE_FIELD\)/);
  assert.match(appeal, /,\s*key,?\s*\)/);
  const decide = await read(DECIDE_ROUTE);
  assert.match(decide, /appealOutcome\(/);
});

test('ocultar exige uma regra da lista publicada', async () => {
  const source = await read('apps/web/src/app/api/comunidade/moderacao/route.ts');
  assert.match(source, /action === 'HIDE' && !isModerationRule\(rule\)\) return backTo\(request, page, 'regra'\)/);
  assert.equal(forms.isModerationRule('SPAM'), true);
  for (const bad of ['spam', '', null, 'OTHER', 'constructor', '__proto__']) assert.equal(forms.isModerationRule(bad), false, String(bad));
  assert.equal(forms.appealOutcome('restaurar'), 'RESTORE');
  assert.equal(forms.appealOutcome('manter'), 'UPHOLD');
  assert.equal(forms.appealOutcome('toString'), null);
});

test('a LP e o Worker usam a mesma lista de regras e o mesmo prazo; cada regra tem seção nas regras', async () => {
  assert.deepEqual(Object.keys(forms.MODERATION_RULES).sort(), [...moderation.MODERATION_RULES].sort());
  assert.equal(forms.APPEAL_WINDOW_DAYS, moderation.APPEAL_WINDOW_DAYS);
  const migration = await read('cloudflare/migrations/0006_feedback_appeals.sql');
  for (const rule of moderation.MODERATION_RULES) assert.ok(migration.includes(`'${rule}'`), `migration aceita ${rule}`);
  const page = await read('apps/web/src/app/comunidade/regras/page.tsx');
  for (const key of Object.keys(forms.MODERATION_RULES)) assert.match(page, new RegExp(`id=\\{r\\.${key}\\.anchor\\}`), key);
  assert.match(page, /Minuta em revisão jurídica/);
  assert.doesNotMatch(page, /dangerouslySetInnerHTML/);
});

test('as regras são encontradas onde se publica, no rodapé, nos Termos e no mapa do site', async () => {
  assert.match(await read('apps/web/src/app/comunidade/nova/page.tsx'), /href="\/comunidade\/regras"/);
  assert.match(await read('apps/web/src/app/comunidade/page.tsx'), /href="\/comunidade\/regras"/);
  assert.match(await read('apps/web/src/components/lp/site-shell.tsx'), /href="\/comunidade\/regras"/);
  const terms = await read('apps/web/src/components/lp/legal-documents.tsx');
  assert.match(terms, /href="\/comunidade\/regras"/);
  assert.doesNotMatch(terms, /procedimento formal de recurso\s+ainda não existe/, 'os Termos não podem negar o canal que existe');
  const sitemap = await read('apps/web/src/app/sitemap.ts');
  assert.ok(sitemap.includes('`${SITE_URL}/comunidade/regras`'));
  assert.ok(!sitemap.includes('`${SITE_URL}/comunidade/revisoes`'), 'página privada fora do mapa');
});

test('os prazos publicados na Política de Privacidade são os do cron', async () => {
  const { RETENTION_DAYS } = await import(new URL('cloudflare/src/maintenance.ts', root).href);
  const privacy = await read('apps/web/src/components/lp/legal-documents.tsx');
  assert.match(privacy, new RegExp(`Apagado ${RETENTION_DAYS.moderatedText} dias depois da exclusão`));
  assert.match(privacy, new RegExp(`Apagados ${RETENTION_DAYS.appeals} dias depois da resposta`));
});

test('códigos do pedido de revisão viram avisos legíveis', () => {
  assert.equal(forms.noticeForWorkerError('APPEAL_EXISTS', 409), 'revisao-existente');
  assert.equal(forms.noticeForWorkerError('APPEAL_WINDOW_CLOSED', 409), 'prazo-encerrado');
  assert.equal(forms.noticeForWorkerError('DECISION_SUPERSEDED', 409), 'decisao-superada');
  assert.equal(forms.noticeForWorkerError('APPEAL_ALREADY_DECIDED', 409), 'revisao-ja-decidida');
  assert.equal(forms.noticeForWorkerError('INVALID_STATEMENT', 400), 'revisao-texto');
  assert.equal(forms.noticeForWorkerError('INVALID_RULE', 400), 'regra');
  assert.equal(forms.noticeForWorkerError('DECISION_NOT_FOUND', 404), 'nao-encontrado');
});
