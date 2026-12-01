import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { inspectStatement } from '../src/server/import/inspect.ts';
import {
  inspectStatementFile,
  inspectWorkerOptions,
  parseInspectWorkerReply,
  runInspectWorker,
} from '../src/server/import/inspect-file.ts';
import { IMPORT_ERROR_MESSAGES, CLIENT_ERROR_STATUS } from '../src/server/import/request.ts';
import { MAX_FILE_BYTES, TEXT_WORKER_MAX_OLD_GENERATION_MB } from '../src/server/import/limits.ts';

/* Isolamento da leitura de CSV e OFX (ADR 0006, docs/SECURITY.md "Statement
   import"). A inspeção roda numa thread com teto de memória e prazo duro, sem
   ambiente nem segredos do servidor, e a resposta dela é validada como entrada
   hostil. As threads em tests/helpers/pdf-workers simulam um parser que trava,
   estoura a memória, quebra ou responde fora do formato; servem a qualquer
   leitura isolada. Todo extrato aqui é sintético. */

const encode = (text) => new TextEncoder().encode(text);
const fixture = (name) => new URL(`./helpers/pdf-workers/${name}.mjs`, import.meta.url);
const factoryFor = (name, extra = {}) => (options) => new Worker(fixture(name), { ...options, ...extra });

const CSV = encode(
  [
    'Data;Descricao;Identificador;Tipo;Valor;Saldo',
    '04/09/2026;COMPRA SINTETICA C;SYNTH-0003;DEBITO;- R$ 100,00;R$ 400,00',
    '03/09/2026;COMPRA SINTETICA B;SYNTH-0002;DEBITO;- R$ 50,00;R$ 500,00',
    '02/09/2026;CREDITO SINTETICO A;SYNTH-0001;CREDITO;+ R$ 550,00;R$ 550,00',
  ].join('\n'),
);

const OFX = encode(
  [
    'OFXHEADER:100',
    '<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL',
    '<BANKACCTFROM><BANKID>000<ACCTID>SYNTH<ACCTTYPE>CHECKING</BANKACCTFROM>',
    '<BANKTRANLIST><DTSTART>20260901<DTEND>20260930',
    '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260902<TRNAMT>-10.00<FITID>SYNTH-1<MEMO>COMPRA SINTETICA</STMTTRN>',
    '<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260903<TRNAMT>25.50<FITID>SYNTH-2<MEMO>CREDITO SINTETICO</STMTTRN>',
    '</BANKTRANLIST><LEDGERBAL><BALAMT>15.50<DTASOF>20260930</LEDGERBAL>',
    '</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>',
  ].join('\n'),
);

test('CSV e OFX lidos na thread isolada dão o mesmo resultado da leitura pura', async () => {
  for (const bytes of [CSV, OFX]) {
    assert.deepEqual(await inspectStatementFile(bytes), inspectStatement(bytes));
  }
  const csv = await inspectStatementFile(CSV);
  assert.equal(csv.format, 'csv');
  assert.equal(csv.closingBalance.cents, 40000n);
  assert.ok(csv.entries[0].occurredOn instanceof Date);
  const ofx = await inspectStatementFile(OFX);
  assert.equal(ofx.format, 'ofx');
  assert.equal(ofx.entries[1].amountCents, 2550n);
  assert.equal(ofx.declaredAccount.accountId, 'SYNTH');
});

test('dialeto e mapeamento informados chegam à thread', async () => {
  const options = {
    dialect: { separator: ';', hasHeader: true },
    mapping: { roles: ['date', 'description', 'ignore', 'ignore', 'amount', 'ignore'] },
  };
  const isolated = await inspectStatementFile(CSV, options);
  assert.deepEqual(isolated, inspectStatement(CSV, options));
  assert.equal(isolated.closingBalance, null, 'sem coluna de saldo mapeada');
});

test('quem chamou continua com os próprios bytes: só uma cópia é transferida', async () => {
  const bytes = CSV.slice();
  await inspectStatementFile(bytes);
  assert.deepEqual(bytes, CSV);
});

