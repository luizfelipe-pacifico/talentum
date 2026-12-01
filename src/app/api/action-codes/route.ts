import { NextResponse } from 'next/server';
import { z } from 'zod';
import { timingSafeEqual } from 'node:crypto';
import { isPublicPath, issueActionCode } from '@/server/action-codes';
import { fail } from '@/server/http';
import { bucketsFor, take } from '@/server/rate-limit';
import { sameOriginAsHost } from '@/server/local-host';
import { readSessionToken } from '@/server/vault/session';

const requestSchema = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string().startsWith('/api/').max(200),
});

export async function POST(request: Request) {
  // Só a própria janela emite código: corpo JSON (força preflight em outra
  // origem) e, quando o navegador informa a origem, ela precisa ser a do app.
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
    return fail('UNSUPPORTED_MEDIA_TYPE', 'A solicitação não pôde ser concluída.', 415);
  }
  const origin = request.headers.get('Origin');
  if (origin && !sameOriginAsHost(request.headers)) {
    return fail('ORIGIN_NOT_ALLOWED', 'A solicitação não foi autorizada.', 403);
  }
  const expected = process.env.TALENTUM_LOCAL_BOOTSTRAP_SECRET;
  const supplied = request.headers.get('X-Talentum-Bootstrap');
  if (expected) {
    const a = Buffer.from(expected);
    const b = Buffer.from(supplied ?? '');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return fail('BOOTSTRAP_DENIED', 'A solicitação não foi autorizada.', 403);
    }
  }
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || parsed.data.path === '/api/action-codes') {
    return fail('INVALID_ACTION_TARGET', 'A ação solicitada é inválida.', 400);
  }

  // Limite de ritmo: toda chamada passa por aqui, então o limite vale para todas (src/server/rate-limit.ts).
  const verdict = take(bucketsFor(parsed.data.method, parsed.data.path, isPublicPath(parsed.data.path)));
  if (!verdict.ok) {
    return fail(
      'RATE_LIMITED',
      `Muitas ações seguidas. Aguarde ${verdict.retryAfterSeconds} ${verdict.retryAfterSeconds === 1 ? 'segundo' : 'segundos'} e tente de novo.`,
      429,
      { retryAfterSeconds: verdict.retryAfterSeconds },
      { 'Retry-After': String(verdict.retryAfterSeconds) },
    );
  }

  // Fora das rotas que abrem o cofre, só quem tem sessão local recebe código (src/server/action-codes.ts).
  const issued = issueActionCode(parsed.data.method, parsed.data.path, readSessionToken(request));
  if (!issued) {
    return fail('VAULT_LOCKED', 'O Talentum está bloqueado. Desbloqueie para continuar.', 401);
  }
  return NextResponse.json(issued, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
