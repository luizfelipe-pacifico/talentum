/* Navegação direcional para o controle remoto (modo TV).

   No Android TV e no tvOS o foco anda com o direcional: cima, baixo, esquerda
   e direita levam ao item focável mais próximo naquela direção, e OK ativa.
   Aqui as setas fazem o mesmo; Enter já ativa links e botões no navegador.
   O foco nunca se move sozinho: só uma seta o move.

   Campos de texto continuam usando esquerda e direita para o cursor, e listas
   de seleção continuam usando cima e baixo para trocar a opção; a outra dupla
   de setas sai do campo. Com um diálogo aberto, só os itens dele contam. */

export type Direction = 'up' | 'down' | 'left' | 'right';

export type Box = { left: number; top: number; right: number; bottom: number };

const KEYS: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * Índice do candidato mais próximo na direção, ou -1.
 *
 * A distância é a do eixo da direção mais o dobro do desvio no outro eixo,
 * com preferência por quem está na mesma faixa (linha ou coluna): é a regra
 * de proximidade da navegação espacial do Android e do rascunho do W3C.
 */
export function nearestInDirection(from: Box, candidates: Box[], direction: Direction): number {
  const horizontal = direction === 'left' || direction === 'right';
  const center = (box: Box) => ({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 });
  const origin = center(from);
  let best = -1;
  let bestScore = Number.POSITIVE_INFINITY;

  candidates.forEach((box, index) => {
    const gap =
      direction === 'right' ? box.left - from.right
      : direction === 'left' ? from.left - box.right
      : direction === 'down' ? box.top - from.bottom
      : from.top - box.bottom;
    // Tolerância de 1 px para itens encostados; o que está atrás não conta.
    if (gap < -1) return;
    const point = center(box);
    const offset = horizontal ? Math.abs(point.y - origin.y) : Math.abs(point.x - origin.x);
    const sameLane = horizontal ? box.top < from.bottom && box.bottom > from.top : box.left < from.right && box.right > from.left;
    const score = Math.max(gap, 0) + offset * 2 - (sameLane ? 10_000 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = index;
    }
  });
  return best;
}

function visible(element: HTMLElement) {
  if (element.closest('[inert], [hidden], [aria-hidden="true"]')) return false;
  const box = element.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return false;
  const style = getComputedStyle(element);
  return style.visibility !== 'hidden' && style.display !== 'none';
}

/** Escopo da navegação: o último diálogo modal aberto, ou a página. */
function scope(): ParentNode {
  const dialogs = document.querySelectorAll<HTMLElement>('[aria-modal="true"]');
  return dialogs.length > 0 ? dialogs[dialogs.length - 1] : document;
}

function keepsArrow(target: Element | null, direction: Direction) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLSelectElement) return direction === 'up' || direction === 'down';
  if (target instanceof HTMLInputElement) {
    const textual = !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(target.type);
    return textual ? direction === 'left' || direction === 'right' : target.type === 'range';
  }
  return false;
}

export function handleSpatialKey(event: KeyboardEvent): boolean {
  const direction = KEYS[event.key];
  if (!direction || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return false;
  const active = document.activeElement;
  if (keepsArrow(active, direction)) return false;

  const items = [...scope().querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
  if (items.length === 0) return false;

  let next: HTMLElement | undefined;
  if (!(active instanceof HTMLElement) || active === document.body || !items.includes(active)) {
    // Sem foco ainda: começa pelo conteúdo principal, não pelo menu.
    next = items.find((item) => item.closest('main')) ?? items[0];
  } else {
    const others = items.filter((item) => item !== active);
    const index = nearestInDirection(active.getBoundingClientRect(), others.map((item) => item.getBoundingClientRect()), direction);
    next = index >= 0 ? others[index] : undefined;
  }
  if (!next) return false;

  event.preventDefault();
  next.focus();
  next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}
