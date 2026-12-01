import { type Ctx, requireSession } from './context.ts';
import type { Env } from './env.ts';
import { now } from './lib/crypto.ts';
import { auditEvent, record } from './lib/events.ts';
import { body, deny, json } from './lib/http.ts';
import { idempotent } from './lib/idempotency.ts';
import { BUCKETS, limit } from './lib/limits.ts';
import { boundedText, excerpt, opaqueId } from './lib/text.ts';
import { requireTurnstile } from './lib/turnstile.ts';
import { APPEAL_WINDOW_DAYS, moderationTrail, requireModerator } from './moderation.ts';

/* Pedido de revisão de decisões da moderação (Stage 20; docs/SECURITY.md,
   Feedback community; regras publicadas em /comunidade/regras).

   Quem escreveu um conteúdo ocultado ou excluído pela moderação vê a decisão
   (regra, motivo, data) e pode pedir UMA revisão por decisão, em até 30 dias.
   A unicidade é do banco (`UNIQUE(moderation_action_id)`), então pedidos
   repetidos ou concorrentes criam um só. Só a moderação lista e decide; a
   decisão é condicionada a `status='OPEN'`, então duas decisões simultâneas
   não se sobrepõem. Nenhuma resposta revela e-mail, ID de conta ou quem
   moderou; a trilha guarda só IDs opacos, nunca o texto do pedido. */

const DAY = 86_400_000;
const PAGE = 50;

type DecisionRow = {
  id: string;
  action: 'HIDE' | 'DELETE';
  rule: string | null;
  reason: string;
  created_at: string;
  post_id: string | null;
  comment_id: string | null;
  p_title: string | null;
  p_body: string | null;
  p_status: string | null;
  c_body: string | null;
  c_status: string | null;
  c_post: string | null;
  appeal_id: string | null;
  appeal_status: string | null;
  statement: string | null;
  response: string | null;
  appeal_created: string | null;
  decided_at: string | null;
  latest: number;
};

/* Só decisões que removem conteúdo de quem pede. "Mais recente" desempata pela
   ordem de gravação, porque duas decisões podem cair no mesmo milissegundo. */
const DECISIONS = `SELECT m.id,m.action,m.rule,m.reason,m.created_at,m.post_id,m.comment_id,
    p.title p_title,p.body p_body,p.status p_status,c.body c_body,c.status c_status,c.post_id c_post,
    a.id appeal_id,a.status appeal_status,a.statement,a.response,a.created_at appeal_created,a.decided_at,
    NOT EXISTS(SELECT 1 FROM moderation_actions l WHERE l.action IN ('HIDE','RESTORE','DELETE')
      AND (l.created_at>m.created_at OR (l.created_at=m.created_at AND l.rowid>m.rowid))
      AND ((m.comment_id IS NOT NULL AND l.comment_id=m.comment_id) OR (m.comment_id IS NULL AND l.comment_id IS NULL AND l.post_id=m.post_id))) latest
  FROM moderation_actions m
  LEFT JOIN feedback_comments c ON c.id=m.comment_id
  LEFT JOIN feedback_posts p ON p.id=m.post_id AND m.comment_id IS NULL
  LEFT JOIN feedback_appeals a ON a.moderation_action_id=m.id
  WHERE m.action IN ('HIDE','DELETE')
    AND ((m.comment_id IS NOT NULL AND c.author_user_id=?) OR (m.comment_id IS NULL AND p.author_user_id=?))`;

type TargetState = 'MODERATED' | 'RESTORED' | 'REMOVED' | 'SUPERSEDED';

function targetOf(row: DecisionRow) {
  const isComment = row.comment_id !== null;
  const status = (isComment ? row.c_status : row.p_status) ?? 'DELETED';
  const text = isComment ? (row.c_body ?? '') : (row.p_title ?? '') || (row.p_body ?? '');
  let state: TargetState;
  const moderatedState = row.action === 'HIDE' ? status === 'HIDDEN' : status === 'DELETED' && text !== '';
  if (moderatedState && row.latest === 1) state = 'MODERATED';
  else if (status === 'DELETED' && text === '') state = 'REMOVED';
  else if (status === 'PUBLISHED' || status === 'CLOSED') state = 'RESTORED';
  else state = 'SUPERSEDED';
  return {
    type: isComment ? ('COMMENT' as const) : ('POST' as const),
    postId: (isComment ? row.c_post : row.post_id) ?? null,
    commentId: row.comment_id,
    // O próprio texto da autora, para ela reconhecer o que foi moderado; nulo depois de apagado.
    preview: text === '' ? null : excerpt(text.replace(/\s+/g, ' '), 160),
    state,
  };
}

