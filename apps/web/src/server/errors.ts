/* Erros do BFF no formato único (docs/ARCHITECTURE.md, §5.1).

   `{ error: { code, message, requestId } }`, sem cache, com o mesmo
   `requestId` em `X-Request-Id`. O identificador é aleatório e novo a cada
   resposta: não deriva de pessoa, cookie, IP ou conteúdo, não é gravado e não
   rastreia ninguém. Serve só para quem relata um problema apontar a resposta.

   Sem dependência do Next, para que os testes e `worker-fetch.ts` usem o mesmo
   formato. */

export const REQUEST_ID_HEADER = 'X-Request-Id';

/** Mensagens seguras por código. Nenhuma cita caminho, token ou dado da pessoa. */
const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'A solicitação não foi autorizada.',
  INVALID_ARTIFACT: 'O arquivo escolhido para download não é válido. Volte à página de downloads e escolha de novo.',
  DOWNLOAD_UNAVAILABLE: 'O download não pôde ser liberado agora. Tente de novo em alguns minutos.',
  WORKER_UNAVAILABLE: 'O serviço da conta não respondeu. Tente de novo em alguns minutos.',
  WORKER_NOT_CONFIGURED: 'O serviço da conta não está configurado neste ambiente.',
};

const GENERIC = 'A solicitação não pôde ser concluída.';

/** `req_` seguido de 32 dígitos hexadecimais aleatórios (128 bits). */
export function newRequestId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return `req_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Erro do BFF: código estável em maiúsculas, mensagem segura e identificador de correlação. */
export function bffError(code: string, status: number): Response {
  const requestId = newRequestId();
  return Response.json(
    { error: { code, message: MESSAGES[code] ?? GENERIC, requestId } },
    { status, headers: { 'Cache-Control': 'no-store', [REQUEST_ID_HEADER]: requestId } },
  );
}
