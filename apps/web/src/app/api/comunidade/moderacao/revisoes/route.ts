import { backTo, forwardForm } from '../../../../../server/community-bff';
import { appealOutcome, isIdempotencyKey, isOpaqueId, LIMITS } from '../../../../../server/community-forms';
import { bffError, formText, readForm } from '../../../../../server/http';
import { sameOrigin } from '../../../../../server/site-url';

/* Resultado de um pedido de revisão: manter a decisão ou restaurar o conteúdo.
   A permissão é do Worker (papel de moderação); a resposta escrita aqui é o
   que a pessoa lê em Decisões sobre o seu conteúdo. */
export async function POST(request: Request) {
  if (!sameOrigin(request.headers)) return bffError('FORBIDDEN', 403);
  const form = await readForm(request);
  const appealId = formText(form, 'pedido');
  const outcome = appealOutcome(formText(form, 'resultado'));
  const key = formText(form, 'chave');
  const page = '/comunidade/moderacao?aba=revisoes';
  if (!isOpaqueId(appealId)) return backTo(request, page, 'nao-encontrado');
  if (!outcome || !isIdempotencyKey(key)) return backTo(request, page, 'erro');
  const reason = formText(form, 'motivo')?.trim() ?? '';
  if (reason.length < LIMITS.reason.min || reason.length > LIMITS.reason.max) return backTo(request, page, 'motivo');
  const result = await forwardForm(`/api/feedback/moderation/appeals/${appealId}/decision`, 'POST', { outcome, reason }, key);
  return backTo(request, page, result.ok ? 'revisao-decidida' : result.notice);
}
