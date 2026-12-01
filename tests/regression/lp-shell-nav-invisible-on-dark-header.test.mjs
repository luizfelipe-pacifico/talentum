import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/* Defeito: nas páginas internas da LP (comunidade, conta, documentos) o
   cabeçalho é sempre ébano (`.lp-header` em lp.css), mas os links da navegação
   (`.lp-shell-nav`) e o botão `Menu` do telefone usavam as tintas escuras da
   página (`--lp-ink`, `--lp-ink2`). O link da página atual ficava ébano sobre
   ébano, invisível, e o botão `Menu` sumia no telefone: sem ele não havia como
   navegar. Encontrado na QA visual de 30 de novembro de 2026. */

const css = await readFile(new URL('../../apps/web/src/styles/pages.css', import.meta.url), 'utf8');

/** Declarações do primeiro bloco cujo seletor contém `selector`. */
function block(selector) {
  const index = css.indexOf(`${selector} {`) >= 0 ? css.indexOf(`${selector} {`) : css.indexOf(`${selector},`);
  assert.ok(index >= 0, `regra ausente: ${selector}`);
  return css.slice(css.indexOf('{', index) + 1, css.indexOf('}', index));
}

const LIGHT = /color:\s*(#fffdf8|#f1ece3|#cfc9c0)\s*;/;

test('links da navegação do cabeçalho escuro usam tinta clara', () => {
  assert.match(block('.lp-root .lp-header .lp-shell-nav a'), LIGHT);
  assert.match(block(".lp-root .lp-header .lp-shell-nav a[aria-current='page']"), /color:\s*#fffdf8\s*;/);
});

test('o botão Menu do telefone é legível no cabeçalho escuro', () => {
  // O botão só existe no cabeçalho ébano, então a própria regra base usa tinta
  // clara (também travado por lp-shell-menu-invisible-on-dark-header.test.mjs).
  const summary = block('\n.lp-shell-menu summary');
  assert.match(summary, LIGHT);
  assert.doesNotMatch(summary, /var\(--lp-line-strong\)/, 'borda escura some no ébano');
});
