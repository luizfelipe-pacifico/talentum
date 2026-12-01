import { type Ctx, isModerator, requireSession } from './context.ts';
import type { Env } from './env.ts';
import { now } from './lib/crypto.ts';
import { auditEvent, record } from './lib/events.ts';
import { deny } from './lib/http.ts';
import { BUCKETS, limit } from './lib/limits.ts';

/* Peças comuns da moderação da comunidade: a lista fechada de regras citadas
   nas decisões (publicada em /comunidade/regras), a trilha de cada decisão e
   o vínculo entre decisões e pedidos de revisão (docs/SECURITY.md, Feedback
   community). */

/** Regras publicadas. Mudou a lista: mude a migration, /comunidade/regras e o DATABASE.md juntos. */
export const MODERATION_RULES = ['FINANCIAL_DATA', 'PERSONAL_DATA', 'ABUSE', 'SPAM', 'ILLEGAL', 'OFF_TOPIC'] as const;
export type ModerationRule = (typeof MODERATION_RULES)[number];

/** Prazo para pedir revisão, contado da decisão. O texto excluído pela moderação é guardado pelo mesmo prazo. */
export const APPEAL_WINDOW_DAYS = 30;

/** Regra opcional do corpo: ausente vira `null`; qualquer valor fora da lista é 400. */
export function parseRule(value: unknown): ModerationRule | null {
  if (value === undefined || value === null || value === '') return null;
  return typeof value === 'string' && (MODERATION_RULES as readonly string[]).includes(value) ? (value as ModerationRule) : deny('INVALID_RULE', 400);
}

export type Target = { postId?: string; commentId?: string; reportId?: string };

/** Registra a decisão e o evento de auditoria (só tipo, alvo e quem decidiu; nunca o texto). */
export async function moderationTrail(e: Env, moderatorId: string, action: string, reason: string, target: Target, rule: ModerationRule | null = null) {
  await e.DB.prepare('INSERT INTO moderation_actions(id,moderator_user_id,report_id,post_id,comment_id,action,reason,rule,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .bind(crypto.randomUUID(), moderatorId, target.reportId ?? null, target.postId ?? null, target.commentId ?? null, action, reason, rule, now())
    .run();
  await record(
    auditEvent(e, `MODERATION_${action}`, { type: target.commentId ? 'feedback_comment' : 'feedback_post', id: target.commentId ?? target.postId ?? null }, 'SUCCESS', moderatorId),
  );
}

export async function requireModerator(ctx: Ctx) {
  const session = await requireSession(ctx);
  if (!(await isModerator(ctx.e, session.user_id))) return deny('FORBIDDEN', 403);
  await limit(ctx.e, BUCKETS.moderation, session.user_id);
  return session;
}

/* Decisões sobre um alvo: comentário pelo `comment_id`; publicação pelo
   `post_id` sem comentário (a exclusão de comentário grava os dois). */
const ACTIONS_ON_POST = 'SELECT id FROM moderation_actions WHERE post_id=? AND comment_id IS NULL';
const ACTIONS_ON_COMMENT = 'SELECT id FROM moderation_actions WHERE comment_id=?';

function actionsOn(target: { postId?: string | null; commentId?: string | null }): [string, string] {
  return target.commentId ? [ACTIONS_ON_COMMENT, target.commentId] : [ACTIONS_ON_POST, target.postId ?? ''];
}

/** Restauração pela moderação responde os pedidos abertos sobre o mesmo alvo. */
export async function resolveAppealsOnRestore(e: Env, moderatorId: string, reason: string, target: { postId?: string | null; commentId?: string | null }) {
  const [subquery, id] = actionsOn(target);
  const t = now();
  await e.DB.prepare(
    `UPDATE feedback_appeals SET status='RESTORED',response=?,decided_by_user_id=?,decided_at=?,updated_at=? WHERE status='OPEN' AND moderation_action_id IN (${subquery})`,
  )
    .bind(reason, moderatorId, t, t, id)
    .run();
}

/** Quem exclui o próprio conteúdo encerra os pedidos abertos sobre ele, e o texto do pedido sai junto. */
export async function withdrawAppeals(e: Env, target: { postId?: string | null; commentId?: string | null }) {
  const [subquery, id] = actionsOn(target);
  const t = now();
  await e.DB.prepare(
    `UPDATE feedback_appeals SET status='WITHDRAWN',statement='',decided_at=?,updated_at=? WHERE status='OPEN' AND moderation_action_id IN (${subquery})`,
  )
    .bind(t, t, id)
    .run();
}
