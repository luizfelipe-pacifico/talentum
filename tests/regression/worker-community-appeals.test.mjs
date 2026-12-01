import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorker } from './helpers/worker.mjs';

/* Pedido de revisão de decisões da moderação (Stage 20; docs/SECURITY.md,
   Feedback community). Cada teste descreve o abuso ou a falha que impede:
   pedido de quem não é autor, pedido repetido ou concorrente, decisão tomada
   por quem não modera, conteúdo restaurado que continua escondido, texto
   guardado além do prazo publicado e dado pessoal em resposta ou trilha. */

const idem = (key) => ({ 'Idempotency-Key': key });
const newPost = { title: 'Importar extrato do cartão', body: 'Seria útil importar a fatura do cartão em OFX.' };
const statement = 'O texto não tinha valores nem dados de outra pessoa; era só a descrição do problema.';

/** Autora publica, moderação oculta citando uma regra; devolve o ID da decisão como a autora o vê. */
async function hiddenPost(w, { rule = 'OFF_TOPIC' } = {}) {
  const a = await w.session({ email: 'autora@exemplo.test', name: 'Autora' });
  const b = await w.session({ email: 'outra@exemplo.test', name: 'Outra' });
  const mod = await w.session({ email: 'moderacao@exemplo.test', name: 'Moderação', moderator: true });
  const { post } = await (await w.call('POST', '/api/feedback/posts', { body: newPost, headers: { ...a.auth, ...idem(`chave-post-${a.userId}`) } })).json();
  const hide = await w.call('POST', '/api/feedback/moderation/actions', { body: { action: 'HIDE', postId: post.id, rule, reason: 'Não trata do Talentum.' }, headers: mod.auth });
  assert.equal(hide.status, 200);
  const { decisions } = await (await w.call('GET', '/api/feedback/decisions', { headers: a.auth })).json();
  return { a, b, mod, post, decision: decisions[0] };
}

const appeal = (w, who, decisionId, key, text = statement) =>
  w.call('POST', `/api/feedback/decisions/${decisionId}/appeal`, { body: { statement: text }, headers: { ...who.auth, ...idem(key) } });

test('a autora vê a decisão com regra, motivo e prazo; sem sessão, 401', async () => {
  const w = await createWorker();
  const { post, decision } = await hiddenPost(w);
  assert.equal((await w.call('GET', '/api/feedback/decisions')).status, 401);
  assert.equal(decision.action, 'HIDE');
  assert.equal(decision.rule, 'OFF_TOPIC');
  assert.equal(decision.reason, 'Não trata do Talentum.');
  assert.equal(decision.target.type, 'POST');
  assert.equal(decision.target.postId, post.id);
  assert.equal(decision.target.state, 'MODERATED');
  assert.equal(decision.canAppeal, true);
  assert.equal(decision.appeal, null);
  const days = (Date.parse(decision.appealUntil) - Date.parse(decision.createdAt)) / 86_400_000;
  assert.equal(Math.round(days), 30);
});

test('a autora continua vendo a própria sugestão oculta; outras pessoas recebem 404', async () => {
  const w = await createWorker();
  const { a, b, post } = await hiddenPost(w);
  assert.equal((await w.call('GET', `/api/feedback/posts/${post.id}`, { headers: b.auth })).status, 404);
  const own = await w.call('GET', `/api/feedback/posts/${post.id}`, { headers: a.auth });
  assert.equal(own.status, 200);
  const body = await own.json();
  assert.equal(body.post.status, 'HIDDEN');
  assert.equal(body.post.viewerIsAuthor, true);
  // Oculta não volta às listas públicas nem por quem escreveu.
  const list = await (await w.call('GET', '/api/feedback/posts', { headers: a.auth })).json();
  assert.equal(list.posts.length, 0);
});

