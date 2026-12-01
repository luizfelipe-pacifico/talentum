import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

/* Defeito (Open item de docs/DESIGN-SYSTEM.md, revisão de 30/11/2026): as
   regras de celular usavam `max-width: 600px`, que inclui 600. Um tablet de
   7 a 8 polegadas em retrato (Tablet S, 600 × 960) recebia o layout de
   celular: margens de 16 px, diálogo colado na base, ilustrações menores.
   O Material define a classe compacta como "abaixo de 600 dp" e a média a
   partir de 600; o limite do celular passa a ser 599.98 px, e a densidade
   compacta de janela baixa, que valia a partir de 601 px, passa a valer a
   partir de 600 px. */

const root = new URL('../../', import.meta.url);

async function sources(dir, extension) {
  const entries = await readdir(new URL(dir, root), { recursive: true, withFileTypes: true });
  return Promise.all(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
      .map(async (entry) => {
        const path = `${entry.parentPath ?? entry.path}/${entry.name}`;
        return { path, text: await readFile(path, 'utf8') };
      }),
  );
}

test('nenhuma regra de celular inclui a largura de 600 px', async () => {
  const sheets = await sources('src/app', '.css');
  for (const { path, text } of sheets) {
    assert.doesNotMatch(text, /max-width:\s*600px/, `${path} usa max-width: 600px`);
    assert.doesNotMatch(text, /min-width:\s*601px/, `${path} usa min-width: 601px`);
  }
  const globals = sheets.find(({ path }) => path.endsWith('globals.css'))?.text ?? '';
  assert.match(globals, /@media \(max-width: 599\.98px\)/);
});

test('o código cliente usa o mesmo limite', async () => {
  for (const { path, text } of await sources('src/components', '.tsx')) {
    assert.doesNotMatch(text, /max-width:\s*600px/, `${path} usa max-width: 600px`);
  }
});
