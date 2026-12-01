/* Modo TV (docs/DESIGN-SYSTEM.md, "TV and the 10-foot interface").

   Largura não distingue uma TV de um monitor: 1920 × 1080 é as duas coisas.
   O que muda é a distância e a entrada (controle remoto). Por isso o modo TV
   é uma preferência em Configurações, com "Automático" ligando só quando o
   navegador se identifica como de TV, como o YouTube faz ao servir a sua
   interface de TV pelo user agent.

   Com o modo ligado:
   - a interface inteira é desenhada com a geometria da TV pequena (960 × 540,
     a tela de referência do Android TV) e ampliada até a altura da tela, de
     modo que o menor texto (12 px) fique em pelo menos 2,1% da altura e o
     corpo (16 px) em 2,8%, acima do mínimo do tvOS (23 pt e 29 pt em 1080);
   - o conteúdo fica dentro de uma margem de 5% em cada borda; os fundos vão
     até a borda;
   - as setas movem o foco para o item mais próximo naquela direção
     (src/lib/spatial-navigation.ts), e o foco fica grande e visível. */

export type TvMode = 'Automático' | 'Ligado' | 'Desligado';

export const TV_MODE_KEY = 'talentum:modo-tv';

/** Navegadores de TV conhecidos: Tizen (Samsung), webOS (LG), Android TV, Fire TV, Chromecast, Roku, Bravia, VIDAA, HbbTV. */
export const TV_USER_AGENT = /\b(SMART-TV|SmartTV|Tizen|Web0S|webOS|NetCast|BRAVIA|HbbTV|Android TV|GoogleTV|CrKey|AFT[A-Z]\w*|Roku|VIDAA|PhilipsTV)\b/i;

/** Altura da tela, em px CSS, desenhada sem ampliação: a da TV pequena. */
const BASE_HEIGHT = 562;

export function readTvMode(): TvMode {
  try {
    const stored = window.localStorage.getItem(TV_MODE_KEY);
    if (stored === 'Ligado' || stored === 'Desligado' || stored === 'Automático') return stored;
  } catch {
    // Sem armazenamento: vale o automático.
  }
  return 'Automático';
}

export function isTv(mode: TvMode): boolean {
  if (mode === 'Ligado') return true;
  if (mode === 'Desligado') return false;
  return TV_USER_AGENT.test(window.navigator.userAgent);
}

/** Escala e margens de segurança, em px já divididos pela escala. */
export function tvMetrics(width: number, height: number) {
  const zoom = Math.max(1, Math.round((height / BASE_HEIGHT) * 100) / 100);
  return {
    zoom,
    width: width / zoom,
    height: height / zoom,
    insetX: (width * 0.05) / zoom,
    insetY: (height * 0.05) / zoom,
  };
}

/** Liga ou desliga o modo e o mantém ajustado ao tamanho da janela. Devolve a limpeza. */
export function applyTvMode(mode: TvMode, report: (tv: boolean) => void): () => void {
  const root = document.documentElement;
  const on = isTv(mode);
  root.classList.toggle('tv', on);
  report(on);

  const properties = ['--tv-zoom', '--tv-height', '--tv-inset-x', '--tv-inset-y'];
  if (!on) {
    for (const name of properties) root.style.removeProperty(name);
    return () => undefined;
  }

  const update = () => {
    const metrics = tvMetrics(window.innerWidth, window.innerHeight);
    root.style.setProperty('--tv-zoom', String(metrics.zoom));
    root.style.setProperty('--tv-height', `${metrics.height}px`);
    root.style.setProperty('--tv-inset-x', `${metrics.insetX.toFixed(2)}px`);
    root.style.setProperty('--tv-inset-y', `${metrics.insetY.toFixed(2)}px`);
  };
  update();
  window.addEventListener('resize', update);
  return () => window.removeEventListener('resize', update);
}