test('só quem escreveu pede revisão: outra pessoa e a moderação recebem 404', async () => {
  const w = await createWorker();
  const { a, b, mod, decision } = await hiddenPost(w);
  assert.equal((await appeal(w, b, decision.id, 'chave-outra-0001')).status, 404);
  assert.equal((await appeal(w, mod, decision.id, 'chave-moder-0001')).status, 404);
  const { decisions } = await (await w.call('GET', '/api/feedback/decisions', { headers: b.auth })).json();
  assert.equal(decisions.length, 0, 'a lista mostra só decisões sobre o conteúdo de quem pede');
  const ok = await appeal(w, a, decision.id, 'chave-autora-001');
  assert.equal(ok.status, 201);
  assert.equal((await ok.json()).appeal.status, 'OPEN');
});

test('um pedido por decisão: mesma chave devolve o mesmo; outra chave, 409; concorrência cria um só', async () => {
  const w = await createWorker();
  const { a, decision } = await hiddenPost(w);
  const first = await appeal(w, a, decision.id, 'chave-pedido-001');
  assert.equal(first.status, 201);
  const replay = await appeal(w, a, decision.id, 'chave-pedido-001');
  assert.equal(replay.status, 201);
  assert.deepEqual(await replay.json(), await first.json());
  const other = await appeal(w, a, decision.id, 'chave-pedido-002');
  assert.equal(other.status, 409);
  assert.equal((await other.json()).error.code, 'APPEAL_EXISTS');
  assert.equal(w.env.DB.raw.prepare('SELECT COUNT(*) n FROM feedback_appeals').get().n, 1);

  const w2 = await createWorker();
  const second = await hiddenPost(w2);
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => appeal(w2, second.a, second.decision.id, `chave-concorrente-${i}`)));
  const statuses = results.map((r) => r.status).sort();
  assert.equal(statuses.filter((s) => s === 201).length, 1, `statuses: ${statuses}`);
  assert.ok(statuses.every((s) => s === 201 || s === 409), `statuses: ${statuses}`);
  assert.equal(w2.env.DB.raw.prepare('SELECT COUNT(*) n FROM feedback_appeals').get().n, 1);
});

test('texto do pedido é validado e normalizado; campos extras são ignorados', async () => {
  const w = await createWorker();
  const { a, decision } = await hiddenPost(w);
  const short = await appeal(w, a, decision.id, 'chave-curta-0001', 'curto');
  assert.equal((await short.json()).error.code, 'INVALID_STATEMENT');
  const long = await appeal(w, a, decision.id, 'chave-longa-0001', 'x'.repeat(1001));
  assert.equal((await long.json()).error.code, 'INVALID_STATEMENT');
  const sneaky = await w.call('POST', `/api/feedback/decisions/${decision.id}/appeal`, {
    body: { statement: `${statement}\u202e`, status: 'RESTORED', appellant_user_id: 'outra' },
    headers: { ...a.auth, ...idem('chave-extra-0001') },
  });
  assert.equal(sneaky.status, 201);
  const row = w.env.DB.raw.prepare('SELECT status,appellant_user_id,statement FROM feedback_appeals').get();
  assert.equal(row.status, 'OPEN');
  assert.equal(row.appellant_user_id, a.userId);
  assert.doesNotMatch(row.statement, /\u202e/);
  assert.equal((await w.call('POST', `/api/feedback/decisions/${decision.id}/appeal`, { body: { statement }, headers: a.auth })).status, 400, 'sem chave');
  // Travessia é recusada já na emissão do código de ação (400) ou na rota (404); nunca chega ao banco.
  assert.ok([400, 404].includes((await appeal(w, a, '../x', 'chave-traves-001')).status));
});

