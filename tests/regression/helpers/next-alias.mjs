import { existsSync } from 'node:fs';
import module from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

/* Permite importar rotas e o middleware do Next direto no executor de testes
   do Node: `@/x` vira `src/x.ts` e `next/server` vira o arquivo do pacote.
   Assim o teste chama o handler de verdade, em vez de procurar trechos no
   código-fonte. Usa `registerHooks` (Node 22.15+) e cai para `register` nas
   versões anteriores, como a 22.13 do CI. */

const src = new URL('../../../src/', import.meta.url);

function aliasTarget(specifier) {
  if (specifier === 'next/server') return import.meta.resolve('next/server.js');
  if (!specifier.startsWith('@/')) return null;
  const base = fileURLToPath(new URL(specifier.slice(2), src));
  for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, base]) {
    if (existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return null;
}

if (typeof module.registerHooks === 'function') {
  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      const target = aliasTarget(specifier);
      return target ? { url: target, shortCircuit: true } : nextResolve(specifier, context);
    },
  });
} else {
  const hooks = `
    const table = ${JSON.stringify({ src: src.href, next: import.meta.resolve('next/server.js') })};
    import { existsSync } from 'node:fs';
    import { fileURLToPath, pathToFileURL } from 'node:url';
    export async function resolve(specifier, context, nextResolve) {
      if (specifier === 'next/server') return { url: table.next, shortCircuit: true };
      if (specifier.startsWith('@/')) {
        const base = fileURLToPath(new URL(specifier.slice(2), table.src));
        for (const candidate of [base + '.ts', base + '.tsx', base + '/index.ts', base]) {
          if (existsSync(candidate)) return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
      return nextResolve(specifier, context);
    }`;
  module.register(`data:text/javascript,${encodeURIComponent(hooks)}`);
}