function decisionView(row: DecisionRow) {
  const target = targetOf(row);
  const appealUntil = new Date(Date.parse(row.created_at) + APPEAL_WINDOW_DAYS * DAY).toISOString();
  return {
    id: row.id,
    action: row.action,
    rule: row.rule,
    reason: row.reason,
    createdAt: row.created_at,
    appealUntil,
    target,
    canAppeal: row.appeal_id === null && target.state === 'MODERATED' && Date.now() <= Date.parse(appealUntil),
    appeal: row.appeal_id
      ? { id: row.appeal_id, status: row.appeal_status, statement: row.statement, createdAt: row.appeal_created, decidedAt: row.decided_at, response: row.response }
      : null,
  };
}

async function decisionsFor(e: Env, userId: string, decisionId?: string) {
  const statement = decisionId
    ? e.DB.prepare(`${DECISIONS} AND m.id=? LIMIT 1`).bind(userId, userId, decisionId)
    : e.DB.prepare(`${DECISIONS} ORDER BY m.created_at DESC,m.rowid DESC LIMIT ?`).bind(userId, userId, PAGE);
  return (await statement.all<DecisionRow>()).results.map(decisionView);
}

/** GET /api/feedback/decisions: decisões da moderação sobre o conteúdo de quem pede. */
export async function listDecisions(ctx: Ctx) {
  const session = await requireSession(ctx);
  await limit(ctx.e, BUCKETS.privateUser, session.user_id);
  return json({ decisions: await decisionsFor(ctx.e, session.user_id), appealWindowDays: APPEAL_WINDOW_DAYS });
}

/** POST /api/feedback/decisions/:decisionId/appeal {statement 10–1000, turnstileToken} + Idempotency-Key */
export async function fileAppeal(ctx: Ctx) {
  const session = await requireSession(ctx);
  const decisionId = opaqueId(ctx.params[0], 'DECISION_NOT_FOUND');
  const input = await body(ctx.r);
  return idempotent(ctx, session.user_id, `POST /api/feedback/decisions/${decisionId}/appeal`, input, async () => {
    await limit(ctx.e, BUCKETS.appealUser, session.user_id);
    const statement = boundedText(input.statement, 10, 1000, 'INVALID_STATEMENT');
    // Decisão de outra pessoa responde como inexistente: não confirma que o ID existe.
    const [decision] = await decisionsFor(ctx.e, session.user_id, decisionId);
    if (!decision) return deny('DECISION_NOT_FOUND', 404);
    if (decision.appeal) return deny('APPEAL_EXISTS', 409);
    if (decision.target.state !== 'MODERATED') return deny('DECISION_SUPERSEDED', 409);
    if (Date.now() > Date.parse(decision.appealUntil)) return deny('APPEAL_WINDOW_CLOSED', 409);
    await requireTurnstile(ctx.e, input.turnstileToken, 'community', ctx.ip);
    const id = crypto.randomUUID();
    const t = now();
    const inserted = await ctx.e.DB.prepare(
      'INSERT INTO feedback_appeals(id,moderation_action_id,appellant_user_id,statement,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(moderation_action_id) DO NOTHING',
    )
      .bind(id, decisionId, session.user_id, statement, 'OPEN', t, t)
      .run();
    if (inserted.meta.changes !== 1) return deny('APPEAL_EXISTS', 409);
    await record(auditEvent(ctx.e, 'FEEDBACK_APPEAL_FILED', { type: 'feedback_appeal', id }, 'SUCCESS', session.user_id));
    return { status: 201, body: { appeal: { id, status: 'OPEN' } } };
  });
}

type QueueRow = {
  id: string;
  statement: string;
  created_at: string;
  decision_id: string;
  action: string;
  rule: string | null;
  reason: string;
  decision_created: string;
  moderator_user_id: string;
  post_id: string | null;
  comment_id: string | null;
  title: string | null;
  p_body: string | null;
  p_status: string | null;
  c_body: string | null;
  c_status: string | null;
  c_post: string | null;
};