test('fora do prazo de 30 dias ou depois de restaurado, não há pedido', async () => {
  const w = await createWorker();
  const { a, mod, post, decision } = await hiddenPost(w);
  const old = new Date(Date.now() - 31 * 86_400_000).toISOString();
  w.env.DB.raw.prepare('UPDATE moderation_actions SET created_at=? WHERE id=?').run(old, decision.id);
  const late = await appeal(w, a, decision.id, 'chave-tarde-0001');
  assert.equal(late.status, 409);
  assert.equal((await late.json()).error.code, 'APPEAL_WINDOW_CLOSED');

  w.env.DB.raw.prepare('UPDATE moderation_actions SET created_at=? WHERE id=?').run(new Date().toISOString(), decision.id);
  await w.call('POST', '/api/feedback/moderation/actions', { body: { action: 'RESTORE', postId: post.id, reason: 'Revisto pela moderação.' }, headers: mod.auth });
  const superseded = await appeal(w, a, decision.id, 'chave-supera-001');
  assert.equal(superseded.status, 409);
  assert.equal((await superseded.json()).error.code, 'DECISION_SUPERSEDED');
  const { decisions } = await (await w.call('GET', '/api/feedback/decisions', { headers: a.auth })).json();
  assert.equal(decisions.find((d) => d.id === decision.id).target.state, 'RESTORED');
  assert.equal(decisions.find((d) => d.id === decision.id).canAppeal, false);
});

test('só a moderação lista e decide pedidos', async () => {
  const w = await createWorker();
  const { a, b, decision } = await hiddenPost(w);
  const { appeal: filed } = await (await appeal(w, a, decision.id, 'chave-modera-001')).json();
  assert.equal((await w.call('GET', '/api/feedback/moderation/appeals', { headers: a.auth })).status, 403);
  assert.equal((await w.call('GET', '/api/feedback/moderation/appeals')).status, 401);
  for (const who of [a, b]) {
    const response = await w.call('POST', `/api/feedback/moderation/appeals/${filed.id}/decision`, { body: { outcome: 'RESTORE', reason: 'Eu mesma decido.' }, headers: who.auth });
    assert.equal(response.status, 403);
  }
  assert.equal(w.env.DB.raw.prepare('SELECT status FROM feedback_appeals').get().status, 'OPEN');
  assert.equal(w.env.DB.raw.prepare('SELECT status FROM feedback_posts').get().status, 'HIDDEN');
});

test('restaurar devolve o conteúdo ao público e responde à autora; repetir não muda nada', async () => {
  const w = await createWorker();
  const { a, mod, post, decision } = await hiddenPost(w);
  const { appeal: filed } = await (await appeal(w, a, decision.id, 'chave-restau-001')).json();
  const queue = await (await w.call('GET', '/api/feedback/moderation/appeals', { headers: mod.auth })).json();
  assert.equal(queue.appeals.length, 1);
  assert.equal(queue.appeals[0].statement, statement);
  assert.equal(queue.appeals[0].target.body, newPost.body, 'a moderação lê o conteúdo para revisar');
  assert.equal(queue.appeals[0].decision.byViewer, true, 'avisa quem tomou a decisão original');
  const bad = await w.call('POST', `/api/feedback/moderation/appeals/${filed.id}/decision`, { body: { outcome: 'APAGAR', reason: 'Motivo sintético.' }, headers: mod.auth });
  assert.equal((await bad.json()).error.code, 'INVALID_OUTCOME');
  const restore = await w.call('POST', `/api/feedback/moderation/appeals/${filed.id}/decision`, {
    body: { outcome: 'RESTORE', reason: 'A sugestão trata de importação; está no tema.' },
    headers: mod.auth,
  });
  assert.equal(restore.status, 200);
  assert.equal((await restore.json()).appeal.status, 'RESTORED');
  assert.equal((await w.call('GET', `/api/feedback/posts/${post.id}`)).status, 200, 'visível de novo para qualquer pessoa');
  const list = await (await w.call('GET', '/api/feedback/posts')).json();
  assert.equal(list.posts.length, 1);
  const again = await w.call('POST', `/api/feedback/moderation/appeals/${filed.id}/decision`, { body: { outcome: 'RESTORE', reason: 'De novo.' }, headers: mod.auth });
  assert.equal(again.status, 200, 'mesma decisão repetida é idempotente');
  const flip = await w.call('POST', `/api/feedback/moderation/appeals/${filed.id}/decision`, { body: { outcome: 'UPHOLD', reason: 'Mudei de ideia.' }, headers: mod.auth });
  assert.equal(flip.status, 409);
  assert.equal((await flip.json()).error.code, 'APPEAL_ALREADY_DECIDED');
  const { decisions } = await (await w.call('GET', '/api/feedback/decisions', { headers: a.auth })).json();
  const mine = decisions.find((d) => d.id === decision.id);
  assert.equal(mine.appeal.status, 'RESTORED');
  assert.equal(mine.appeal.response, 'A sugestão trata de importação; está no tema.');
  assert.equal((await w.call('GET', '/api/feedback/moderation/appeals', { headers: mod.auth }).then((r) => r.json())).appeals.length, 0);
  assert.equal(w.env.DB.raw.prepare("SELECT COUNT(*) n FROM audit_events WHERE action='FEEDBACK_APPEAL_RESTORED'").get().n, 1);
});

