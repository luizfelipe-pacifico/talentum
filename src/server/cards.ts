import { createHash } from 'node:crypto';

/* Regras de cartão, fatura e benefício (Stage 8).

   Módulo puro: sem Prisma, sem rede, sem relógio implícito. As rotas carregam os
   dados e chamam estas funções; os testes as exercitam sem banco
   (docs/BEST_PRACTICES.md). Dinheiro em centavos inteiros (BigInt). */

/** Último dia do mês civil (mês de 0 a 11). */
function lastDayOfMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

/** Dia `day` do mês, ou o último dia quando o mês é mais curto (31 em fevereiro). */
export function clampedDay(year: number, month: number, day: number): Date {
  return new Date(year, month, Math.min(day, lastDayOfMonth(year, month)), 0, 0, 0, 0);
}

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);

export type StatementCycle = {
  /** Dia seguinte ao fechamento anterior: primeiro dia coberto pela fatura. */
  periodStart: Date;
  closingDate: Date;
  dueDate: Date;
};

/**
 * Próximo ciclo de fatura a partir de uma data.
 *
 * O fechamento é o primeiro `closingDay` igual ou posterior à referência; o
 * vencimento é o primeiro `dueDay` depois do fechamento. Sem dia de fechamento
 * conhecido, o ciclo é aproximado pelo vencimento (fechamento sete dias antes),
 * e a interface declara que é aproximação.
 */
export function nextStatementCycle(
  card: { closingDay: number | null; dueDay: number },
  reference: Date,
): StatementCycle & { closingIsEstimated: boolean } {
  const today = startOfDay(reference);

  if (card.closingDay === null) {
    let due = clampedDay(today.getFullYear(), today.getMonth(), card.dueDay);
    if (due < today) due = clampedDay(today.getFullYear(), today.getMonth() + 1, card.dueDay);
    const closingDate = new Date(due.getFullYear(), due.getMonth(), due.getDate() - 7);
    const previousClosing = new Date(closingDate.getFullYear(), closingDate.getMonth() - 1, closingDate.getDate());
    return {
      periodStart: new Date(previousClosing.getFullYear(), previousClosing.getMonth(), previousClosing.getDate() + 1),
      closingDate,
      dueDate: due,
      closingIsEstimated: true,
    };
  }

  let closingDate = clampedDay(today.getFullYear(), today.getMonth(), card.closingDay);
  if (closingDate < today) closingDate = clampedDay(today.getFullYear(), today.getMonth() + 1, card.closingDay);

  let dueDate = clampedDay(closingDate.getFullYear(), closingDate.getMonth(), card.dueDay);
  if (dueDate <= closingDate) dueDate = clampedDay(closingDate.getFullYear(), closingDate.getMonth() + 1, card.dueDay);

  const previousClosing = clampedDay(closingDate.getFullYear(), closingDate.getMonth() - 1, card.closingDay);
  return {
    periodStart: new Date(previousClosing.getFullYear(), previousClosing.getMonth(), previousClosing.getDate() + 1),
    closingDate,
    dueDate,
    closingIsEstimated: false,
  };
}

export type StatementStatus = 'open' | 'paid' | 'cancelled';

/** Quanto falta pagar. Nunca negativo: pagar a mais não cria dívida ao contrário. */
export function outstandingCents(totalCents: bigint, paidCents: bigint): bigint {
  const rest = totalCents - paidCents;
  return rest > 0n ? rest : 0n;
}

/** Situação da fatura depois de um pagamento conciliado ou desfeito. */
export function statementStatusAfterPayments(
  current: StatementStatus,
  totalCents: bigint,
  paidCents: bigint,
): StatementStatus {
  if (current === 'cancelled') return 'cancelled';
  return paidCents >= totalCents && totalCents > 0n ? 'paid' : 'open';
}

