/* Thread isolada que lê o extrato em CSV ou OFX.

   Recebe só os bytes do arquivo (o `ArrayBuffer` é transferido, não copiado),
   o dialeto e o mapeamento já validados pela rota e o prazo cooperativo. Não
   recebe chave do cofre, conexão com o banco, sessão nem variáveis de
   ambiente: `inspect-file.ts` cria esta thread com `env: {}` e `workerData`
   contendo apenas `{ bytes, options }`. Devolve uma única mensagem, que o
   servidor valida antes de usar, e termina. */

import { parentPort, workerData } from 'node:worker_threads';
import type { CsvDialect, CsvMapping } from './csv.ts';
import { inspectStatement, StatementInspectError } from './inspect.ts';

type Input = {
  bytes: ArrayBuffer;
  options: { dialect?: Partial<CsvDialect>; mapping?: CsvMapping; deadline?: number };
};

function main(): void {
  const port = parentPort;
  if (!port) return;
  const input = workerData as Input;
  try {
    const inspection = inspectStatement(new Uint8Array(input.bytes), input.options);
    // Datas e bigint atravessam a fronteira pelo clone estruturado, sem conversão.
    port.postMessage({ ok: true, inspection });
  } catch (error) {
    // Só o código estável atravessa a fronteira: nada de mensagem, pilha ou trecho do arquivo.
    port.postMessage({ ok: false, code: error instanceof StatementInspectError ? error.code : 'UNSUPPORTED_FORMAT' });
  }
}

main();