test('decisões concorrentes sobre o mesmo pedido: uma vence, a outra recebe 409', async () => {
  const w = await createWorker();
  const { a, mod, decision } = await hiddenPost(w);
  const mod2 = await w.session({ moderator: true });
  const { appeal: filed } = await (await appeal(w, a, decision.id, 'chave-corrida-01')).json();
  const [x, y] = await Promise.all([
    w.call('POST', `/api/feedback/moderation/appeals/${filed.id}/decision`, { body: { outcome: 'RESTORE', reason: 'Restaurar.' }, headers: mod.auth }),
    w.call('POST', `/api/feedback/moderation/appeals/${filed.id}/decision`, { body: { outcome: 'UPHOLD', reason: 'Manter.' }, headers: mod2.auth }),
  ]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409]);
  const status = w.env.DB.raw.prepare('SELECT status FROM feedback_appeals').get().status;
  const post = w.env.DB.raw.prepare('SELECT status FROM feedback_posts').get().status;
  assert.equal(post, status === 'RESTORED' ? 'PUBLISHED' : 'HIDDEN', 'o conteúdo segue a decisão que venceu');
});

test('exclusão pela moderação guarda o texto para a revisão; manter a decisão apaga o texto', async () => {
  const w = await createWorker();
  const a = await w.session();
  const mod = await w.session({ moderator: true });
  const { post } = await (await w.call('POST', '/api/feedback/posts', { body: newPost, headers: { ...a.auth, ...idem('chave-exclui-001') } })).json();
  const del = await w.call('DELETE', `/api/feedback/posts/${post.id}`, { body: { rule: 'FINANCIAL_DATA', reason: 'Mostrava o saldo da conta.' }, headers: mod.auth });
  assert.equal(del.status, 200);
  assert.equal((await w.call('GET', `/api/feedback/posts/${post.id}`, { headers: a.auth })).status, 404, 'excluída não aparece nem para a autora');
  assert.equal(w.env.DB.raw.prepare('SELECT body FROM feedback_posts').get().body, newPost.body, 'texto guardado durante o prazo de revisão');
  const { decisions } = await (await w.call('GET', '/api/feedback/decisions', { headers: a.auth })).json();
  assert.equal(decisions[0].action, 'DELETE');
  assert.equal(decisions[0].rule, 'FINANCIAL_DATA');
  assert.equal(decisions[0].reason, 'Mostrava o saldo da conta.');
  assert.equal(decisions[0].target.preview, newPost.title);
  const { appeal: filed } = await (await appeal(w, a, decisions[0].id, 'chave-exclui-002')).json();
  const uphold = await w.call('POST', `/api/feedback/moderation/appeals/${filed.id}/decision`, { body: { outcome: 'UPHOLD', reason: 'O saldo aparece no segundo parágrafo.' }, headers: mod.auth });
  assert.equal(uphold.status, 200);
  const row = w.env.DB.raw.prepare('SELECT status,title,body FROM feedback_posts').get();
  assert.deepEqual({ ...row }, { status: 'DELETED', title: '', body: '' });
  const after = await (await w.call('GET', '/api/feedback/decisions', { headers: a.auth })).json();
  assert.equal(after.decisions[0].appeal.status, 'UPHELD');
  assert.equal(after.decisions[0].target.preview, null);
});