/** Soma dos itens: cobranças positivas, créditos negativos. */
export function itemsTotalCents(items: { amountCents: bigint }[]): bigint {
  return items.reduce((total, item) => total + item.amountCents, 0n);
}

/* ── Termômetro de isenção da anuidade ─────────────────────────── */

export type FeeWaiverRule = {
  thresholdCents: bigint;
  /** `statement`: gasto de uma fatura; `year`: gasto das faturas do ano civil. */
  period: 'statement' | 'year';
};

export type FeeWaiverProgress = {
  period: 'statement' | 'year';
  thresholdCents: bigint;
  spentCents: bigint;
  remainingCents: bigint;
  /** Porcentagem inteira de 0 a 100, para a barra. */
  percent: number;
  met: boolean;
  /** Vencimento da fatura usada como base, quando o período é por fatura. */
  basisDueDate: Date | null;
};

type StatementForSpend = {
  dueDate: Date;
  status: string;
  /** Gasto da fatura: soma das cobranças, sem créditos. */
  spendCents: bigint;
};

/**
 * Quanto falta gastar no período para isentar a anuidade.
 *
 * Gasto é a soma das cobranças (compras e parcelas); estornos e pagamentos não
 * contam como gasto. Por fatura, a base é a fatura aberta mais próxima do
 * vencimento; sem fatura aberta, a mais recente. Por ano, as faturas que
 * vencem no ano civil da referência. Sem regra, não há termômetro: um 0% sem
 * regra afirmaria uma meta que o cartão não tem.
 */
export function feeWaiverProgress(
  rule: FeeWaiverRule | null,
  statements: StatementForSpend[],
  reference: Date,
): FeeWaiverProgress | null {
  if (!rule || rule.thresholdCents <= 0n) return null;
  const counted = statements.filter((statement) => statement.status !== 'cancelled');

  let spentCents = 0n;
  let basisDueDate: Date | null = null;

  if (rule.period === 'year') {
    const year = reference.getFullYear();
    for (const statement of counted) {
      if (statement.dueDate.getFullYear() === year) spentCents += statement.spendCents;
    }
  } else {
    const open = counted
      .filter((statement) => statement.status === 'open')
      .sort((left, right) => left.dueDate.getTime() - right.dueDate.getTime());
    const latest = [...counted].sort((left, right) => right.dueDate.getTime() - left.dueDate.getTime());
    const basis = open[0] ?? latest[0] ?? null;
    if (basis) {
      spentCents = basis.spendCents;
      basisDueDate = basis.dueDate;
    }
  }

  const remainingCents = spentCents >= rule.thresholdCents ? 0n : rule.thresholdCents - spentCents;
  const percent = Number((spentCents >= rule.thresholdCents ? rule.thresholdCents : spentCents) * 100n / rule.thresholdCents);

  return {
    period: rule.period,
    thresholdCents: rule.thresholdCents,
    spentCents,
    remainingCents,
    percent,
    met: remainingCents === 0n,
    basisDueDate,
  };
}

/** Gasto de uma fatura: só as cobranças. */
export function spendOfItems(items: { amountCents: bigint }[]): bigint {
  return items.reduce((total, item) => (item.amountCents > 0n ? total + item.amountCents : total), 0n);
}

/* ── Conferência: fatura contra o extrato da conta ─────────────── */

export type PaymentCandidateInput = {
  id: string;
  accountId: string;
  occurredOn: Date;
  amountCents: bigint;
};

export type PaymentCandidate = PaymentCandidateInput & {
  /** `exact`: paga exatamente o que falta. `partial`: paga parte. */
  match: 'exact' | 'partial';
  /** Dias de distância do vencimento; negativo é antes. */
  daysFromDue: number;
};

