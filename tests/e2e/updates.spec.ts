import { expect as baseExpect, type Page, test } from '@playwright/test';

/* Etapa 21 na interface: o cartão Configurações > Atualizações e o aviso de
   versão beta. O banco do teste não tem perfil e o servidor não consulta o
   GitHub (TALENTUM_UPDATE_CHECK=off), então as respostas das duas rotas são
   simuladas aqui; o contrato real das rotas é testado em tests/updates.test.mjs.
   Cada teste roda nas doze classes de viewport e nos dois temas, e guarda uma
   captura para a revisão visual. */

// Cada passo espera o backend local (código de ação + rota); com as doze classes em paralelo, 5 s não bastam.
const expect = baseExpect.configure({ timeout: 20_000 });

const THEMES = [
  { name: 'claro', stored: 'Claro' },
  { name: 'escuro', stored: 'Escuro' },
] as const;

const channelPayload = (channel: 'stable' | 'beta') => ({
  hasProfile: true,
  channel,
  currentVersion: '0.1.0',
  releasesUrl: 'https://github.com/luizfelipe-pacifico/talentum/releases',
});

async function useTheme(page: Page, stored: string) {
  await page.addInitScript((value) => {
    try {
      localStorage.setItem('talentum:tema', value);
    } catch {}
  }, stored);
}

for (const theme of THEMES) {
  test(`canal de atualização: escolher beta, falhar e voltar, no tema ${theme.name}`, async ({ page }, testInfo) => {
    await useTheme(page, theme.stored);
    const writes: unknown[] = [];
    let failNext = false;
    await page.route('**/api/updates/channel', async (route) => {
      const request = route.request();
      if (request.method() === 'PUT') {
        const body = request.postDataJSON() as { channel: 'stable' | 'beta' };
        writes.push(body);
        if (failNext) return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'falha simulada' } } });
        return route.fulfill({ json: channelPayload(body.channel) });
      }
      return route.fulfill({ json: channelPayload('stable') });
    });

    await page.goto('/configuracoes');
    await page.waitForLoadState('networkidle');
    const card = page.locator('#atualizacoes');
    await expect(card.getByRole('heading', { name: 'Atualizações' })).toBeVisible();
    await expect(card).toContainText('Versão instalada 0.1.0');
    const stable = card.getByRole('radio', { name: /Só versões estáveis/ });
    const beta = card.getByRole('radio', { name: /Versões beta também/ });
    await expect(stable).toBeChecked();

    await beta.check();
    await expect(card.getByRole('status')).toHaveText('Canal beta escolhido. O próximo aviso já considera as versões beta.');
    await expect(beta).toBeChecked();
    expect(writes).toEqual([{ channel: 'beta' }]);

    // Clicar de novo na opção marcada não grava outra vez.
    await beta.click();
    expect(writes).toHaveLength(1);

    const link = card.getByRole('link', { name: 'Abrir a lista de versões no GitHub' });
    await expect(link).toHaveAttribute('href', 'https://github.com/luizfelipe-pacifico/talentum/releases');
    await expect(link).toHaveAttribute('rel', /noopener/);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`atualizacoes-${theme.name}.png`), fullPage: true });

    failNext = true;
    await stable.check();
    await expect(card.getByRole('status')).toHaveText('Não foi possível salvar. O canal anterior continua valendo.');
    await expect(beta).toBeChecked();
  });

  test(`aviso de versão beta no tema ${theme.name}`, async ({ page }, testInfo) => {
    await useTheme(page, theme.stored);
    await page.route('**/api/updates', (route) =>
      route.fulfill({
        json: {
          status: 'update-available',
          currentVersion: '0.1.0',
          channel: 'beta',
          notify: true,
          release: {
            version: '0.2.0-beta.1',
            channel: 'beta',
            notes: 'Importação de extratos mais rápida.\nCorreção no saldo livre de risco.',
            publishedAt: null,
            releaseUrl: 'https://github.com/luizfelipe-pacifico/talentum/releases/tag/v0.2.0-beta.1',
            asset: null,
          },
        },
      }),
    );
    await page.goto('/configuracoes');
    await page.waitForLoadState('networkidle');
    const dialog = page.getByRole('dialog', { name: 'Nova versão beta disponível' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Nova versão beta 0.2.0-beta.1');
    await expect(dialog).toContainText('Versões beta trazem novidades antes e podem ter erros.');
    await page.screenshot({ path: testInfo.outputPath(`aviso-beta-${theme.name}.png`) });
    // Fora do Electron a instalação leva à página da versão.
    await dialog.getByRole('button', { name: 'Baixar agora' }).click();
    await expect(dialog.getByRole('link', { name: 'Abrir a página da versão 0.2.0-beta.1' })).toBeVisible();
  });
}