test('exclusão pela moderação restaurada volta com o texto original', async () => {
  const w = await createWorker();
  const a = await w.session();
  const b = await w.session();
  const mod = await w.session({ moderator: true });
  const { post } = await (await w.call('POST', '/api/feedback/posts', { body: newPost, headers: { ...a.auth, ...idem('chave-volta-0001') } })).json();
  const { comment } = await (
    await w.call('POST', `/api/feedback/posts/${post.id}/comments`, { body: { body: 'Comentário sintético de outra pessoa.' }, headers: { ...b.auth, ...idem('chave-volta-0002') } })
  ).json();
  await w.call('DELETE', `/api/feedback/comments/${comment.id}`, { body: { rule: 'ABUSE', reason: 'Ataque pessoal.' }, headers: mod.auth });
  const { decisions } = await (await w.call('GET', '/api/feedback/decisions', { headers: b.auth })).json();
  assert.equal(decisions[0].target.type, 'COMMENT');
  assert.equal(decisions[0].target.postId, post.id);
  const { appeal: filed } = await (await appeal(w, b, decisions[0].id, 'chave-volta-0003')).json();
  await w.call('POST', `/api/feedback/moderation/appeals/${filed.id}/decision`, { body: { outcome: 'RESTORE', reason: 'Crítica ao produto, não à pessoa.' }, headers: mod.auth });
  const detail = await (await w.call('GET', `/api/feedback/posts/${post.id}`)).json();
  assert.equal(detail.comments[0].status, 'PUBLISHED');
  assert.equal(detail.comments[0].body, 'Comentário sintético de outra pessoa.');
});

test('comentário oculto: a autora lê o próprio texto; o público não', async () => {
  const w = await createWorker();
  const a = await w.session();
  const b = await w.session();
  const mod = await w.session({ moderator: true });
  const { post } = await (await w.call('POST', '/api/feedback/posts', { body: newPost, headers: { ...a.auth, ...idem('chave-ocult-0001') } })).json();
  const { comment } = await (await w.call('POST', `/api/feedback/posts/${post.id}/comments`, { body: { body: 'Texto sintético oculto.' }, headers: { ...b.auth, ...idem('chave-ocult-0002') } })).json();
  await w.call('POST', '/api/feedback/moderation/actions', { body: { action: 'HIDE', commentId: comment.id, rule: 'SPAM', reason: 'Repetido.' }, headers: mod.auth });
  const pub = await (await w.call('GET', `/api/feedback/posts/${post.id}`, { headers: a.auth })).json();
  assert.equal(pub.comments[0].body, null);
  assert.equal(pub.comments[0].viewerOwnsHidden, false);
  const own = await (await w.call('GET', `/api/feedback/posts/${post.id}`, { headers: b.auth })).json();
  assert.equal(own.comments[0].body, 'Texto sintético oculto.');
  assert.equal(own.comments[0].viewerOwnsHidden, true);
  assert.equal(own.comments[0].viewerIsAuthor, false, 'oculto não oferece editar');
});

test('regra citada pela moderação vem de uma lista fechada', async () => {
  const w = await createWorker();
  const a = await w.session();
  const mod = await w.session({ moderator: true });
  const { post } = await (await w.call('POST', '/api/feedback/posts', { body: newPost, headers: { ...a.auth, ...idem('chave-regra-0001') } })).json();
  const bad = await w.call('POST', '/api/feedback/moderation/actions', { body: { action: 'HIDE', postId: post.id, rule: 'DROP TABLE', reason: 'Motivo.' }, headers: mod.auth });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error.code, 'INVALID_RULE');
  assert.equal(w.env.DB.raw.prepare('SELECT status FROM feedback_posts').get().status, 'PUBLISHED');
});

