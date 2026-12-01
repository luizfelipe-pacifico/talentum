import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/* Defeito (Open item de docs/DESIGN-SYSTEM.md, revisão de 30/11/2026): o app
   local só tratava `pointer: coarse`. Em tela sem hover (toque, TV):
   1. o menu lateral recolhido mostrava só ícones e deixava o nome de cada área
      no `title`, que só aparece ao passar o mouse (Tablet L, 1180 px, toque);
   2. os símbolos dos botões coloridos da janela só apareciam no hover;
   3. o estado de hover "grudava" no último item tocado.
   A LP já resolvia o terceiro ponto com `@media (hover: none)`. */

const root = new URL('../../', import.meta.url);
const css = (await readFile(new URL('src/app/globals.css', root), 'utf8')).replace(/\s+/g, ' ');

function mediaBlocks(condition) {
  const out = [];
  let index = css.indexOf(`@media ${condition} {`);
  while (index !== -1) {
    let depth = 0;
    let end = index;
    for (let i = css.indexOf('{', index); i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      if (css[i] === '}') depth -= 1;
      if (depth === 0) { end = i; break; }
    }
    out.push(css.slice(index, end + 1));
    index = css.indexOf(`@media ${condition} {`, end);
  }
  return out.join(' ');
}

test('sem hover, os símbolos dos botões da janela ficam visíveis', () => {
  const block = mediaBlocks('(hover: none)');
  assert.match(block, /\.window-controls-colorido i \{[^}]*color: rgb\(0 0 0 \/ 62%\)/);
});

test('sem hover, o realce de hover não gruda no item tocado', () => {
  const block = mediaBlocks('(hover: none)');
  for (const selector of ['.nav-item:hover', '.btn-neutral:hover', '.area-list a:hover', '.icon-button:hover']) {
    assert.ok(block.includes(selector), selector);
  }
});

test('sem hover, o menu lateral não esconde os nomes das áreas', async () => {
  const shell = await readFile(new URL('src/components/app-shell.tsx', root), 'utf8');
  assert.match(shell, /matchMedia\('\(hover: none\)'\)/);
  assert.match(shell, /const expanded = !app\.collapsed \|\| narrow \|\| noHover;/);
});
