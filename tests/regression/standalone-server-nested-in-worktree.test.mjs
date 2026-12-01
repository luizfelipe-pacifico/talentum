import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

/* Defeito (teste de fumaça do pacote Linux, novembro de 2026): gerado de uma
   cópia de trabalho do git dentro de outra (`.claude/worktrees/<nome>`), o
   standalone não tinha `server.js` na raiz. O Next achou o lockfile do
   repositório de cima, tomou aquela pasta como raiz do rastreamento e pôs o
   servidor em `.next/standalone/.claude/worktrees/<nome>/server.js`, que o
   filtro do pacote descarta: o app instalado não abria. A raiz do rastreamento
   agora é sempre a pasta do projeto. */

const root = new URL('../../', import.meta.url);

test('a raiz do rastreamento do standalone é a pasta do projeto', async () => {
  const config = await readFile(new URL('next.config.ts', root), 'utf8');
  assert.match(config, /outputFileTracingRoot: process\.cwd\(\)/);
});

const standalone = new URL('.next/standalone/', root);
test('o standalone gerado tem server.js na raiz', { skip: !existsSync(standalone) && 'nenhum standalone gerado' }, () => {
  assert.ok(existsSync(new URL('server.js', standalone)), 'server.js na raiz do standalone');
  assert.ok(!existsSync(new URL('.claude', standalone)), 'nenhuma pasta de cópia de trabalho');
});