test('quem exclui o próprio conteúdo oculto encerra o pedido e apaga o texto', async () => {
  const w = await createWorker();
  const { a, mod, post, decision } = await hiddenPost(w);
  await appeal(w, a, decision.id, 'chave-retira-001');
  assert.equal((await w.call('DELETE', `/api/feedback/posts/${post.id}`, { headers: a.auth })).status, 200);
  const row = w.env.DB.raw.prepare('SELECT status,statement FROM feedback_appeals').get();
  assert.equal(row.status, 'WITHDRAWN');
  assert.equal(row.statement, '', 'o texto do pedido sai junto');
  assert.equal((await (await w.call('GET', '/api/feedback/moderation/appeals', { headers: mod.auth })).json()).appeals.length, 0);
});

test('respostas e trilhas não carregam e-mail, ID de conta nem o texto do pedido', async () => {
  const w = await createWorker();
  const { a, mod, decision } = await hiddenPost(w);
  const { appeal: filed } = await (await appeal(w, a, decision.id, 'chave-privad-001')).json();
  const mine = await (await w.call('GET', '/api/feedback/decisions', { headers: a.auth })).text();
  const queue = await (await w.call('GET', '/api/feedback/moderation/appeals', { headers: mod.auth })).text();
  await w.call('POST', `/api/feedback/moderation/appeals/${filed.id}/decision`, { body: { outcome: 'UPHOLD', reason: 'Mantida.' }, headers: mod.auth });
  for (const text of [mine, queue]) {
    assert.doesNotMatch(text, /@exemplo\.test/);
    assert.ok(!text.includes(a.userId), 'sem ID da conta da autora');
    assert.ok(!text.includes(mod.userId), 'sem ID da conta de quem moderou');
    assert.doesNotMatch(text, /sub-sintetico/);
  }
  assert.doesNotMatch(mine, /moderator|Moderação/, 'a autora não vê quem moderou');
  const events = w.env.DB.raw.prepare("SELECT action,resource_type,resource_id,metadata_json FROM audit_events WHERE action LIKE 'FEEDBACK_APPEAL_%'").all();
  assert.deepEqual(events.map((e) => e.action).sort(), ['FEEDBACK_APPEAL_FILED', 'FEEDBACK_APPEAL_UPHELD']);
  for (const event of events) {
    assert.equal(event.resource_type, 'feedback_appeal');
    assert.equal(event.resource_id, filed.id);
    assert.ok(!JSON.stringify(event).includes('descrição do problema'), 'texto do pedido fora da trilha');
    assert.ok(!JSON.stringify(event).includes('Mantida'), 'resposta fora da trilha');
  }
});

test('Turnstile e limite por pessoa valem para o pedido', async () => {
  const w = await createWorker({ env: { TURNSTILE_SECRET_KEY: 'segredo-turnstile-sintetico' } });
  w.providers.state.turnstile = { success: true, hostname: 'localhost', action: 'community' };
  const a = await w.session();
  const mod = await w.session({ moderator: true });
  const { post } = await (
    await w.call('POST', '/api/feedback/posts', { body: { ...newPost, turnstileToken: 'token-sintetico-turnstile' }, headers: { ...a.auth, ...idem('chave-turnst-001') } })
  ).json();
  await w.call('POST', '/api/feedback/moderation/actions', { body: { action: 'HIDE', postId: post.id, rule: 'SPAM', reason: 'Motivo sintético.' }, headers: mod.auth });
  const { decisions } = await (await w.call('GET', '/api/feedback/decisions', { headers: a.auth })).json();
  const without = await appeal(w, a, decisions[0].id, 'chave-turnst-002');
  assert.equal((await without.json()).error.code, 'CHALLENGE_FAILED');
  const ok = await w.call('POST', `/api/feedback/decisions/${decisions[0].id}/appeal`, {
    body: { statement, turnstileToken: 'token-sintetico-turnstile' },
    headers: { ...a.auth, ...idem('chave-turnst-003') },
  });
  assert.equal(ok.status, 201);

  const w2 = await createWorker();
  const { a: author, decision } = await hiddenPost(w2);
  let last = 0;
  for (let i = 0; i < 11; i += 1) last = (await appeal(w2, author, decision.id, `chave-limite-${i}0`, 'curto')).status;
  assert.equal(last, 429);
});