test('os erros da leitura atravessam a thread com o próprio código', async () => {
  const cases = [
    [encode(''), 'EMPTY_FILE'],
    [new Uint8Array([0x00, 0x01, 0x02, 0x03]), 'BINARY_CONTENT'],
    [encode('Data;Descricao\n02/09/2026;SO TEXTO'), 'MAPPING_INCOMPLETE'],
  ];
  for (const [bytes, code] of cases) {
    await assert.rejects(inspectStatementFile(bytes), (error) => error.code === code, code);
  }
  // Prazo cooperativo já vencido: a própria thread desiste com PARSE_TIMEOUT.
  await assert.rejects(inspectStatementFile(CSV, { deadline: Date.now() - 1 }), (error) => error.code === 'PARSE_TIMEOUT');
});

test('arquivo acima do teto é recusado antes de criar a thread', async () => {
  let created = false;
  const create = (options) => {
    created = true;
    return new Worker(fixture('hang'), options);
  };
  await assert.rejects(runInspectWorker(create, new Uint8Array(MAX_FILE_BYTES + 1)), (error) => error.code === 'FILE_TOO_LARGE');
  assert.equal(created, false);
});

test('thread que estoura o teto de memória vira PARSE_TOO_COMPLEX, sem derrubar o servidor', async () => {
  await assert.rejects(runInspectWorker(factoryFor('oom'), CSV, {}, 20_000), (error) => error.code === 'PARSE_TOO_COMPLEX');
  assert.equal((await inspectStatementFile(CSV)).entries.length, 3);
});

test('thread que quebra antes de responder vira PARSE_FAILED', async () => {
  await assert.rejects(runInspectWorker(factoryFor('crash'), CSV), (error) => error.code === 'PARSE_FAILED');
});

test('resposta fora do formato que chega pela thread é recusada', async () => {
  // JSON não carrega Date nem bigint: uma resposta "de sucesso" em JSON nunca passa.
  const asJson = JSON.parse(JSON.stringify({ ok: true, inspection: inspectStatement(CSV) }, (_key, value) => (typeof value === 'bigint' ? value.toString() : value)));
  await assert.rejects(runInspectWorker(factoryFor('reply', { argv: [JSON.stringify(asJson)] }), CSV), (error) => error.code === 'PARSE_FAILED');
  await assert.rejects(
    runInspectWorker(factoryFor('reply', { argv: [JSON.stringify({ ok: false, code: 'NO_ROWS' })] }), CSV),
    (error) => error.code === 'NO_ROWS',
  );
});

test('a validação recusa toda resposta malformada e aceita só códigos de erro conhecidos', () => {
  const csv = inspectStatement(CSV);
  const ofx = inspectStatement(OFX);
  assert.deepEqual(parseInspectWorkerReply({ ok: true, inspection: csv }), csv);
  assert.deepEqual(parseInspectWorkerReply({ ok: true, inspection: ofx }), ofx);
  const entry = csv.entries[0];
  const withEntry = (patch) => ({ ok: true, inspection: { ...csv, entries: [{ ...entry, ...patch }] } });
  const malformed = [
    null,
    'texto',
    42,
    {},
    { ok: 'true', inspection: csv },
    { ok: true },
    { ok: true, inspection: { ...csv, extra: 'campo a mais' } },
    { ok: true, inspection: { ...csv, pdf: { parserId: 'x' } } },
    { ok: true, inspection: { ...csv, format: 'pdf' } },
    { ok: true, inspection: { ...csv, encoding: 'utf-16' } },
    { ok: true, inspection: { ...csv, fingerprint: 'nao-hexadecimal' } },
    { ok: true, inspection: { ...csv, entries: [] } },
    { ok: true, inspection: { ...csv, dialect: { ...csv.dialect, separator: 'x' } } },
    { ok: true, inspection: { ...csv, dialect: null } },
    { ok: true, inspection: { ...csv, declaredAccount: ofx.declaredAccount } },
    { ok: true, inspection: { ...ofx, mapping: csv.mapping } },
    { ok: true, inspection: { ...csv, mapping: { roles: ['root'] } } },
    { ok: true, inspection: { ...csv, duplicateExternalIds: 3 } },
    { ok: true, inspection: { ...csv, issues: [{ lineNumber: 1, severity: 'error', code: 'x<script>', message: 'm' }] } },
    { ok: true, inspection: { ...csv, issues: [{ lineNumber: 1, severity: 'fatal', code: 'X', message: 'm' }] } },
    { ok: true, inspection: { ...csv, closingBalance: { cents: 1, capturedAt: new Date() } } },
    withEntry({ amountCents: 100 }),
    withEntry({ amountCents: '100' }),
    withEntry({ occurredOn: '2026-09-02' }),
    withEntry({ occurredOn: new Date(Number.NaN) }),
    withEntry({ lineNumber: 0 }),
    withEntry({ lineNumber: 1.5 }),
    withEntry({ description: 'x'.repeat(301) }),
    withEntry({ externalId: 'x'.repeat(201) }),
    withEntry({ html: '<b>' }),
    { ok: true, inspection: csv, extra: 1 },
    { ok: false, code: 'UNKNOWN_CODE' },
    { ok: false, code: 'PARSE_TIMEOUT', message: '/caminho/local' },
  ];
  for (const message of malformed) {
    assert.throws(
      () => parseInspectWorkerReply(message),
      (error) => error.code === 'PARSE_FAILED',
      JSON.stringify(message, (_key, value) => (typeof value === 'bigint' ? `${value}n` : value)),
    );
  }
  assert.throws(() => parseInspectWorkerReply({ ok: false, code: 'TOO_MANY_ROWS' }), (error) => error.code === 'TOO_MANY_ROWS');
});

