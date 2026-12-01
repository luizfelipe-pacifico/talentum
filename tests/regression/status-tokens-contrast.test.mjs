import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/* Defeito (ratificação dos tokens de estado, 30/11/2026): `--warn` no tema
   claro (#8a6d1b) media 4,35:1 sobre o fundo, 4,05:1 sobre a área rebaixada e
   4,23:1 sobre o próprio fundo suave (`--warn-s`), onde fica o texto do chip
   `.chip-warn`: abaixo dos 4,5:1 do WCAG 1.4.3 para texto de 12 a 14 px.

   Este teste é também a ratificação: cada token de estado é medido, nos dois
   temas, contra todas as superfícies em que aparece como texto, e o texto de
   corpo é medido sobre cada fundo suave (corpo dos `.callout`). */

const css = await readFile(new URL('../../src/app/globals.css', import.meta.url), 'utf8');

function tokens(selector) {
  const start = css.indexOf(`${selector} {`);
  assert.notEqual(start, -1, selector);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
}

const light = tokens(':root');
const themes = { claro: light, escuro: { ...light, ...tokens('html.dark') } };

function hex(theme, name) {
  let value = theme[name];
  for (let i = 0; i < 5 && /^var\(/.test(value); i += 1) value = theme[/^var\((--[\w-]+)\)$/.exec(value)[1]];
  assert.match(value, /^#[0-9a-f]{6}$/i, `${name} = ${value}`);
  return value;
}

function luminance(color) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = Number.parseInt(color.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a, b) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

for (const [name, theme] of Object.entries(themes)) {
  for (const status of ['ok', 'warn', 'err', 'info']) {
    test(`--${status} passa como texto no tema ${name}`, () => {
      for (const surface of ['--bg', '--surface', '--sunken', `--${status}-s`]) {
        const value = ratio(hex(theme, `--${status}`), hex(theme, surface));
        assert.ok(value >= 4.5, `--${status} sobre ${surface}: ${value.toFixed(2)}:1`);
      }
    });

    test(`o texto de corpo passa sobre --${status}-s no tema ${name}`, () => {
      for (const text of ['--ink', '--ink2']) {
        const value = ratio(hex(theme, text), hex(theme, `--${status}-s`));
        assert.ok(value >= 4.5, `${text} sobre --${status}-s: ${value.toFixed(2)}:1`);
      }
    });
  }
}

test('o cabeçalho da folha não chama mais os tokens de estado de proposta', () => {
  assert.doesNotMatch(css.slice(0, 400), /propostas/);
});
