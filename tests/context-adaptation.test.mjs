import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { tvMetrics, TV_USER_AGENT } from '../src/lib/tv-mode.ts';
import { nearestInDirection } from '../src/lib/spatial-navigation.ts';
import { formatCents } from '../src/lib/format.ts';
import { AMOUNT_MASK } from '../src/lib/hide-amounts.ts';

/* Adaptação ao contexto (docs/DESIGN-SYSTEM.md, 30/11/2026): modo TV,
   navegação direcional, "Ocultar valores", barra inferior do celular,
   filtros em painel e "Entender o cálculo". */

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

test('o modo TV amplia até o menor texto passar de 2,1% da altura da tela', () => {
  for (const [width, height] of [[960, 540], [1280, 720], [1920, 1080], [3840, 2160]]) {
    const { zoom, insetX, insetY } = tvMetrics(width, height);
    assert.ok(zoom >= 1);
    // 12 px é o menor texto do produto; 16 px, o corpo.
    assert.ok((12 * zoom) / height >= 0.021, `${width}×${height}: menor texto em ${((12 * zoom) / height * 100).toFixed(2)}%`);
    assert.ok((16 * zoom) / height >= 0.027, `${width}×${height}: corpo em ${((16 * zoom) / height * 100).toFixed(2)}%`);
    // Margem de segurança de 5% em px reais.
    assert.equal(Math.round(insetX * zoom), Math.round(width * 0.05));
    assert.equal(Math.round(insetY * zoom), Math.round(height * 0.05));
  }
});

test('o automático reconhece navegadores de TV e não um computador', () => {
  for (const agent of [
    'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/4.0 Chrome/76.0 TV Safari/537.36',
    'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0 Safari/537.36 WebAppManager',
    'Mozilla/5.0 (Linux; Android 12; BRAVIA 4K VH2 Build/STT1.211025.001) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 9; AFTMM) AppleWebKit/537.36 (KHTML, like Gecko) Silk/120 like Chrome/120.0 Safari/537.36',
  ]) assert.match(agent, TV_USER_AGENT, agent);
  for (const agent of [
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0',
  ]) assert.doesNotMatch(agent, TV_USER_AGENT, agent);
});

test('a seta leva ao item mais próximo naquela direção, preferindo a mesma linha', () => {
  const box = (left, top, width = 100, height = 40) => ({ left, top, right: left + width, bottom: top + height });
  const from = box(100, 100);
  const candidates = [box(260, 100), box(220, 300), box(100, 200), box(-80, 100), box(100, -20)];
  assert.equal(nearestInDirection(from, candidates, 'right'), 0);
  assert.equal(nearestInDirection(from, candidates, 'down'), 2);
  assert.equal(nearestInDirection(from, candidates, 'left'), 3);
  assert.equal(nearestInDirection(from, candidates, 'up'), 4);
  // Nada à direita além do último item: o foco fica onde está.
  assert.equal(nearestInDirection(box(400, 100), candidates, 'right'), -1);
  // Quem está na mesma linha vence, mesmo mais longe, quem está fora dela e mais perto.
  assert.equal(nearestInDirection(from, [box(230, 160), box(600, 110)], 'right'), 1);
});

test('"Ocultar valores" troca todo valor por uma máscara de tamanho fixo', () => {
  const html = { dataset: {} };
  globalThis.document = { documentElement: html };
  try {
    assert.equal(formatCents('123456').value, '1.234,56');
    html.dataset.valores = 'ocultos';
    for (const cents of ['5', '123456', '-98765432100']) {
      const money = formatCents(cents);
      assert.equal(money.value, AMOUNT_MASK);
      assert.equal(money.symbol, 'R$');
    }
    // O sentido continua disponível para rótulo e cor; o número não.
    assert.equal(formatCents('-100').negative, true);
  } finally {
    delete globalThis.document;
  }
});

test('a escolha de ocultar valores e o modo TV valem antes da primeira pintura', async () => {
  const layout = await read('src/app/layout.tsx');
  assert.match(layout, /AMOUNTS_KEY/);
  assert.match(layout, /d\.dataset\.valores="ocultos"/);
  assert.match(layout, /d\.classList\.add\("tv"\)/);
  assert.match(layout, /viewportFit: 'cover'/);
});

test('o cabeçalho tem o botão Ocultar valores com estado em aria-pressed', async () => {
  const shell = await read('src/components/app-shell.tsx');
  assert.match(shell, /aria-pressed=\{app\.amountsHidden\}[\s\S]{0,80}aria-label="Ocultar valores"/);
  // Trocar a escolha redesenha a tela para toda cifra passar pela máscara.
  assert.match(shell, /key=\{app\.amountsHidden \? 'valores-ocultos' : 'valores-visiveis'\}/);
});

test('no celular a barra inferior tem as áreas de uso diário e "Mais"', async () => {
  const shell = await read('src/components/app-shell.tsx');
  const data = await read('src/lib/demo-data.ts');
  assert.match(data, /TAB_BAR[^=]*= NAV\.filter\(\(item\) => \['\/dashboard', '\/extratos', '\/conciliacao'\]/);
  assert.match(shell, /className="tab-bar"/);
  assert.match(shell, /<span>Mais<\/span>/);
  assert.match(shell, /aria-controls="navegacao-principal"[\s\S]{0,120}<i className="bi bi-three-dots"/);
});

test('Entender o cálculo abre a conta do veredito no próprio cartão', async () => {
  const view = await read('src/components/dashboard.tsx');
  assert.match(view, /aria-expanded=\{open\} aria-controls=\{regionId\}/);
  assert.match(view, /Entender o cálculo/);
  assert.match(view, /hidden=\{!open\}/);
  assert.match(view, /Rendas previstas não entram/);
});

test('lançamentos: filtros ao lado no computador e em painel a partir de 900 px', async () => {
  const view = await read('src/components/statements.tsx');
  assert.match(view, /className="tx-filters-inline"/);
  assert.match(view, /tx-filter-button/);
  assert.match(view, /role="dialog" aria-modal="true"/);
  assert.match(view, /Ver \$\{plural\(preview, 'lançamento', 'lançamentos'\)\}/);
  assert.match(view, /Limpar filtros/);
  const css = (await read('src/app/globals.css')).replace(/\s+/g, ' ');
  assert.match(css, /@media \(max-width: 900px\) \{ \.tx-filters-inline \{ display: none; \} \.tx-filter-button \{ display: inline-flex; \} \}/);
});
