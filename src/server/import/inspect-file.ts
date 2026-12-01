/* Ponto de entrada da inspeção para qualquer formato aceito.

   O formato é decidido pelo conteúdo: a assinatura `%PDF-` leva ao leitor de
   PDF; qualquer outra coisa segue para a inspeção de texto (CSV e OFX), que
   recusa binário. As duas leituras rodam fora do processo da requisição, numa
   thread isolada supervisionada por `isolated-worker.ts`: a do PDF em
   `pdf/extract.ts`, a de texto aqui, com `inspect-worker.ts`.

   As rotas chamam só `inspectStatementFile`. `inspectStatement` continua pura e
   síncrona para os testes de unidade, mas nunca roda no processo do servidor. */

import { Worker, type WorkerOptions } from 'node:worker_threads';
import { z } from 'zod';
import type { ColumnRole } from './csv.ts';
import {
  STATEMENT_INSPECT_ERROR_CODES,
  StatementInspectError,
  type InspectOptions,
  type StatementInspection,
} from './inspect.ts';
import { isolatedWorkerOptions, runIsolatedWorker, WorkerSlots, type WorkerFactory } from './isolated-worker.ts';
import {
  MAX_COLUMNS,
  MAX_DESCRIPTION_CHARS,
  MAX_FILE_BYTES,
  MAX_ROWS,
  MAX_TEXT_WORKERS,
  PARSE_TIMEOUT_MS,
  TEXT_WORKER_GRACE_MS,
  TEXT_WORKER_MAX_OLD_GENERATION_MB,
  TEXT_WORKER_MAX_YOUNG_GENERATION_MB,
  TEXT_WORKER_STACK_MB,
  TEXT_WORKER_TIMEOUT_MS,
} from './limits.ts';
import { looksLikePdf } from './pdf/extract.ts';
import { inspectPdfStatement } from './pdf/inspect.ts';

/* ── Opções da thread ───────────────────────────────────────────── */

/** O que a thread recebe além dos bytes. O relógio injetável dos testes fica de fora. */
function workerInspectOptions(options: InspectOptions): Record<string, unknown> {
  const sent: Record<string, unknown> = {};
  if (options.dialect !== undefined) sent.dialect = options.dialect;
  if (options.mapping !== undefined) sent.mapping = options.mapping;
  if (options.deadline !== undefined) sent.deadline = options.deadline;
  return sent;
}

/**
 * Opções de criação da thread. Exportado para o teste conferir o que a thread
 * recebe: bytes, dialeto, mapeamento e prazo; ambiente vazio; limites de memória.
 */
export function inspectWorkerOptions(bytes: ArrayBuffer, options: InspectOptions = {}): WorkerOptions {
  return isolatedWorkerOptions({ bytes, options: workerInspectOptions(options) }, [bytes], {
    maxOldGenerationSizeMb: TEXT_WORKER_MAX_OLD_GENERATION_MB,
    maxYoungGenerationSizeMb: TEXT_WORKER_MAX_YOUNG_GENERATION_MB,
    stackSizeMb: TEXT_WORKER_STACK_MB,
  });
}

/* ── Validação da saída ─────────────────────────────────────────── */

const ROLES = [
  'date',
  'description',
  'amount',
  'debitAmount',
  'creditAmount',
  'direction',
  'externalId',
  'balance',
  'document',
  'ignore',
] as const satisfies readonly ColumnRole[];

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
// Datas inválidas (`new Date(NaN)`) são recusadas pelo próprio `z.date()`.
const date = z.date();
const fileText = z.string().max(MAX_FILE_BYTES);
const lineNumber = z.number().int().min(0).max(MAX_FILE_BYTES);

const entry = z.strictObject({
  lineNumber: lineNumber.min(1),
  occurredOn: date,
  description: z.string().max(MAX_DESCRIPTION_CHARS),
  amountCents: z.bigint(),
  externalId: z.string().min(1).max(200).nullable(),
  balanceAfterCents: z.bigint().nullable(),
});

const inspection = z.strictObject({
  format: z.enum(['csv', 'ofx']),
  encoding: z.enum(['utf-8', 'windows-1252']),
  repairedEncoding: z.boolean(),
  fingerprint: sha256,
  dialect: z
    .strictObject({
      separator: z.enum([';', ',', '\t', '|']),
      hasHeader: z.boolean(),
      decimalSeparator: z.enum(['auto', ',', '.']),
    })
    .nullable(),
  headers: z.array(fileText).max(MAX_COLUMNS).nullable(),
  mapping: z.strictObject({ roles: z.array(z.enum(ROLES)).min(1).max(MAX_COLUMNS) }).nullable(),
  headerSignature: sha256.nullable(),
  entries: z.array(entry).min(1).max(MAX_ROWS),
  issues: z
    .array(
      z.strictObject({
        lineNumber,
        severity: z.enum(['error', 'warning']),
        code: z.string().regex(/^[A-Z][A-Z_]{0,63}$/),
        message: z.string().max(300),
      }),
    )
    .max(MAX_ROWS),
  periodStart: date.nullable(),
  periodEnd: date.nullable(),
  closingBalance: z.strictObject({ cents: z.bigint(), capturedAt: date }).nullable(),
  declaredAccount: z
    .strictObject({ bankId: fileText.nullable(), accountId: fileText.nullable(), accountType: fileText.nullable() })
    .nullable(),
  currency: fileText.nullable(),
  duplicateExternalIds: z.number().int().min(0).max(MAX_ROWS),
});

const replySchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), inspection }),
  z.strictObject({ ok: z.literal(false), code: z.enum(STATEMENT_INSPECT_ERROR_CODES) }),
]);

/**
 * Valida a mensagem da thread. Forma, tipos, tetos e coerência entre formato e
 * campos são conferidos; qualquer desvio vira `PARSE_FAILED`. Uma resposta de
 * erro só pode trazer um código conhecido.
 */
export function parseInspectWorkerReply(message: unknown): StatementInspection {
  const parsed = replySchema.safeParse(message);
  if (!parsed.success) throw new StatementInspectError('PARSE_FAILED');
  if (!parsed.data.ok) throw new StatementInspectError(parsed.data.code);

  const result = parsed.data.inspection;
  // CSV tem dialeto e mapeamento e não declara conta; OFX é o contrário.
  const coherent =
    result.format === 'csv'
      ? result.dialect !== null && result.mapping !== null && result.declaredAccount === null
      : result.dialect === null &&
        result.mapping === null &&
        result.headers === null &&
        result.headerSignature === null &&
        result.declaredAccount !== null;
  if (!coherent || result.duplicateExternalIds >= result.entries.length) {
    throw new StatementInspectError('PARSE_FAILED');
  }
  return result;
}

/* ── Supervisão ─────────────────────────────────────────────────── */

const textSlots = new WorkerSlots(MAX_TEXT_WORKERS);

const TEXT_FAILURES = { timeout: 'PARSE_TIMEOUT', 'out-of-memory': 'PARSE_TOO_COMPLEX', failed: 'PARSE_FAILED' } as const;

/**
 * Prazo duro da thread: o que resta do prazo cooperativo da requisição mais a
 * folga de partida, nunca acima de `TEXT_WORKER_TIMEOUT_MS`.
 */
function hardTimeoutFor(options: InspectOptions): number {
  if (options.deadline === undefined) return TEXT_WORKER_TIMEOUT_MS;
  return Math.min(TEXT_WORKER_TIMEOUT_MS, Math.max(0, options.deadline - Date.now()) + TEXT_WORKER_GRACE_MS);
}

/**
 * Roda a inspeção de texto numa thread criada por `create`, com prazo duro.
 *
 * Exportado para os testes trocarem a thread por uma que trava, estoura a
 * memória ou responde fora do formato. Quem inspeciona usa `inspectStatementFile`.
 */
export function runInspectWorker(
  create: WorkerFactory,
  bytes: Uint8Array,
  options: InspectOptions = {},
  hardTimeoutMs: number = hardTimeoutFor(options),
): Promise<StatementInspection> {
  // Recusado antes de copiar os bytes ou criar a thread.
  if (bytes.byteLength > MAX_FILE_BYTES) return Promise.reject(new StatementInspectError('FILE_TOO_LARGE'));
  return runIsolatedWorker({
    create,
    // Cópia própria: o buffer transferido fica inutilizável aqui, e quem chamou continua com os seus bytes.
    options: () => inspectWorkerOptions(bytes.slice().buffer, options),
    slots: textSlots,
    hardTimeoutMs,
    parseReply: parseInspectWorkerReply,
    failure: (kind) => new StatementInspectError(TEXT_FAILURES[kind]),
  });
}

/**
 * Inspeciona um extrato em CSV ou OFX numa thread isolada.
 *
 * Sem prazo informado, vale `PARSE_TIMEOUT_MS` a partir de agora: no servidor
 * nenhuma leitura de texto fica sem prazo. O `new Worker(new URL(...))` fica
 * literal de propósito: é a forma que o webpack do Next reconhece para
 * empacotar a thread como arquivo próprio em `next dev`, `next build` e no
 * pacote standalone do Electron.
 */
export function inspectTextStatement(bytes: Uint8Array, options: InspectOptions = {}): Promise<StatementInspection> {
  const bounded = { ...options, deadline: options.deadline ?? Date.now() + PARSE_TIMEOUT_MS };
  return runInspectWorker(
    (workerOptions) => new Worker(new URL('./inspect-worker.ts', import.meta.url), workerOptions),
    bytes,
    bounded,
  );
}

export async function inspectStatementFile(
  bytes: Uint8Array,
  options: InspectOptions = {},
): Promise<StatementInspection> {
  if (looksLikePdf(bytes)) return inspectPdfStatement(bytes);
  return inspectTextStatement(bytes, options);
}
