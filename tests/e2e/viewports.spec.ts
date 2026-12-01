import { expect, test } from '@playwright/test';

/* Checagens automáticas das doze classes de viewport, nos dois temas
   (docs/DESIGN-SYSTEM.md, "Test procedure"): sem rolagem horizontal e sem
   texto abaixo de 12 px. Não substituem a revisão visual, só pegam regressões. */

const ROUTES = [
  '/', '/dashboard', '/extratos', '/extratos/importar', '/extratos/recorrencias', '/extratos/cartoes',
  '/conciliacao', '/conciliacao/faturas', '/contas', '/contas/nova', '/configuracoes', '/configuracoes/categorias', '/configuracoes/seguranca',
  '/planejamento/orcamento', '/planejamento/dividas', '/planejamento/sobrevivencia', '/planejamento/rendas',
  '/patrimonio', '/patrimonio/aportes', '/patrimonio/metas', '/invest', '/historico', '/notificacoes',
  '/perfil', '/perfil/privacidade', '/onboarding/perfil',
];
const THEMES = [
  { name: 'claro', stored: 'Claro', dark: false },
  { name: 'escuro', stored: 'Escuro', dark: true },
] as const;

for (const theme of THEMES) {
  for (const route of [...ROUTES, 'bloqueio']) {
    test(`${route} no tema ${theme.name}`, async ({ page, browser }) => {
      // "bloqueio": a tela de desbloqueio, numa janela sem sessão.
      if (route === 'bloqueio') {
        const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, storageState: { cookies: [], origins: [] }, viewport: page.viewportSize() });
        page = await context.newPage();
      }
      // As classes TV são verificadas com o modo TV ligado (docs/DESIGN-SYSTEM.md, "TV and the 10-foot interface").
      const tv = test.info().project.name.startsWith('TV');
      await page.addInitScript(([stored, tvMode]) => {
        try {
          localStorage.setItem('talentum:tema', stored);
          localStorage.setItem('talentum:modo-tv', tvMode);
        } catch {}
      }, [theme.stored, tv ? 'Ligado' : 'Desligado'] as const);
      await page.goto(route === 'bloqueio' ? '/' : route);
      // A verificação do cofre termina depois da primeira carga: espera a tela certa.
      await page.locator(route === 'bloqueio' ? '.vault-screen, form' : '.topbar').first().waitFor({ timeout: 30_000 });
      await page.waitForLoadState('networkidle');

      await expect(page.locator('html')).toHaveClass(theme.dark ? /\bdark\b/ : /^(?!.*\bdark\b)/);

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, 'a página rola na horizontal').toBeLessThanOrEqual(0);

      const smallText = await page.evaluate(() => {
        const found: string[] = [];
        for (const element of document.body.querySelectorAll<HTMLElement>('*')) {
          if (element.closest('[aria-hidden="true"], .bi, svg, script, style')) continue;
          const ownText = [...element.childNodes]
            .filter((node) => node.nodeType === Node.TEXT_NODE)
            .map((node) => node.textContent?.trim() ?? '')
            .join('');
          if (!ownText) continue;
          const box = element.getBoundingClientRect();
          if (box.width === 0 || box.height === 0) continue;
          const style = getComputedStyle(element);
          if (style.visibility === 'hidden' || style.display === 'none') continue;
          if (Number.parseFloat(style.fontSize) < 12) found.push(`${element.tagName.toLowerCase()} ${style.fontSize}: ${ownText.slice(0, 40)}`);
        }
        return found;
      });
      expect(smallText, 'texto abaixo de 12 px').toEqual([]);

      const width = page.viewportSize()?.width ?? 0;
      if (route !== 'bloqueio') {
        // Celular: barra inferior com quatro itens inteiros e alvo de 44 px; o
        // botão de menu sai do cabeçalho. Do tablet para cima, a barra some.
        const bar = await page.evaluate(() => {
          const nav = document.querySelector<HTMLElement>('.tab-bar');
          const menu = document.querySelector<HTMLElement>('.menu-button');
          if (!nav) return null;
          const items = [...nav.querySelectorAll<HTMLElement>('.tab-bar-item')];
          return {
            visible: getComputedStyle(nav).display !== 'none',
            menuVisible: !!menu && getComputedStyle(menu).display !== 'none',
            items: items.map((item) => {
              const label = item.querySelector('span') as HTMLElement;
              return { height: item.getBoundingClientRect().height, cut: label.scrollWidth > label.clientWidth + 0.5 };
            }),
          };
        });
        expect(bar, 'barra inferior presente').not.toBeNull();
        if (width < 600) {
          expect(bar?.visible).toBe(true);
          expect(bar?.menuVisible).toBe(false);
          expect(bar?.items).toHaveLength(4);
          for (const item of bar?.items ?? []) {
            expect(item.height).toBeGreaterThanOrEqual(44);
            expect(item.cut, 'rótulo da barra cortado').toBe(false);
          }
        } else {
          expect(bar?.visible).toBe(false);
        }
      }

      if (tv && route !== 'bloqueio') {
        // Modo TV: o menor texto passa de 2,1% da altura e o conteúdo fica dentro da margem de 5%.
        const safe = await page.evaluate(() => {
          const zoom = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tv-zoom')) || 1;
          const title = document.querySelector('.page-title')?.getBoundingClientRect();
          const actions = document.querySelector('.topbar .row-tight')?.getBoundingClientRect();
          return {
            tv: document.documentElement.classList.contains('tv'),
            smallest: (12 * zoom) / window.innerHeight,
            titleTop: title?.top ?? 0,
            actionsRight: actions?.right ?? 0,
            width: window.innerWidth,
            height: window.innerHeight,
          };
        });
        expect(safe.tv).toBe(true);
        expect(safe.smallest).toBeGreaterThanOrEqual(0.021);
        expect(safe.titleTop).toBeGreaterThanOrEqual(safe.height * 0.05 - 1);
        expect(safe.actionsRight).toBeLessThanOrEqual(safe.width * 0.95 + 1);
      }

      // Menu lateral fixo (fora do celular, onde vira gaveta): todas as áreas
      // aparecem inteiras, sem rolar. tests/regression/sidebar-cut-on-short-tv.test.mjs
      if (route === '/dashboard' && width >= 600) {
        const cut = await page.evaluate(() => {
          const nav = document.querySelector('.sidebar-nav');
          if (!nav || getComputedStyle(nav).visibility === 'hidden') return [];
          const box = nav.getBoundingClientRect();
          if (box.right <= 0) return [];
          return [...nav.querySelectorAll<HTMLElement>('.nav-item')]
            .filter((item) => {
              const rect = item.getBoundingClientRect();
              return rect.top < box.top - 0.5 || rect.bottom > box.bottom + 0.5;
            })
            .map((item) => item.getAttribute('aria-label'));
        });
        expect(cut, 'áreas cortadas no menu lateral').toEqual([]);
      }
    });
  }
}

/* "Ocultar valores" e "Entender o cálculo" dependem do clique; uma classe de
   cada tipo de tela basta para o fluxo, as medidas acima cobrem as doze. */
test('Ocultar valores fica pressionado, marca a página e vale depois de recarregar', async ({ page }) => {
  test.skip(!['Mobile M', 'Desktop M', 'TV L'].includes(test.info().project.name));
  await page.goto('/dashboard');
  await page.locator('.topbar').waitFor({ timeout: 30_000 });
  const toggle = page.getByRole('button', { name: 'Ocultar valores' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-valores', 'ocultos');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-valores', 'ocultos');
  await page.getByRole('button', { name: 'Ocultar valores' }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-valores', 'ocultos');
});

test('no celular, Mais abre o menu completo e fecha pelo mesmo botão', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 600);
  await page.goto('/dashboard');
  await page.locator('.topbar').waitFor({ timeout: 30_000 });
  const more = page.getByRole('button', { name: 'Mais' });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  const historico = page.getByRole('navigation', { name: 'Áreas do Talentum' }).getByRole('link', { name: 'Histórico' });
  await expect(historico).toBeInViewport();
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
});