/** Janela em torno do vencimento em que um débito pode ser o pagamento da fatura. */
export const PAYMENT_WINDOW_DAYS_BEFORE = 15;
export const PAYMENT_WINDOW_DAYS_AFTER = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Lançamentos da conta que podem ser o pagamento da fatura.
 *
 * Candidato é uma saída (valor negativo) dentro da janela do vencimento, de
 * valor igual ao que falta (`exact`) ou menor (`partial`, pagamento parcial).
 * Lançamento já ligado a outra fatura não entra. Quando a fatura tem conta de
 * pagamento, só os lançamentos dela contam. Ordem: exato primeiro, depois o
 * mais perto do vencimento. A pessoa confirma; nada é ligado sozinho.
 */
export function paymentCandidates(
  statement: { dueDate: Date; outstandingCents: bigint; paymentAccountId: string | null },
  transactions: PaymentCandidateInput[],
  alreadyLinked: Set<string>,
): PaymentCandidate[] {
  if (statement.outstandingCents <= 0n) return [];
  const due = startOfDay(statement.dueDate).getTime();

  const candidates: PaymentCandidate[] = [];
  for (const transaction of transactions) {
    if (alreadyLinked.has(transaction.id)) continue;
    if (transaction.amountCents >= 0n) continue;
    if (statement.paymentAccountId && transaction.accountId !== statement.paymentAccountId) continue;
    const daysFromDue = Math.round((startOfDay(transaction.occurredOn).getTime() - due) / DAY_MS);
    if (daysFromDue < -PAYMENT_WINDOW_DAYS_BEFORE || daysFromDue > PAYMENT_WINDOW_DAYS_AFTER) continue;
    const magnitude = -transaction.amountCents;
    if (magnitude > statement.outstandingCents) continue;
    candidates.push({ ...transaction, match: magnitude === statement.outstandingCents ? 'exact' : 'partial', daysFromDue });
  }

  return candidates.sort((left, right) => {
    if (left.match !== right.match) return left.match === 'exact' ? -1 : 1;
    return Math.abs(left.daysFromDue) - Math.abs(right.daysFromDue);
  });
}

/* ── Benefícios ────────────────────────────────────────────────── */

/** Dias até a expiração; `null` sem data. Negativo quando já expirou. */
export function daysUntil(date: Date | null, reference: Date): number | null {
  if (!date) return null;
  return Math.round((startOfDay(date).getTime() - startOfDay(reference).getTime()) / DAY_MS);
}

/** Aviso de expiração: até 60 dias à frente, como os programas costumam avisar. */
export const BENEFIT_EXPIRY_WARNING_DAYS = 60;

/* ── Itens importados de arquivo ───────────────────────────────── */

export type ImportedEntry = { occurredOn: Date; description: string; amountCents: bigint };

export type CardItemDraft = {
  occurredOn: Date;
  description: string;
  /** Convenção da fatura: positivo é cobrança, negativo é crédito. */
  amountCents: bigint;
  installmentNumber: number | null;
  installmentCount: number | null;
  /** Chave de idempotência: a mesma linha importada de novo não duplica o item. */
  externalId: string;
};

/** Parcela no fim da descrição: "PARC 02/10", "02/10" ou "2 de 10". */
export function readInstallment(description: string): { number: number; count: number } | null {
  const match = description.match(/(?:parc(?:ela)?\.?\s*)?(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})\s*$/i);
  if (!match) return null;
  const number = Number(match[1]);
  const count = Number(match[2]);
  if (number < 1 || count < 2 || number > count) return null;
  return { number, count };
}

/**
 * Converte lançamentos lidos de um extrato (CSV, OFX ou PDF) em itens de fatura.
 *
 * Os leitores devolvem a convenção do extrato (negativo é saída); na fatura, a
 * compra é cobrança positiva. A chave de cada item é o hash de dia, valor e
 * descrição mais a ordem da ocorrência no arquivo: duas compras idênticas no
 * mesmo dia continuam sendo duas, e o mesmo arquivo importado de novo produz
 * as mesmas chaves.
 */