test('a thread não recebe ambiente, argumentos nem nada além dos bytes e das opções de leitura', async () => {
  process.env.TALENTUM_SYNTHETIC_SECRET = 'valor-sintetico-de-teste';
  try {
    const buffer = CSV.slice().buffer;
    const mapping = { roles: ['date', 'description', 'ignore', 'ignore', 'amount', 'ignore'] };
    const options = inspectWorkerOptions(buffer, { mapping, deadline: 123, now: () => 0 });
    assert.equal(options.resourceLimits.maxOldGenerationSizeMb, TEXT_WORKER_MAX_OLD_GENERATION_MB);
    assert.deepEqual(options.env, {});
    assert.ok(options.execArgv.every((flag) => !flag.startsWith('--inspect')));
    // O relógio de teste não atravessa: só dados clonáveis e já validados.
    assert.deepEqual(options.workerData.options, { mapping, deadline: 123 });
    const report = await new Promise((resolve, reject) => {
      const worker = new Worker(fixture('probe'), options);
      worker.once('message', resolve);
      worker.once('error', reject);
    });
    assert.deepEqual(report.envKeys, [], 'process.env vazio na thread');
    assert.deepEqual(report.argv, []);
    assert.deepEqual(report.workerDataKeys.sort(), ['bytes', 'options']);
    assert.equal(report.bytesIsArrayBuffer, true);
    assert.equal(report.byteLength, CSV.byteLength);
    assert.equal(buffer.byteLength, 0, 'buffer transferido, não copiado');
  } finally {
    delete process.env.TALENTUM_SYNTHETIC_SECRET;
  }
});

test('o servidor cria a thread real com as opções supervisionadas, e a thread não toca cofre nem banco', async () => {
  const supervisor = await readFile(new URL('../src/server/import/inspect-file.ts', import.meta.url), 'utf8');
  assert.match(supervisor, /\(workerOptions\) => new Worker\(new URL\('\.\/inspect-worker\.ts', import\.meta\.url\), workerOptions\)/);
  assert.doesNotMatch(supervisor, /SHARE_ENV/);
  const entry = await readFile(new URL('../src/server/import/inspect-worker.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(entry, /vault|prisma|process\.env|cookie|@\/server/i);
});

test('cada falha da thread tem mensagem em português e status de erro da pessoa', () => {
  for (const code of ['PARSE_TIMEOUT', 'PARSE_TOO_COMPLEX', 'PARSE_FAILED']) {
    assert.match(IMPORT_ERROR_MESSAGES[code], /Nada foi importado\./, code);
    assert.doesNotMatch(IMPORT_ERROR_MESSAGES[code], /worker|thread|heap|memória do servidor|PARSE_/i, code);
    assert.ok(CLIENT_ERROR_STATUS[code] >= 400 && CLIENT_ERROR_STATUS[code] < 500, code);
  }
});
