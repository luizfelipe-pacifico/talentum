/* Extração de texto de PDF num worker isolado.

   O pdf.js roda numa thread própria (`extract-worker.ts`, que usa
   `read-pdf.ts`), sem ambiente, com teto de memória e prazo duro; a
   supervisão é a mesma das leituras de CSV e OFX e está em
   `../isolated-worker.ts`. Este módulo define o que a thread do PDF recebe,
   como a resposta dela é validada e quais códigos as falhas viram:
   `PDF_TIMEOUT`, `PDF_TOO_COMPLEX` e `PDF_READER_FAILED`. */

import { Worker, type WorkerOptions } from 'node:worker_threads';
import { z } from 'zod';
import {
  MAX_PDF_CHARS,
  MAX_PDF_PAGES,
  MAX_PDF_WORKERS,
  MAX_ROWS,
  PDF_PARSE_TIMEOUT_MS,
  PDF_WORKER_MAX_OLD_GENERATION_MB,
  PDF_WORKER_MAX_YOUNG_GENERATION_MB,
  PDF_WORKER_STACK_MB,
  PDF_WORKER_TIMEOUT_MS,
} from '../limits.ts';
import { isolatedWorkerOptions, runIsolatedWorker, WorkerSlots, type WorkerFactory } from '../isolated-worker.ts';
import { type ExtractLimits, looksLikePdf, PDF_EXTRACT_ERROR_CODES, PdfExtractError, type PdfText } from './document.ts';

export {
  type ExtractLimits,
  looksLikePdf,
  type PdfCell,
  PdfExtractError,
  type PdfExtractErrorCode,
  type PdfLine,
  type PdfText,
} from './document.ts';

type ResolvedLimits = Required<ExtractLimits>;

function resolveLimits(limits: ExtractLimits): ResolvedLimits {
  return {
    maxPages: limits.maxPages ?? MAX_PDF_PAGES,
    maxChars: limits.maxChars ?? MAX_PDF_CHARS,
    timeoutMs: limits.timeoutMs ?? PDF_PARSE_TIMEOUT_MS,
  };
}

/**
 * Opções de criação da thread. Exportado para o teste conferir o que a thread
 * recebe: bytes e tetos, ambiente vazio, limites de memória.
 */
export function pdfWorkerOptions(bytes: ArrayBuffer, limits: ExtractLimits = {}): WorkerOptions {
  return isolatedWorkerOptions({ bytes, limits: resolveLimits(limits) }, [bytes], {
    maxOldGenerationSizeMb: PDF_WORKER_MAX_OLD_GENERATION_MB,
    maxYoungGenerationSizeMb: PDF_WORKER_MAX_YOUNG_GENERATION_MB,
    stackSizeMb: PDF_WORKER_STACK_MB,
  });
}

/* ── Validação da saída ─────────────────────────────────────────── */

function replySchema(limits: ResolvedLimits) {
  // `z.number()` já recusa NaN e infinito; objetos estritos recusam campo a mais.
  const cell = z.strictObject({ x: z.number(), text: z.string().max(limits.maxChars) });
  const line = z.strictObject({
    lineNumber: z.number().int().min(1).max(MAX_ROWS),
    page: z.number().int().min(1).max(limits.maxPages),
    cells: z.array(cell).max(limits.maxChars),
    text: z.string().max(limits.maxChars),
  });
  const text = z.strictObject({
    pageCount: z.number().int().min(1).max(limits.maxPages),
    lines: z.array(line).min(1).max(MAX_ROWS),
    charCount: z.number().int().min(0).max(limits.maxChars),
    activeContent: z.boolean(),
  });
  return z.discriminatedUnion('ok', [
    z.strictObject({ ok: z.literal(true), text }),
    z.strictObject({ ok: z.literal(false), code: z.enum(PDF_EXTRACT_ERROR_CODES) }),
  ]);
}

/**
 * Valida a mensagem da thread. Forma, tipos, tetos e coerência (numeração das
 * linhas, páginas dentro do documento, contagem de caracteres) são conferidos;
 * qualquer desvio vira `PDF_READER_FAILED`. Uma resposta de erro só pode
 * trazer um código conhecido.
 */
export function parsePdfWorkerReply(message: unknown, limits: ExtractLimits = {}): PdfText {
  const resolved = resolveLimits(limits);
  const parsed = replySchema(resolved).safeParse(message);
  if (!parsed.success) throw new PdfExtractError('PDF_READER_FAILED');
  if (!parsed.data.ok) throw new PdfExtractError(parsed.data.code);

  const text = parsed.data.text;
  let chars = 0;
  for (const [index, line] of text.lines.entries()) {
    if (line.lineNumber !== index + 1 || line.page > text.pageCount) throw new PdfExtractError('PDF_READER_FAILED');
    chars += line.text.length;
  }
  if (chars !== text.charCount) throw new PdfExtractError('PDF_READER_FAILED');
  return text;
}

/* ── Supervisão ─────────────────────────────────────────────────── */

const pdfSlots = new WorkerSlots(MAX_PDF_WORKERS);

const PDF_FAILURES = { timeout: 'PDF_TIMEOUT', 'out-of-memory': 'PDF_TOO_COMPLEX', failed: 'PDF_READER_FAILED' } as const;

export type PdfWorkerFactory = WorkerFactory;

/**
 * Roda a leitura numa thread criada por `create`, com prazo duro.
 *
 * Exportado para os testes trocarem a thread por uma que trava, estoura a
 * memória ou responde fora do formato. Quem lê PDF usa `extractPdfText`.
 */
export function runPdfWorker(
  create: PdfWorkerFactory,
  bytes: Uint8Array,
  limits: ExtractLimits = {},
  hardTimeoutMs: number = PDF_WORKER_TIMEOUT_MS,
): Promise<PdfText> {
  return runIsolatedWorker({
    create,
    // Cópia própria: o buffer transferido fica inutilizável aqui, e quem chamou continua com os seus bytes.
    options: () => pdfWorkerOptions(bytes.slice().buffer, limits),
    slots: pdfSlots,
    hardTimeoutMs,
    parseReply: (message) => parsePdfWorkerReply(message, limits),
    failure: (kind) => new PdfExtractError(PDF_FAILURES[kind]),
  });
}

/**
 * Extrai as linhas de texto de um PDF numa thread isolada, dentro dos tetos.
 *
 * O `new Worker(new URL(...))` fica literal aqui de propósito: é a forma que o
 * webpack do Next reconhece para empacotar a thread como arquivo próprio em
 * `next dev`, `next build` e no pacote standalone do Electron.
 */
export function extractPdfText(bytes: Uint8Array, limits: ExtractLimits = {}): Promise<PdfText> {
  if (!looksLikePdf(bytes)) return Promise.reject(new PdfExtractError('UNSUPPORTED_FORMAT'));
  return runPdfWorker((options) => new Worker(new URL('./extract-worker.ts', import.meta.url), options), bytes, limits);
}
