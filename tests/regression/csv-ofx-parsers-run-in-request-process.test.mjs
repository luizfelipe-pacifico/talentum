import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';

/* Defeito (docs/SECURITY.md, Open item 16): a leitura de CSV e OFX rodava no
   processo da requisição, o mesmo que guarda a chave do cofre destravado. O
   prazo da leitura era só cooperativo, conferido entre fases e a cada 256
   linhas: um passo síncrono que não terminasse (uma única linha patológica, um
   defeito do parser) prendia o laço de eventos do servidor sem limite, e nada o
   interrompia. Enquanto a leitura rodava, nenhuma outra requisição era
   atendida.

   Correção: a inspeção de CSV e OFX roda numa thread isolada, como a do PDF
   (sem ambiente, com teto de memória e prazo duro que encerra a thread com
   `terminate()`), e a resposta é validada no servidor. Todo extrato aqui é
   sintético. */

const encode = (text) => new TextEncoder().encode(text);

function syntheticCsv(rows) {
  const lines = ['Data;Descricao;Identificador;Valor'];
  for (let index = 0; index < rows; index += 1) {
    const day = String((index % 28) + 1).padStart(2, '0');
    lines.push(`${day}/09/2026;COMPRA SINTETICA ${index};SYNTH-${index};-${(index % 900) + 1},00`);
  }
  return encode(lines.join('\n'));
}

function syntheticOfx(rows) {
  const transactions = [];
  for (let index = 0; index < rows; index += 1) {
    const day = String((index % 28) + 1).padStart(2, '0');
    transactions.push(
      `<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>202609${day}<TRNAMT>-${(index % 900) + 1}.00<FITID>SYNTH-${index}<MEMO>COMPRA SINTETICA ${index}</STMTTRN>`,
    );
  }
  return encode(
    [
      'OFXHEADER:100',
      '<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL',
      '<BANKACCTFROM><BANKID>000<ACCTID>SYNTH<ACCTTYPE>CHECKING</BANKACCTFROM>',
      '<BANKTRANLIST>',
      ...transactions,
      '</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>',
    ].join('\n'),
  );
}

/** Conta batidas do laço de eventos do servidor enquanto `work` roda. */
async function heartbeatsDuring(work) {
  let ticks = 0;
  const heartbeat = setInterval(() => {
    ticks += 1;
  }, 2);
  try {
    const result = await work();
    return { ticks, result };
  } finally {
    clearInterval(heartbeat);
  }
}

const inspectFile = () => import('../../src/server/import/inspect-file.ts');

for (const [format, bytes] of [
  ['csv', syntheticCsv(19_000)],
  ['ofx', syntheticOfx(19_000)],
]) {
  test(`a leitura de ${format.toUpperCase()} não roda no laço de eventos da requisição`, async () => {
    const { inspectStatementFile } = await inspectFile();
    const { ticks, result } = await heartbeatsDuring(() => inspectStatementFile(bytes));
    assert.equal(result.format, format);
    assert.equal(result.entries.length, 19_000);
    // Lida no mesmo processo, a inspeção prende o laço do começo ao fim e o
    // servidor não bate nenhuma vez. Numa thread própria, ele segue atendendo.
    assert.ok(ticks >= 3, `laço de eventos parado durante a leitura (${ticks} batidas)`);
  });
}

test('uma leitura de CSV ou OFX que nunca termina é interrompida no prazo duro, com PARSE_TIMEOUT', async () => {
  const mod = await inspectFile();
  assert.equal(typeof mod.runInspectWorker, 'function', 'não existe supervisor da leitura de texto');
  const hang = new URL('../helpers/pdf-workers/hang.mjs', import.meta.url);
  const started = Date.now();
  const { ticks } = await heartbeatsDuring(() =>
    assert.rejects(
      mod.runInspectWorker((options) => new Worker(hang, options), syntheticCsv(3), {}, 300),
      (error) => error.code === 'PARSE_TIMEOUT',
    ),
  );
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 3_000, `encerrada em ${elapsed} ms`);
  assert.ok(ticks >= 5, `laço de eventos ativo (${ticks} batidas)`);
});

test('nenhuma rota chama o parser de texto no próprio processo', async () => {
  for (const route of [
    'src/app/api/imports/route.ts',
    'src/app/api/imports/inspect/route.ts',
    'src/app/api/card-statements/[statementId]/items/import/route.ts',
  ]) {
    const source = await readFile(new URL(`../../${route}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\binspectStatement\(/, route);
  }
});
