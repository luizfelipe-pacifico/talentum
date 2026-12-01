/* Formatação monetária.

   Centavos viajam como string e viram texto só aqui, na borda de apresentação
   (docs/PRODUCT.md, R-25). O símbolo de moeda é devolvido separado do valor
   para que receba peso menor na interface (R-24). */

import { AMOUNT_MASK, amountsHidden } from './hide-amounts.ts';

const groupFormatter = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0, useGrouping: true });

export type Money = { symbol: string; value: string; negative: boolean };

export function formatCents(cents: string): Money {
  const amount = BigInt(cents);
  const negative = amount < 0n;
  // "Ocultar valores": a máscara tem tamanho fixo e não mostra o sinal no
  // texto; o sentido (entrada ou saída) continua no rótulo e na cor.
  if (amountsHidden()) return { symbol: 'R$', value: AMOUNT_MASK, negative };
  const magnitude = negative ? -amount : amount;
  const units = groupFormatter.format(magnitude / 100n);
  const fraction = (magnitude % 100n).toString().padStart(2, '0');
  return { symbol: 'R$', value: `${negative ? '-' : ''}${units},${fraction}`, negative };
}

/** Variação percentual já assinada. `null` quando não há base de comparação. */
export function formatPercent(change: number | null): string | null {
  if (change === null) return null;
  const rounded = Math.round(change * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded.toString().replace('.', ',')}%`;
}

/** Rótulo curto do período: "1 a 30 de setembro". */
export function formatPeriod(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  const month = new Intl.DateTimeFormat('pt-BR', { month: 'long' }).format(end);
  return `${start.getDate()} a ${end.getDate()} de ${month}`;
}

/**
 * Valor digitado em reais para centavos inteiros, como string.
 *
 * Aceita `12`, `12,5`, `12,50`, `1.234,56` e o símbolo `R$`. Devolve `null`
 * para texto que não é um valor, para zero e para mais de duas casas decimais:
 * arredondar o que a pessoa digitou seria decidir por ela.
 */
export function parseBrlToCents(input: string): string | null {
  const text = input.replace(/R\$/i, '').replace(/\s/g, '');
  if (!/^\d{1,3}(\.\d{3})+(,\d{1,2})?$|^\d{1,13}(,\d{1,2})?$/.test(text)) return null;
  const [units, fraction = ''] = text.replace(/\./g, '').split(',');
  if (units.length > 13) return null;
  const cents = BigInt(units) * 100n + BigInt(fraction.padEnd(2, '0'));
  return cents === 0n ? null : cents.toString();
}

/** Data curta por extenso: "1 de setembro". Usada na data-base de saldos (R-26). */
export function formatDay(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long' }).format(new Date(iso));
}
