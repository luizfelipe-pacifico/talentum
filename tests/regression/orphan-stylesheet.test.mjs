import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

/* Defeito (Open item de docs/DESIGN-SYSTEM.md): `src/app/styles.css` era
   versionada sem ser importada em lugar nenhum e definia tokens e estilos
   que contradizem o sistema (`--background`, fonte do sistema, raio de
   1,25 rem, rótulo em caixa alta). Uma folha órfã engana quem procura onde um
   token vive. Toda folha em src/app precisa ser importada por algum módulo. */

const root = new URL('../../', import.meta.url);

test('toda folha de estilo de src/app é importada', async () => {
  const sheets = (await readdir(new URL('src/app', root))).filter((name) => name.endsWith('.css'));
  const modules = await readdir(new URL('src', root), { recursive: true, withFileTypes: true });
  const code = (
    await Promise.all(
      modules
        .filter((entry) => entry.isFile() && /\.(tsx?|mjs)$/.test(entry.name))
        .map((entry) => readFile(`${entry.parentPath ?? entry.path}/${entry.name}`, 'utf8')),
    )
  ).join('\n');
  for (const sheet of sheets) {
    assert.match(code, new RegExp(`import ['"](\\./|@/app/)${sheet.replace('.', '\\.')}['"]`), `${sheet} não é importada`);
  }
});
