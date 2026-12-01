import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

/* Defeito (auditoria de texto, Open item de docs/DESIGN-SYSTEM.md): textos
   visíveis do app falavam com a pessoa em termos de engenharia, proibidos pela
   regra 9 de UX writing: "gravados pelo backend", "o backend não retornou uma
   notícia para este ID", "permanecem no SQLite deste dispositivo", "banco
   local" (que se lê como um banco financeiro), "transações" no lugar de
   "lançamentos" (glossário) e "Configurar perfil local".

   O teste olha só o texto que chega à tela: comentários, importações e
   valores de atributos técnicos (href, className, key, art, name) são
   removidos antes da verificação. */

// Todos os componentes do app local: a auditoria começou por demo-pages e
// overlays, e o teste manual de 30/11/2026 achou o mesmo jargão no primeiro
// acesso, nas contas, nos cartões e no planejamento.
const FILES = readdirSync(new URL('../../src/components/', import.meta.url))
  .filter((name) => name.endsWith('.tsx'))
  .map((name) => `src/components/${name}`);

const FORBIDDEN = [
  /backend/i,
  /\bID\b/,
  /SQLite/i,
  /persistid/i,
  /onboarding/i,
  /banco local/i,
  /banco do seu computador/i,
  /transaç(ão|ões)/i,
  /perfil local/i,
  /local-first/i,
  /\blotes?\b/i,
  /open-source/i,
];

function visibleText(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ')
    .replace(/^import .*$/gm, ' ')
    .replace(/\b(href|className|key|art|name|id|aria-controls|htmlFor)=("[^"]*"|\{[^}]*\})/g, ' ')
    // Nomes internos comparados no código (`app.overlay === 'onboarding'`) não chegam à tela.
    .replace(/[!=]==\s*'[^']*'/g, ' ')
    // Nomes de componentes e funções (`<OnboardingDialog/>`) também não.
    .replace(/<\/?[A-Z][\w.]*|\bfunction \w+/g, ' ')
    // Rotas, tipos e campos da API (`/api/onboarding`, `'onboarding'`, `payload.onboarding`) não chegam à tela.
    .replace(/[`'"]\/[\w/${}.-]*[`'"]/g, ' ')
    .replace(/\b(type|interface) \w+[^;{]*[;{]/g, ' ')
    .replace(/[\w)?]\.onboarding\b|\bonboarding(?=\??[:.])|'onboarding'|aria-labelledby="[^"]*"/g, ' ')
    .replace(/biome-ignore.*$/gm, ' ');
}

for (const file of FILES) {
  test(`${file} não usa jargão no texto da tela`, async () => {
    const text = visibleText(await readFile(new URL(`../../${file}`, import.meta.url), 'utf8'));
    for (const pattern of FORBIDDEN) {
      const match = text.match(new RegExp(`[^\\n]{0,50}${pattern.source}[^\\n]{0,30}`, pattern.flags));
      assert.equal(match, null, `${file}: ${match?.[0]?.trim()}`);
    }
  });
}
