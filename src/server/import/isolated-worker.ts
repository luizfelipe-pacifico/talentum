/* Supervisão das threads que leem arquivos enviados.

   O servidor local guarda a chave do cofre destravado. Um extrato malicioso ou
   malformado que travasse o laço de eventos, esgotasse a memória ou explorasse
   um defeito de parser não pode fazer isso no mesmo processo. Por isso toda
   leitura de arquivo enviado (PDF em `pdf/extract.ts`, CSV e OFX em
   `inspect-file.ts`) roda numa thread própria, e este módulo a supervisiona:

   - a thread recebe só os bytes do arquivo, com o `ArrayBuffer` transferido, e
     parâmetros numéricos ou já validados; `env: {}` deixa o `process.env` dela
     vazio, sem segredos, e nada do cofre, do banco ou da sessão é passado;
   - `resourceLimits` limita heap e pilha; estourar encerra só a thread
     (`out-of-memory`), nunca o servidor;
   - um prazo duro medido aqui encerra a thread com `terminate()`, mesmo no
     meio de um passo síncrono do parser (`timeout`);
   - a saída da thread é tratada como não confiável: quem chama passa o
     validador, e forma inesperada vira `failed`;
   - stdout e stderr da thread são descartados: avisos de parser podem citar
     trechos do documento e não entram no log;
   - cada tipo de leitura tem o próprio número máximo de threads simultâneas.

   A decisão e as alternativas (processo filho, `utilityProcess`) estão no
   ADR 0006. */

import type { Worker, WorkerOptions } from 'node:worker_threads';

/* Flags do Node que a thread herda. Só as que permitem carregar o próprio
   código TypeScript nos testes (`node --experimental-strip-types`); no build
   do Next a thread é JavaScript compilado e nenhuma delas está presente.
   `--inspect` e afins nunca passam. */
const INHERITED_FLAGS = new Set(['--experimental-strip-types', '--experimental-transform-types', '--no-warnings']);

export type WorkerLimits = { maxOldGenerationSizeMb: number; maxYoungGenerationSizeMb: number; stackSizeMb: number };

/**
 * Opções de criação de uma thread de leitura: só `workerData`, ambiente vazio,
 * sem argumentos nem entrada padrão, flags filtradas e tetos de memória.
 */
export function isolatedWorkerOptions(
  workerData: Record<string, unknown>,
  transferList: ArrayBuffer[],
  limits: WorkerLimits,
): WorkerOptions {
  return {
    workerData,
    transferList,
    env: {},
    argv: [],
    execArgv: process.execArgv.filter((flag) => INHERITED_FLAGS.has(flag)),
    stdin: false,
    stdout: true,
    stderr: true,
    trackUnmanagedFds: true,
    resourceLimits: { ...limits },
  };
}

/** Fila de vagas: no máximo `max` threads de um tipo ao mesmo tempo. */
export class WorkerSlots {
  private running = 0;
  private readonly waiting: Array<() => void> = [];
  private readonly max: number;

  constructor(max: number) {
    this.max = max;
  }

  acquire(): Promise<void> {
    if (this.running < this.max) {
      this.running += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.running -= 1;
  }
}

export type WorkerFactory = (options: WorkerOptions) => Worker;

export type WorkerFailure = 'timeout' | 'out-of-memory' | 'failed';

export type IsolatedRun<T> = {
  create: WorkerFactory;
  /** Monta as opções só quando a vaga sai, para não reter cópias na fila. */
  options: () => WorkerOptions;
  slots: WorkerSlots;
  hardTimeoutMs: number;
  /** Valida a única mensagem da thread. Lança o erro de domínio quando recusa. */
  parseReply: (message: unknown) => T;
  /** Erro de domínio para cada falha da thread. */
  failure: (kind: WorkerFailure) => Error;
};

/** Roda uma leitura numa thread criada por `create`, com prazo duro. */
export async function runIsolatedWorker<T>(run: IsolatedRun<T>): Promise<T> {
  await run.slots.acquire();
  return new Promise<T>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = run.create(run.options());
    } catch {
      run.slots.release();
      reject(run.failure('failed'));
      return;
    }
    worker.stdout?.resume();
    worker.stderr?.resume();

    let settled = false;
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.removeAllListeners();
      // Um erro tardio da thread já encerrada não pode derrubar o servidor.
      worker.on('error', () => undefined);
      // A vaga só é devolvida quando a thread acabou de fato e a memória dela foi liberada.
      worker
        .terminate()
        .catch(() => undefined)
        .finally(() => run.slots.release());
      settle();
    };

    const timer = setTimeout(() => finish(() => reject(run.failure('timeout'))), Math.max(0, run.hardTimeoutMs));

    worker.once('message', (message: unknown) =>
      finish(() => {
        try {
          resolve(run.parseReply(message));
        } catch (error) {
          reject(error);
        }
      }),
    );
    worker.once('messageerror', () => finish(() => reject(run.failure('failed'))));
    worker.once('error', (error: unknown) => {
      const outOfMemory = (error as { code?: unknown })?.code === 'ERR_WORKER_OUT_OF_MEMORY';
      finish(() => reject(run.failure(outOfMemory ? 'out-of-memory' : 'failed')));
    });
    worker.once('exit', () => finish(() => reject(run.failure('failed'))));
  });
}
