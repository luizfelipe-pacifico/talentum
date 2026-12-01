import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/* O botão de perfil do cabeçalho mostrava "--" fixo no lugar das iniciais e
   uma seta para baixo, que promete um menu, mas é um link direto para
   /perfil. Achado no teste manual de 30/11/2026: o "--" continuava depois do
   primeiro acesso e a seta não abria nada. */

test('o botão de perfil não tem marcador fixo nem seta de menu', async () => {
  const source = await readFile(new URL('../../src/components/app-shell.tsx', import.meta.url), 'utf8');
  const start = source.indexOf('className="avatar-button"');
  assert.ok(start > 0);
  const button = source.slice(start, source.indexOf('</Link>', start));
  assert.doesNotMatch(button, />\s*--\s*</, 'marcador "--" no lugar das iniciais');
  assert.doesNotMatch(button, /bi-chevron-down/, 'seta de menu num link');
  assert.match(button, /bi-person/, 'falta o ícone de pessoa');
});