export function cardItemsFromEntries(entries: ImportedEntry[]): CardItemDraft[] {
  const occurrences = new Map<string, number>();
  return entries.map((entry) => {
    const base = `${entry.occurredOn.getFullYear()}-${entry.occurredOn.getMonth() + 1}-${entry.occurredOn.getDate()}|${entry.amountCents}|${entry.description}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    const hash = createHash('sha256').update(base, 'utf8').digest('hex').slice(0, 32);
    const installment = readInstallment(entry.description);
    return {
      occurredOn: entry.occurredOn,
      description: entry.description,
      amountCents: -entry.amountCents,
      installmentNumber: installment?.number ?? null,
      installmentCount: installment?.count ?? null,
      externalId: `import:${hash}:${occurrence}`,
    };
  });
}

/* ── Projeção de parcelas ──────────────────────────────────────── */

/** Descrição sem o sufixo de parcela: "LOJA X PARC 02/10" vira "LOJA X". */
export function instalmentBaseDescription(description: string): string {
  return description
    .replace(/(?:parc(?:ela)?\.?\s*)?\d{1,3}\s*(?:\/|de)\s*\d{1,3}\s*$/i, '')
    .replace(/[\s\-–·|]+$/u, '')
    .trim()
    .toLocaleUpperCase('pt-BR');
}

export type InstalmentSourceItem = {
  creditCardId: string;
  /** Dia de vencimento do cartão: as parcelas futuras vencem nele. */
  dueDay: number;
  /** Fatura de origem: a parcela `installmentNumber` foi cobrada nela. */
  statementId: string;
  statementDueDate: Date;
  description: string;
  /** Valor da parcela, positivo (cobrança). */
  amountCents: bigint;
  installmentNumber: number;
  installmentCount: number;
};

export type ProjectedInstalment = {
  creditCardId: string;
  description: string;
  amountCents: bigint;
  installmentNumber: number;
  installmentCount: number;
  dueDate: Date;
};

/** Fatura que já existe para o cartão: no mês dela, a fatura é a fonte do valor. */
export type CardStatementMonth = { creditCardId: string; dueDate: Date; status: string };

const monthIndex = (date: Date) => date.getFullYear() * 12 + date.getMonth();

/**
 * Parcelas futuras de compras parceladas, estimadas a partir dos itens de fatura.
 *
 * Um item marcado como parcela k de N, cobrado na fatura que vence no mês M,
 * projeta as parcelas k+1 a N nos meses M+1 a M+(N−k), no dia de vencimento do
 * cartão, com o mesmo valor. A mesma compra é reconhecida em faturas diferentes
 * pelo cartão, pela descrição sem o sufixo de parcela, pelo valor, pelo total
 * de parcelas e pelo mês da primeira parcela; vale a parcela mais avançada que
 * foi lançada. Duas compras idênticas na mesma fatura continuam sendo duas.
 *
 * Fica de fora a parcela:
 * - de um mês em que o cartão já tem fatura não cancelada (a fatura cadastrada
 *   é a fonte do valor, como no compromisso ligado ao cartão, PRODUCT.md V);
 * - com vencimento antes da referência (sem fatura, não se sabe se foi paga);
 * - de item que não é cobrança (estorno não se repete).
 */
export function projectInstalments(
  items: InstalmentSourceItem[],
  statements: CardStatementMonth[],
  reference: Date,
): ProjectedInstalment[] {
  const today = startOfDay(reference);
  const covered = new Set(
    statements
      .filter((statement) => statement.status !== 'cancelled')
      .map((statement) => `${statement.creditCardId}:${monthIndex(statement.dueDate)}`),
  );

  const latest = new Map<string, InstalmentSourceItem>();
  const occurrences = new Map<string, number>();
  for (const item of items) {
    if (item.amountCents <= 0n) continue;
    if (item.installmentNumber < 1 || item.installmentCount < 2 || item.installmentNumber > item.installmentCount) continue;
    const start = monthIndex(item.statementDueDate) - (item.installmentNumber - 1);
    const purchase = `${item.creditCardId}|${instalmentBaseDescription(item.description)}|${item.amountCents}|${item.installmentCount}|${start}`;
    const perStatement = `${purchase}|${item.statementId}`;
    const occurrence = (occurrences.get(perStatement) ?? 0) + 1;
    occurrences.set(perStatement, occurrence);
    const key = `${purchase}#${occurrence}`;
    const known = latest.get(key);
    if (!known || item.installmentNumber > known.installmentNumber) latest.set(key, item);
  }

  const projected: ProjectedInstalment[] = [];
  for (const item of latest.values()) {
    const base = monthIndex(item.statementDueDate);
    for (let number = item.installmentNumber + 1; number <= item.installmentCount; number += 1) {
      const month = base + (number - item.installmentNumber);
      if (covered.has(`${item.creditCardId}:${month}`)) continue;
      const dueDate = clampedDay(Math.floor(month / 12), month % 12, item.dueDay);
      if (dueDate < today) continue;
      projected.push({
        creditCardId: item.creditCardId,
        description: item.description,
        amountCents: item.amountCents,
        installmentNumber: number,
        installmentCount: item.installmentCount,
        dueDate,
      });
    }
  }
  return projected.sort((left, right) => left.dueDate.getTime() - right.dueDate.getTime());
}

export type ProjectedMonth = { creditCardId: string; dueDate: Date; amountCents: bigint; count: number };

/** Parcelas projetadas somadas por cartão e vencimento, em ordem de vencimento. */
export function projectedByMonth(projected: ProjectedInstalment[]): ProjectedMonth[] {
  const months = new Map<string, ProjectedMonth>();
  for (const instalment of projected) {
    const key = `${instalment.creditCardId}:${monthIndex(instalment.dueDate)}`;
    const month = months.get(key) ?? {
      creditCardId: instalment.creditCardId,
      dueDate: instalment.dueDate,
      amountCents: 0n,
      count: 0,
    };
    month.amountCents += instalment.amountCents;
    month.count += 1;
    months.set(key, month);
  }
  return [...months.values()].sort((left, right) => left.dueDate.getTime() - right.dueDate.getTime());
}

/**
 * Parcelas projetadas que entram no comprometido até `until`, somadas por
 * cartão e mês.
 *
 * Um compromisso digitado e ligado ao cartão (`creditCardId`) no mesmo mês
 * representa a fatura inteira daquele mês, parcelas incluídas; somar a parcela
 * projetada por cima contaria a mesma conta duas vezes (PRODUCT.md, V). O mês
 * com fatura cadastrada já ficou de fora em `projectInstalments`.
 */
export function projectedInstalmentsDue(
  projected: ProjectedInstalment[],
  typedBills: { creditCardId: string | null; dueDate: Date }[],
  until: Date,
): ProjectedMonth[] {
  const typed = new Set(
    typedBills
      .filter((bill) => bill.creditCardId)
      .map((bill) => `${bill.creditCardId}:${monthIndex(bill.dueDate)}`),
  );
  return projectedByMonth(
    projected.filter(
      (instalment) =>
        instalment.dueDate <= until && !typed.has(`${instalment.creditCardId}:${monthIndex(instalment.dueDate)}`),
    ),
  );
}

/* ── Limite disponível ─────────────────────────────────────────── */

export type AvailableLimit = {
  limitCents: bigint;
  /** Faturas em aberto (o que falta pagar) mais parcelas futuras projetadas. */
  usedCents: bigint;
  openStatementsCents: bigint;
  projectedCents: bigint;
  /** Limite menos o usado; negativo quando o uso estimado passa do limite. */
  availableCents: bigint;
};

/**
 * Limite disponível estimado: limite menos o que falta pagar das faturas em
 * aberto e menos as parcelas futuras que ainda não estão numa fatura
 * cadastrada. Compras do ciclo atual que não foram lançadas não aparecem,
 * por isso o valor é sempre uma estimativa. Sem limite informado, `null`.
 */
export function availableLimit(
  limitCents: bigint | null,
  openStatementsCents: bigint,
  projectedCents: bigint,
): AvailableLimit | null {
  if (limitCents === null) return null;
  const usedCents = openStatementsCents + projectedCents;
  return { limitCents, usedCents, openStatementsCents, projectedCents, availableCents: limitCents - usedCents };
}

/* ── Regras de acúmulo de benefícios ───────────────────────────── */

export type EarnRule = {
  kind: 'cashback' | 'points' | 'miles';
  /** Cashback: centésimos de ponto percentual. Pontos e milhas: milésimos por unidade de moeda. */
  earnRate: number;
  earnCurrency: 'BRL' | 'USD' | null;
  /** Centavos de real por dólar, para regra em dólar. */
  earnUsdRateCents: bigint | null;
};

export type EarnRuleInput = {
  earnRate: number | null;
  earnCurrency: 'BRL' | 'USD' | null;
  earnUsdRateCents: bigint | null;
};

/**
 * Confere a regra de acúmulo contra o tipo do programa e a normaliza.
 * Devolve a mensagem pública do problema, ou a regra pronta para gravar.
 */
export function checkEarnRule(
  kind: 'cashback' | 'points' | 'miles',
  rule: EarnRuleInput,
): { rule: EarnRuleInput } | { problem: string } {
  if (rule.earnRate === null) return { rule: { earnRate: null, earnCurrency: null, earnUsdRateCents: null } };
  if (kind === 'cashback') {
    if (rule.earnRate > 10_000) return { problem: 'O cashback vai até 100% do gasto.' };
    return { rule: { earnRate: rule.earnRate, earnCurrency: null, earnUsdRateCents: null } };
  }
  if (!rule.earnCurrency) return { problem: 'Informe se a regra conta pontos por real ou por dólar.' };
  if (rule.earnCurrency === 'USD') {
    if (!rule.earnUsdRateCents) return { problem: 'Para a regra por dólar, informe a cotação do dólar em reais.' };
    return { rule };
  }
  return { rule: { earnRate: rule.earnRate, earnCurrency: 'BRL', earnUsdRateCents: null } };
}

/**
 * Estimativa do que um gasto rende pela regra informada, sempre arredondada
 * para baixo: o programa decide o crédito final, e a tela nunca promete mais do
 * que a conta dá. Cashback devolve centavos; pontos e milhas, unidades. Regra
 * em dólar sem cotação não tem estimativa (`null`).
 */
export function estimateEarnings(rule: EarnRule, spendCents: bigint): bigint | null {
  if (rule.kind !== 'cashback' && rule.earnCurrency === 'USD' && (!rule.earnUsdRateCents || rule.earnUsdRateCents <= 0n)) {
    return null;
  }
  if (spendCents <= 0n || rule.earnRate <= 0) return 0n;
  const rate = BigInt(rule.earnRate);
  if (rule.kind === 'cashback') return (spendCents * rate) / 10_000n;
  if (rule.earnCurrency === 'USD') return (spendCents * rate) / ((rule.earnUsdRateCents as bigint) * 1000n);
  return (spendCents * rate) / 100_000n;
}

/**
 * Fatura usada como base de "esta fatura": a em aberto com vencimento mais
 * próximo; sem nenhuma em aberto, a mais recente. A mesma escolha do
 * termômetro de isenção por fatura.
 */
export function currentStatementBasis<T extends { dueDate: Date; status: string }>(statements: T[]): T | null {
  const counted = statements.filter((statement) => statement.status !== 'cancelled');
  const open = counted
    .filter((statement) => statement.status === 'open')
    .sort((left, right) => left.dueDate.getTime() - right.dueDate.getTime());
  if (open[0]) return open[0];
  return [...counted].sort((left, right) => right.dueDate.getTime() - left.dueDate.getTime())[0] ?? null;
}
