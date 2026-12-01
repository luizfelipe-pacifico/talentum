import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/* Defeito (revisão do Stage 8, 30/11/2026): os chips de status ("Valor
   estimado", "Estimativa", "Paga", "Expira em N dias") tinham texto de 11 px,
   abaixo do mínimo de 12 px de docs/DESIGN-SYSTEM.md, que
   tests/e2e/viewports.spec.ts confere em toda tela. O teste de viewport só não
   pegava porque roda com o banco vazio, onde nenhum chip aparece; com um
   cartão de fatura estimada, /extratos/cartoes reprovava. */

const css = await readFile(new URL('../../src/app/globals.css', import.meta.url), 'utf8');

function block(selector) {
  const start = css.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, `${selector} existe`);
  return css.slice(start, css.indexOf('}', start));
}

test('o texto do chip tem pelo menos 12 px', () => {
  const size = Number(block('.chip').match(/font-size:\s*(\d+)px/)?.[1]);
  assert.ok(size >= 12, `.chip com ${size}px`);
});
