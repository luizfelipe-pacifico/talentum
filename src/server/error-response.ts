/* Resposta de erro no formato único da API local (docs/ARCHITECTURE.md, §5.1).

   `{ error: { code, message, requestId } }`, com o mesmo `requestId` no
   cabeçalho `X-Request-Id`. O identificador é aleatório e novo a cada
   resposta: não deriva de pessoa, sessão, dispositivo ou conteúdo, não é
   gravado em lugar nenhum e não serve para rastrear ninguém. Serve só para quem
   relata um problema apontar qual resposta viu.

   Sem dependência de banco, de Node nem do Next: o middleware (runtime de
   borda) e os testes usam este mesmo módulo. */

export const REQUEST_ID_HEADER = 'X-Request-Id';

/** `req_` seguido de 32 dígitos hexadecimais aleatórios (128 bits). */
export function newRequestId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return `req_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Corpo e cabeçalhos de um erro, com identificador novo. */
export function errorParts(code: string, message: string, extra: Record<string, unknown> = {}) {
  const requestId = newRequestId();
  return {
    body: { error: { code, message, ...extra, requestId } },
    headers: { 'Cache-Control': 'no-store', [REQUEST_ID_HEADER]: requestId } as Record<string, string>,
  };
}

/** Erro JSON pronto, sem cache. */
export function errorJson(code: string, message: string, status: number, extra: Record<string, unknown> = {}): Response {
  const { body, headers } = errorParts(code, message, extra);
  return Response.json(body, { status, headers });
}
