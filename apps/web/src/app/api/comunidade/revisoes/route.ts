import { backTo, forwardForm } from '../../../../server/community-bff';
import { isIdempotencyKey, isOpaqueId, LIMITS } from '../../../../server/community-forms';
import { bffError, formText, readForm } from '../../../../server/http';
import { sameOrigin } from '../../../../server/site-url';
import { TURNSTILE_FIELD } from '../../../../server/turnstile';

/* Pedido de revisão de uma decisão da moderação. Quem decide se a pessoa é a
   autora, se o prazo vale e se já existe pedido é o Worker; esta rota só
   valida a forma e volta à lista de decisões. */
export async function POST(request: Request) {
  if (!sameOrigin(request.headers)) return bffError('FORBIDDEN', 403);
  const form = await readForm(request);
  const decisionId = formText(form, 'decisao');
  const key = formText(form, 'chave');
  const page = '/comunidade/revisoes';
  if (!isOpaqueId(decisionId)) return backTo(request, page, 'nao-encontrado');
  const anchor = `#decisao-${decisionId}`;
  if (!isIdempotencyKey(key)) return backTo(request, page, 'repetido', anchor);
  const statement = formText(form, 'texto')?.trim() ?? '';
  if (statement.length < LIMITS.appeal.min || statement.length > LIMITS.appeal.max) return backTo(request, page, 'revisao-texto', anchor);
  const result = await forwardForm(
    `/api/feedback/decisions/${decisionId}/appeal`,
    'POST',
    { statement, turnstileToken: formText(form, TURNSTILE_FIELD) ?? '' },
    key,
  );
  return backTo(request, page, result.ok ? 'revisao-pedida' : result.notice, anchor);
}
