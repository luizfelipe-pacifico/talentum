import { NextResponse, type NextRequest } from 'next/server';
import { bodyVerdict } from '@/server/body-limits';
import { errorParts } from '@/server/error-response';
import { localContentSecurityPolicy } from '@/server/csp';
import { isLoopbackHost } from '@/server/local-host';

/* Borda de todas as requisições do app local.

   - API: recusa chamadas feitas por um Host que não é o loopback (DNS
     rebinding, ver src/server/local-host.ts) e corpo acima do teto pelo
     `Content-Length` declarado (src/server/body-limits.ts).
   - Páginas: envia a Content-Security-Policy com um nonce por requisição
     (src/server/csp.ts). O Next lê o nonce do cabeçalho da requisição e o
     aplica aos próprios scripts; o layout o aplica ao script de tema. */
export function middleware(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith('/api/')) {
    if (!isLoopbackHost(request.headers.get('host'))) {
      const refused = errorParts('HOST_NOT_ALLOWED', 'A solicitação não pôde ser concluída.');
      return NextResponse.json(refused.body, { status: 403, headers: refused.headers });
    }
    // O tamanho declarado decide antes de o Next terminar de receber o corpo.
    const verdict = bodyVerdict(request.method, request.nextUrl.pathname, request.headers.get('content-length'));
    if (!verdict.ok) {
      const refused = errorParts(verdict.code, verdict.status === 413 ? 'O envio excede o tamanho máximo aceito.' : 'O envio não informou o tamanho do conteúdo.');
      return NextResponse.json(refused.body, { status: verdict.status, headers: { ...refused.headers, Connection: 'close' } });
    }
    // Nenhuma resposta da API local vai para cache, nem a de erro: uma rota que
    // esqueça o cabeçalho continua coberta (docs/SECURITY.md, item 7).
    // tests/regression/local-api-error-without-no-store.test.mjs
    const response = NextResponse.next();
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }

  const nonce = btoa(crypto.randomUUID());
  const policy = localContentSecurityPolicy(nonce, process.env.NODE_ENV === 'development');
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', policy);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

export const config = {
  matcher: [
    '/api/:path*',
    {
      // Arquivos estáticos não precisam de nonce; prefetch do roteador também não.
      source: '/((?!api|_next/static|_next/image|favicon.ico|marca|estados|lut|telas).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
