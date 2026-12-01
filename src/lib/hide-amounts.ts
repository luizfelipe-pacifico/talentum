/* "Ocultar valores" (docs/DESIGN-SYSTEM.md, "Hide amounts").

   Como o olho do Nubank e do Itaú e o "Hide balances" do Revolut: um toque
   troca todo valor em reais da tela por pontos e a escolha fica salva neste
   navegador. A marca vive no <html> (`data-valores="ocultos"`), posta antes da
   primeira pintura pelo script de src/app/layout.tsx, para que nenhum valor
   apareça por um instante ao abrir o app. `formatCents` lê a marca, então
   todo valor monetário do app passa pela mesma máscara. */

export const AMOUNTS_KEY = 'talentum:ocultar-valores';

/** Máscara de tamanho fixo: não revela quantos dígitos o valor tem. */
export const AMOUNT_MASK = '••••';

export function amountsHidden(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.valores === 'ocultos';
}

export function applyAmountsHidden(hidden: boolean) {
  if (hidden) document.documentElement.dataset.valores = 'ocultos';
  else delete document.documentElement.dataset.valores;
}

export function readAmountsHidden(): boolean {
  try {
    return window.localStorage.getItem(AMOUNTS_KEY) === '1';
  } catch {
    return amountsHidden();
  }
}