test('retenção: texto excluído pela moderação sai em 30 dias sem pedido aberto; pedido decidido sai em 180', async () => {
  const w = await createWorker();
  const { purge } = await import(new URL('../../cloudflare/src/maintenance.ts', import.meta.url).href);
  const a = await w.session();
  const mod = await w.session({ moderator: true });
  const db = w.env.DB.raw;
  const ids = [];
  for (const key of ['chave-reten-0001', 'chave-reten-0002']) {
    const { post } = await (await w.call('POST', '/api/feedback/posts', { body: newPost, headers: { ...a.auth, ...idem(key) } })).json();
    await w.call('DELETE', `/api/feedback/posts/${post.id}`, { body: { rule: 'SPAM', reason: 'Repetido.' }, headers: mod.auth });
    ids.push(post.id);
  }
  const { decisions } = await (await w.call('GET', '/api/feedback/decisions', { headers: a.auth })).json();
  const withAppeal = decisions.find((d) => d.target.postId === ids[1]);
  await appeal(w, a, withAppeal.id, 'chave-reten-0003');
  const old = new Date(Date.now() - 31 * 86_400_000).toISOString();
  db.prepare('UPDATE feedback_posts SET deleted_at=?').run(old);
  await purge(w.env);
  assert.equal(db.prepare('SELECT body FROM feedback_posts WHERE id=?').get(ids[0]).body, '', 'sem pedido: texto apagado');
  assert.equal(db.prepare('SELECT body FROM feedback_posts WHERE id=?').get(ids[1]).body, newPost.body, 'pedido aberto: texto mantido');

  const { appeals } = await (await w.call('GET', '/api/feedback/moderation/appeals', { headers: mod.auth })).json();
  await w.call('POST', `/api/feedback/moderation/appeals/${appeals[0].id}/decision`, { body: { outcome: 'UPHOLD', reason: 'Mantida.' }, headers: mod.auth });
  db.prepare('UPDATE feedback_appeals SET decided_at=?').run(new Date(Date.now() - 181 * 86_400_000).toISOString());
  await purge(w.env);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM feedback_appeals').get().n, 0);
});

test('excluir a conta apaga o texto guardado para revisão e os pedidos', async () => {
  const w = await createWorker();
  const a = await w.session();
  const mod = await w.session({ moderator: true });
  const { post } = await (await w.call('POST', '/api/feedback/posts', { body: newPost, headers: { ...a.auth, ...idem('chave-conta-0001') } })).json();
  await w.call('DELETE', `/api/feedback/posts/${post.id}`, { body: { rule: 'SPAM', reason: 'Repetido.' }, headers: mod.auth });
  const { decisions } = await (await w.call('GET', '/api/feedback/decisions', { headers: a.auth })).json();
  assert.equal((await appeal(w, a, decisions[0].id, 'chave-conta-0002')).status, 201);
  const response = await w.call('DELETE', '/api/me', { body: { confirm: 'EXCLUIR' }, headers: a.auth });
  assert.equal(response.status, 200);
  const db = w.env.DB.raw;
  assert.equal(db.prepare('SELECT COUNT(*) n FROM feedback_appeals').get().n, 0);
  const row = db.prepare('SELECT status,title,body FROM feedback_posts').get();
  assert.deepEqual({ ...row }, { status: 'DELETED', title: '', body: '' });
});
