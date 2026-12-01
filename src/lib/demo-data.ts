export { PAGE_META, TAB_GROUPS } from './navigation';

/* Configuração estática de navegação e apresentação.
   Dados financeiros nunca devem ser definidos neste arquivo. */

export type NavEntry = {
  href: string;
  icon: string;
  label: string;
  badge?: string;
};

/* A rota raiz é o Início e não aparece aqui de propósito: chega-se a ela pela
   marca no topo da sidebar, não por um item de navegação. */
export const NAV: NavEntry[] = [
  { href: '/dashboard', icon: 'bi-speedometer2', label: 'Dashboard' },
  { href: '/extratos', icon: 'bi-receipt', label: 'Extratos' },
  { href: '/conciliacao', icon: 'bi-check2-square', label: 'Conciliação' },
  { href: '/planejamento', icon: 'bi-calendar2-range', label: 'Planejamento' },
  { href: '/patrimonio', icon: 'bi-columns-gap', label: 'Patrimônio' },
  { href: '/invest', icon: 'bi-newspaper', label: 'Invest' },
  { href: '/historico', icon: 'bi-clock-history', label: 'Histórico' },
];

/* Barra inferior do celular: as três áreas de uso diário, na ordem da
   navegação lateral, mais "Mais", que abre o menu completo. Material limita a
   barra a cinco destinos e o HIG pede poucos; com sete áreas e 320 px de
   largura, quatro posições mantêm cada rótulo inteiro (docs/DESIGN-SYSTEM.md,
   "Mobile navigation"). */
export const TAB_BAR: NavEntry[] = NAV.filter((item) => ['/dashboard', '/extratos', '/conciliacao'].includes(item.href));

/** Cartões de acesso às áreas, exibidos no Início. */
export const HOME_AREAS: { href: string; icon: string; label: string; text: string }[] = [
  { href: '/dashboard', icon: 'bi-speedometer2', label: 'Dashboard', text: 'Saldo, gastos do mês e o que já está comprometido.' },
  { href: '/contas', icon: 'bi-bank', label: 'Contas', text: 'Instituições, saldos informados e chaves PIX próprias.' },
  { href: '/extratos', icon: 'bi-receipt', label: 'Extratos', text: 'Lançamentos importados, cartões e recorrências.' },
  { href: '/conciliacao', icon: 'bi-check2-square', label: 'Conciliação', text: 'Confirme ou corrija o que ficou em dúvida.' },
  { href: '/planejamento', icon: 'bi-calendar2-range', label: 'Planejamento', text: 'Orçamento do mês, dívidas e rendas previstas.' },
  { href: '/patrimonio', icon: 'bi-columns-gap', label: 'Patrimônio', text: 'Bens, quatro pilares, próximo aporte e metas.' },
  { href: '/invest', icon: 'bi-newspaper', label: 'Invest', text: 'Notícias de economia de fontes públicas, com a fonte citada.' },
  { href: '/historico', icon: 'bi-clock-history', label: 'Histórico', text: 'Trilha de eventos, dados locais e backup.' },
];

export const IMPORT_LABELS = ['Seleção do arquivo', 'Processamento', 'Triagem'];

export const THEME_OPTIONS = [
  { value: 'Claro', icon: 'bi-sun' },
  { value: 'Escuro', icon: 'bi-moon-stars' },
  { value: 'Sistema', icon: 'bi-circle-half' },
] as const;