/** GET /api/feedback/moderation/appeals: pedidos abertos, do mais antigo ao mais recente. */
export async function appealQueue(ctx: Ctx) {
  const session = await requireModerator(ctx);
  const rows = await ctx.e.DB.prepare(
    `SELECT a.id,a.statement,a.created_at,m.id decision_id,m.action,m.rule,m.reason,m.created_at decision_created,m.moderator_user_id,
       m.post_id,m.comment_id,p.title,p.body p_body,p.status p_status,c.body c_body,c.status c_status,c.post_id c_post
     FROM feedback_appeals a JOIN moderation_actions m ON m.id=a.moderation_action_id
     LEFT JOIN feedback_comments c ON c.id=m.comment_id
     LEFT JOIN feedback_posts p ON p.id=m.post_id AND m.comment_id IS NULL
     WHERE a.status='OPEN' ORDER BY a.created_at ASC,a.rowid ASC LIMIT 100`,
  ).all<QueueRow>();
  return json({
    appeals: rows.results.map((r) => ({
      id: r.id,
      statement: r.statement,
      createdAt: r.created_at,
      decision: {
        id: r.decision_id,
        action: r.action,
        rule: r.rule,
        reason: r.reason,
        createdAt: r.decision_created,
        // Só um booleano: a tela pede que outra pessoa revise quando possível, sem expor quem decidiu.
        byViewer: r.moderator_user_id === session.user_id,
      },
      target: {
        type: r.comment_id ? 'COMMENT' : 'POST',
        postId: (r.comment_id ? r.c_post : r.post_id) ?? null,
        commentId: r.comment_id,
        title: r.comment_id ? null : r.title,
        body: (r.comment_id ? r.c_body : r.p_body) ?? '',
        status: (r.comment_id ? r.c_status : r.p_status) ?? 'DELETED',
      },
    })),
  });
}

const OUTCOMES: Record<string, 'UPHELD' | 'RESTORED'> = { UPHOLD: 'UPHELD', RESTORE: 'RESTORED' };

/** POST /api/feedback/moderation/appeals/:appealId/decision {outcome: UPHOLD|RESTORE, reason 3–500} */
export async function decideAppeal(ctx: Ctx) {
  const session = await requireModerator(ctx);
  const appealId = opaqueId(ctx.params[0], 'APPEAL_NOT_FOUND');
  const input = await body(ctx.r);
  const outcome = typeof input.outcome === 'string' && Object.hasOwn(OUTCOMES, input.outcome) ? OUTCOMES[input.outcome] : deny('INVALID_OUTCOME', 400);
  const reason = boundedText(input.reason, 3, 500, 'INVALID_REASON');
  const row = await ctx.e.DB.prepare(
    'SELECT a.id,a.status,m.action,m.post_id,m.comment_id FROM feedback_appeals a JOIN moderation_actions m ON m.id=a.moderation_action_id WHERE a.id=?',
  )
    .bind(appealId)
    .first<{ id: string; status: string; action: string; post_id: string | null; comment_id: string | null }>();
  if (!row) return deny('APPEAL_NOT_FOUND', 404);
  const t = now();
  // Reivindica o pedido: só uma decisão passa de OPEN para o resultado.
  const claimed = await ctx.e.DB.prepare("UPDATE feedback_appeals SET status=?,response=?,decided_by_user_id=?,decided_at=?,updated_at=? WHERE id=? AND status='OPEN'")
    .bind(outcome, reason, session.user_id, t, t, appealId)
    .run();
  if (claimed.meta.changes !== 1) {
    const current = await ctx.e.DB.prepare('SELECT status FROM feedback_appeals WHERE id=?').bind(appealId).first<{ status: string }>();
    if (current?.status === outcome) return json({ appeal: { id: appealId, status: outcome } });
    return deny('APPEAL_ALREADY_DECIDED', 409);
  }
  const target = row.comment_id ? { commentId: row.comment_id } : { postId: row.post_id ?? '' };
  if (outcome === 'RESTORED') {
    const restore = row.comment_id
      ? "UPDATE feedback_comments SET status='PUBLISHED',deleted_at=NULL,updated_at=? WHERE id=? AND (status='HIDDEN' OR (status='DELETED' AND body<>''))"
      : "UPDATE feedback_posts SET status='PUBLISHED',deleted_at=NULL,updated_at=? WHERE id=? AND (status='HIDDEN' OR (status='DELETED' AND (title<>'' OR body<>'')))";
    const changed = await ctx.e.DB.prepare(restore)
      .bind(t, row.comment_id ?? row.post_id)
      .run();
    if (changed.meta.changes === 1) await moderationTrail(ctx.e, session.user_id, 'RESTORE', reason, target);
  } else if (row.action === 'DELETE') {
    // Exclusão mantida: o texto guardado para a revisão é apagado agora, sem esperar o cron.
    const wipe = row.comment_id
      ? "UPDATE feedback_comments SET body='' WHERE id=? AND status='DELETED'"
      : "UPDATE feedback_posts SET title='',body='' WHERE id=? AND status='DELETED'";
    await ctx.e.DB.prepare(wipe)
      .bind(row.comment_id ?? row.post_id)
      .run();
  }
  await record(auditEvent(ctx.e, `FEEDBACK_APPEAL_${outcome}`, { type: 'feedback_appeal', id: appealId }, 'SUCCESS', session.user_id));
  return json({ appeal: { id: appealId, status: outcome } });
}
