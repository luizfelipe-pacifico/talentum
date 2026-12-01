/* Fórmulas financeiras do Dashboard.

   Módulo puro: sem Prisma, sem rede, sem relógio implícito. Recebe dados já
   carregados e devolve números. É assim que as fórmulas ganham teste unitário
   sem banco, conforme docs/BEST_PRACTICES.md.

   Dinheiro sempre em centavos inteiros (BigInt). Nenhuma função formata texto:
   a formatação pertence à renderização (docs/PRODUCT.md, R-25).

   As definições estão em docs/PRODUCT.md, dashboard specification. */

export type CategoryKind = 'income' | 'expense' | 'transfer';

export type TransactionInput = {
  accountId: string;
  occurredOn: Date;
  amountCents: bigint;
  status: string;
  categoryId: string | null;
  categoryKind: CategoryKind | null;
};

export type AccountBalanceInput = {
  accountId: string;
  snapshot: { balanceCents: bigint; capturedAt: Date } | null;
};

export type ObligationInput = {
  amountCents: bigint;
  dueDate: Date;
  status: string;
  isEstimated?: boolean;
};

/** Lançamento pendente ainda não aconteceu: não entra em saldo nem em gasto. */
const isSettled = (transaction: TransactionInput) => transaction.status !== 'pending';

/** Transferência entre contas próprias não é receita nem despesa (docs/PRODUCT.md, L-5). */
const isTransfer = (transaction: TransactionInput) => transaction.categoryKind === 'transfer';

/**
 * Divisão inteira com arredondamento half-up explícito.
 *
 * `BigInt` trunca por padrão, e truncar centavos silenciosamente é uma decisão
 * de arredondamento tomada por acidente (docs/PRODUCT.md, D-15).
 */
export function divideRoundHalfUp(value: bigint, divisor: bigint): bigint {
  if (divisor <= 0n) throw new RangeError('O divisor precisa ser positivo.');
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  const quotient = (magnitude * 2n + divisor) / (divisor * 2n);
  return negative ? -quotient : quotient;
}

/**
 * Moeda de referência do saldo consolidado (L-4 de docs/PRODUCT.md).
 *
 * Somar centavos de moedas diferentes sem cotação produz um número falso. Até a
 * decisão sobre várias moedas (decisão 8 do primeiro acesso), o veredito, a
 * projeção e o detalhe somam só contas nesta moeda e contam as demais à parte.
 */
export const REFERENCE_CURRENCY = 'BRL';

/** Separa as contas que entram no saldo consolidado das que ficam de fora pela moeda. */
export function splitByReferenceCurrency<T extends { currency: string }>(
  accounts: readonly T[],
  reference: string = REFERENCE_CURRENCY,
): { included: T[]; excludedCount: number } {
  const included = accounts.filter((account) => account.currency === reference);
  return { included, excludedCount: accounts.length - included.length };
}

/**
 * Separa os lançamentos que entram nos agregados de gasto (I-2, I-3, G-2, G-3)
 * dos que ficam de fora pela moeda da conta.
 *
 * Somar centavos de moedas diferentes sem cotação produz um número falso, então
 * a regra é a mesma do saldo consolidado. `accountsInOtherCurrency` conta cada
 * conta deixada de fora uma vez, para a tela dizer quantas são (L-4).
 */
export function splitTransactionsByReferenceCurrency<T extends { accountId: string; currency: string }>(
  rows: readonly T[],
  reference: string = REFERENCE_CURRENCY,
): { included: T[]; accountsInOtherCurrency: number } {
  const included: T[] = [];
  const excluded = new Set<string>();
  for (const row of rows) {
    if (row.currency === reference) included.push(row);
    else excluded.add(row.accountId);
  }
  return { included, accountsInOtherCurrency: excluded.size };
}

export type ConsolidatedBalance = {
  cents: bigint;
  /** Contas cujo saldo é conhecido e entrou na soma. */
  knownAccounts: number;
  /** Contas sem nenhum snapshot: o saldo é desconhecido, e desconhecido não é zero. */
  unknownAccounts: number;
  /** Data do saldo informado mais antigo que entrou na soma (R-26), ou `null` sem nenhum. */
  referenceDate: Date | null;
};

/**
 * Saldo consolidado: último snapshot de cada conta mais os lançamentos
 * posteriores a ele.
 *
 * Somar apenas o snapshot ignora tudo que aconteceu depois (D-12). Tratar conta
 * sem snapshot como zero afirma que ela está zerada (D-13); aqui ela é contada
 * à parte para que a interface possa dizer que o número está incompleto.
 */
export function consolidatedBalance(
  accounts: AccountBalanceInput[],
  transactions: TransactionInput[],
): ConsolidatedBalance {
  let cents = 0n;
  let knownAccounts = 0;
  let unknownAccounts = 0;
  let referenceDate: Date | null = null;

  for (const account of accounts) {
    if (!account.snapshot) {
      unknownAccounts += 1;
      continue;
    }

    knownAccounts += 1;
    cents += account.snapshot.balanceCents;
    if (!referenceDate || account.snapshot.capturedAt < referenceDate) referenceDate = account.snapshot.capturedAt;

    for (const transaction of transactions) {
      if (transaction.accountId !== account.accountId) continue;
      if (!isSettled(transaction)) continue;
      if (transaction.occurredOn <= account.snapshot.capturedAt) continue;
      cents += transaction.amountCents;
    }
  }

  return { cents, knownAccounts, unknownAccounts, referenceDate };
}

/** Despesa do período, como magnitude positiva. Exclui pendentes e transferências. */
export function expensesCents(transactions: TransactionInput[]): bigint {
  let total = 0n;
  for (const transaction of transactions) {
    if (!isSettled(transaction) || isTransfer(transaction)) continue;
    if (transaction.amountCents < 0n) total += -transaction.amountCents;
  }
  return total;
}

/** Receita do período. Exclui pendentes e transferências. */
export function incomeCents(transactions: TransactionInput[]): bigint {
  let total = 0n;
  for (const transaction of transactions) {
    if (!isSettled(transaction) || isTransfer(transaction)) continue;
    if (transaction.amountCents > 0n) total += transaction.amountCents;
  }
  return total;
}

/**
 * Média diária do período.
 *
 * O divisor é o número de dias decorridos, não o de dias com lançamento: um fim
 * de semana sem gasto faz parte do ritmo e não pode inflar a média.
 */
export function dailyAverageCents(expenseTotalCents: bigint, elapsedDays: number): bigint {
  if (!Number.isInteger(elapsedDays) || elapsedDays < 1) {
    throw new RangeError('O período precisa ter ao menos um dia decorrido.');
  }
  return divideRoundHalfUp(expenseTotalCents, BigInt(elapsedDays));
}

/**
 * Variação percentual contra uma base, com duas casas.
 *
 * Devolve `null` quando não existe base de comparação. Sem base, qualquer número
 * exibido seria inventado — inclusive "0%" (docs/PRODUCT.md, R-4).
 */
export function percentChange(currentCents: bigint, previousCents: bigint): number | null {
  if (previousCents <= 0n) return null;
  return Number(divideRoundHalfUp((currentCents - previousCents) * 10_000n, previousCents)) / 100;
}

/**
 * Total comprometido: obrigações abertas com vencimento dentro do período.
 *
 * Só `open` é descontado. Obrigação paga ou cancelada que continuasse sendo
 * subtraída deixaria o veredito permanentemente pessimista (docs/PRODUCT.md, L-1).
 */
export function committedCents(obligations: ObligationInput[], periodEnd: Date): bigint {
  let total = 0n;
  for (const obligation of obligations) {
    if (obligation.status !== 'open') continue;
    if (obligation.dueDate > periodEnd) continue;
    total += obligation.amountCents;
  }
  return total;
}

export type CardStatementInput = {
  dueDate: Date;
  totalCents: bigint;
  /** Soma dos pagamentos já conciliados com lançamentos da conta. */
  paidCents: bigint;
  /** open | paid | cancelled */
  status: string;
  isEstimated: boolean;
};

/**
 * Faturas de cartão como obrigações do período (Stage 8).
 *
 * O segundo termo do Saldo Livre de Risco previsto em docs/PRODUCT.md, V: cada
 * fatura em aberto pesa pelo que **ainda falta pagar** (total menos pagamentos
 * conciliados), no vencimento dela. Fatura paga, cancelada ou quitada por
 * pagamentos parciais não pesa: descontá-la de novo contaria duas vezes o
 * dinheiro que já saiu da conta.
 */
export function cardStatementObligations(statements: CardStatementInput[]): ObligationInput[] {
  const obligations: ObligationInput[] = [];
  for (const statement of statements) {
    if (statement.status !== 'open') continue;
    const outstanding = statement.totalCents - statement.paidCents;
    if (outstanding <= 0n) continue;
    obligations.push({
      amountCents: outstanding,
      dueDate: statement.dueDate,
      status: 'open',
      isEstimated: statement.isEstimated,
    });
  }
  return obligations;
}

/** Fatura que pode cobrir um compromisso ligado ao mesmo cartão. */
export type StatementCoverage = { creditCardId: string; dueDate: Date; status: string };

/**
 * Compromissos que não são a mesma conta de uma fatura já acompanhada.
 *
 * Um compromisso ligado a um cartão (`creditCardId`) representa a fatura desse
 * cartão. Quando o mesmo cartão tem fatura não cancelada com vencimento no
 * mesmo mês, a fatura é a fonte do valor (conhece total e pagamentos
 * conciliados) e o compromisso sai do comprometido; sem isso a mesma conta
 * seria descontada duas vezes (docs/PRODUCT.md, V). Fatura paga também cobre:
 * a conta já saiu do saldo. Compromisso sem ligação nunca é removido: a regra
 * não adivinha pela descrição nem pelo valor.
 */
export function withoutBillsCoveredByStatements<T extends { creditCardId?: string | null; dueDate: Date }>(
  obligations: T[],
  statements: StatementCoverage[],
): T[] {
  const covered = new Set(
    statements
      .filter((statement) => statement.status !== 'cancelled')
      .map((statement) => `${statement.creditCardId}:${monthKey(statement.dueDate)}`),
  );
  return obligations.filter(
    (obligation) => !obligation.creditCardId || !covered.has(`${obligation.creditCardId}:${monthKey(obligation.dueDate)}`),
  );
}

export type CommittedSummary = { cents: bigint; count: number; estimatedCount: number };

/**
 * Total comprometido com a contagem de obrigações e de estimativas.
 *
 * O veredito precisa dizer quando parte do valor descontado é aproximada
 * (docs/PRODUCT.md, L-1): o número continua certo, mas a pessoa sabe o quanto confiar.
 */
export function committedSummary(obligations: ObligationInput[], periodEnd: Date): CommittedSummary {
  const counted = obligations.filter((obligation) => obligation.status === 'open' && obligation.dueDate <= periodEnd);
  return {
    cents: committedCents(counted, periodEnd),
    count: counted.length,
    estimatedCount: counted.filter((obligation) => obligation.isEstimated).length,
  };
}

/**
 * Saldo Livre de Risco: o que sobra depois de tudo que já tem dono no período.
 *
 * Renda futura prevista não entra, de propósito: previsão de entrada não é
 * dinheiro disponível (docs/ARCHITECTURE.md).
 */
export function riskFreeBalanceCents(balanceCents: bigint, committedTotalCents: bigint): bigint {
  return balanceCents - committedTotalCents;
}

export type CategorySlice = {
  /** `null` representa lançamento sem categoria: aparece na tela, nunca é descartado. */
  categoryId: string | null;
  name: string;
  cents: bigint;
};

/**
 * Gastos por categoria, do maior para o menor.
 *
 * Lançamento sem categoria vira um grupo próprio em vez de sumir: omiti-lo faria
 * a soma das barras divergir do total de gastos sem que ninguém percebesse.
 * A cauda além de `limit` é somada em "Outros" (docs/PRODUCT.md, G-2).
 */
export function categoryBreakdown(
  transactions: TransactionInput[],
  categoryNames: Map<string, string>,
  limit = 7,
): { slices: CategorySlice[]; totalCents: bigint } {
  const totals = new Map<string | null, bigint>();
  let totalCents = 0n;

  for (const transaction of transactions) {
    if (!isSettled(transaction) || isTransfer(transaction)) continue;
    if (transaction.amountCents >= 0n) continue;
    const magnitude = -transaction.amountCents;
    // Categoria que não existe mais conta como "sem categoria": tratá-la à
    // parte criava uma segunda fatia com o mesmo nome.
    const key = transaction.categoryId !== null && categoryNames.has(transaction.categoryId) ? transaction.categoryId : null;
    totals.set(key, (totals.get(key) ?? 0n) + magnitude);
    totalCents += magnitude;
  }

  const ordered = [...totals.entries()]
    .map(([categoryId, cents]) => ({
      categoryId,
      name: categoryId === null ? 'Sem categoria' : (categoryNames.get(categoryId) as string),
      cents,
    }))
    .sort((left, right) => (right.cents > left.cents ? 1 : right.cents < left.cents ? -1 : 0));

  if (ordered.length <= limit) return { slices: ordered, totalCents };

  // O grupo sem categoria nunca é dobrado em "Outros": ele é o convite à
  // conciliação e some da vista justamente quando é pequeno demais para
  // aparecer sozinho no ranking.
  const uncategorized = ordered.find((slice) => slice.categoryId === null);
  const rankable = ordered.filter((slice) => slice !== uncategorized);

  const head = rankable.slice(0, uncategorized ? limit - 1 : limit);
  const tailCents = rankable.slice(head.length).reduce((sum, slice) => sum + slice.cents, 0n);

  const slices = [...head];
  if (uncategorized) slices.push(uncategorized);
  if (tailCents > 0n) slices.push({ categoryId: null, name: 'Outros', cents: tailCents });

  return { slices, totalCents };
}

export type PeriodRange = { start: Date; end: Date; elapsedDays: number };

/** Início do dia civil local. */
const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);

/** Último instante do dia civil local. */
const endOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);

/** Do dia 1 até o fim do dia de referência. */
export function monthToDate(reference: Date): PeriodRange {
  const start = new Date(reference.getFullYear(), reference.getMonth(), 1, 0, 0, 0, 0);
  return { start, end: endOfDay(reference), elapsedDays: reference.getDate() };
}

/**
 * Mesmo intervalo de dias do mês anterior.
 *
 * Comparar doze dias contra um mês inteiro produziria uma queda falsa em todo
 * início de mês. Meses mais curtos são truncados no último dia existente.
 */
export function previousMonthToDate(reference: Date): PeriodRange {
  const start = new Date(reference.getFullYear(), reference.getMonth() - 1, 1, 0, 0, 0, 0);
  const lastDayOfPreviousMonth = new Date(reference.getFullYear(), reference.getMonth(), 0).getDate();
  const day = Math.min(reference.getDate(), lastDayOfPreviousMonth);
  const end = endOfDay(new Date(start.getFullYear(), start.getMonth(), day));
  return { start, end, elapsedDays: day };
}

/** Fim do mês civil de referência: o horizonte padrão do Saldo Livre de Risco. */
export function endOfMonth(reference: Date): Date {
  return endOfDay(new Date(reference.getFullYear(), reference.getMonth() + 1, 0));
}

export { startOfDay };

/* ── G-1: projeção de caixa do período ──────────────────────────── */

export type ProjectionPoint = {
  /** Dia civil projetado, em ISO `AAAA-MM-DD`. */
  day: string;
  /** Saldo projetado ao fim daquele dia. */
  balanceCents: bigint;
  /** Quanto venceu exatamente naquele dia. Cada degrau da linha. */
  dueCents: bigint;
};

export type CashProjection = {
  points: ProjectionPoint[];
  /** Primeiro dia em que o saldo projetado fica negativo, se houver. */
  shortfallDay: string | null;
  endingBalanceCents: bigint;
};

/** Chave `AAAA-MM-DD` do dia civil local. */
function dayKey(date: Date): string {
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Projeção de caixa: o único elemento do painel que olha para frente.
 *
 * Parte do saldo consolidado e desconta cada obrigação aberta no dia em que ela
 * vence. Responde "o dinheiro dura até o fim do período?".
 *
 * **Renda futura prevista não entra, de propósito.** Incorporá-la deixaria de
 * ser Saldo Livre de Risco e viraria previsão — que é outra coisa e exigiria
 * outro nome na tela (docs/PRODUCT.md, G-1).
 */
export function cashProjection(
  balanceCents: bigint,
  obligations: ObligationInput[],
  from: Date,
  to: Date,
): CashProjection {
  const due = new Map<string, bigint>();
  for (const obligation of obligations) {
    if (obligation.status !== 'open') continue;
    if (obligation.dueDate > to) continue;
    // Obrigação já vencida antes da janela pesa no primeiro dia: ela continua
    // devendo, e escondê-la deixaria a projeção otimista.
    const anchor = obligation.dueDate < from ? from : obligation.dueDate;
    const key = dayKey(anchor);
    due.set(key, (due.get(key) ?? 0n) + obligation.amountCents);
  }

  const points: ProjectionPoint[] = [];
  let running = balanceCents;
  let shortfallDay: string | null = null;

  const cursor = startOfDay(from);
  const last = startOfDay(to);

  // Teto defensivo: um período absurdo não pode gerar uma série infinita.
  for (let guard = 0; cursor <= last && guard < 400; guard += 1) {
    const key = dayKey(cursor);
    const dueCents = due.get(key) ?? 0n;
    running -= dueCents;
    if (shortfallDay === null && running < 0n) shortfallDay = key;
    points.push({ day: key, balanceCents: running, dueCents });
    cursor.setDate(cursor.getDate() + 1);
  }

  return { points, shortfallDay, endingBalanceCents: running };
}

/* ── G-3: entradas e saídas por mês ─────────────────────────────── */

export type CoverageRange = { start: Date; end: Date };

export type MonthlyFlow = {
  /** Mês civil em ISO `AAAA-MM`. */
  month: string;
  incomeCents: bigint;
  expenseCents: bigint;
  netCents: bigint;
  /** `full` quando o mês inteiro tem extrato; `partial` quando só parte dele. */
  coverage: 'full' | 'partial';
};

const monthKey = (date: Date) => `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}`;

/**
 * Classifica a cobertura de um mês pelos períodos de extrato importados.
 *
 * É o que distingue "mês sem movimento" de "mês sem extrato" — a distinção que
 * `ImportBatch.periodStart`/`periodEnd` passaram a permitir (lacuna L-2).
 */
function coverageOf(year: number, month: number, ranges: CoverageRange[]): 'full' | 'partial' | 'none' {
  const first = new Date(year, month, 1);
  const last = endOfDay(new Date(year, month + 1, 0));

  const overlapping = ranges.filter((range) => range.start <= last && range.end >= first);
  if (overlapping.length === 0) return 'none';

  // Cobertura completa exige que os intervalos, juntos, alcancem as duas pontas
  // do mês. Um extrato que cobre só a primeira quinzena faria o mês parecer de
  // gasto baixo, e é por isso que `partial` não pode virar `full`.
  const earliest = overlapping.reduce((min, range) => (range.start < min ? range.start : min), overlapping[0].start);
  const latest = overlapping.reduce((max, range) => (range.end > max ? range.end : max), overlapping[0].end);
  return earliest <= first && latest >= last ? 'full' : 'partial';
}

/**
 * Entradas e saídas por mês, apenas onde existe extrato.
 *
 * Um mês sem extrato **não é devolvido**. Renderizá-lo como barra vazia seria
 * afirmar que a pessoa não movimentou dinheiro, quando a verdade é que não
 * sabemos — a mesma mentira do defeito D-2, distribuída ao longo do eixo do
 * tempo (docs/PRODUCT.md, G-3).
 */
export function monthlyCashFlow(
  transactions: TransactionInput[],
  coverage: CoverageRange[],
): MonthlyFlow[] {
  const buckets = new Map<string, { income: bigint; expense: bigint; year: number; month: number }>();

  for (const transaction of transactions) {
    if (!isSettled(transaction) || isTransfer(transaction)) continue;
    const key = monthKey(transaction.occurredOn);
    const bucket = buckets.get(key) ?? {
      income: 0n,
      expense: 0n,
      year: transaction.occurredOn.getFullYear(),
      month: transaction.occurredOn.getMonth(),
    };
    if (transaction.amountCents > 0n) bucket.income += transaction.amountCents;
    else bucket.expense += -transaction.amountCents;
    buckets.set(key, bucket);
  }

  // Meses cobertos por extrato mas sem nenhum lançamento são legítimos e entram
  // com zero: aí o zero é um fato, não uma lacuna.
  for (const range of coverage) {
    const cursor = new Date(range.start.getFullYear(), range.start.getMonth(), 1);
    const limit = new Date(range.end.getFullYear(), range.end.getMonth(), 1);
    for (let guard = 0; cursor <= limit && guard < 240; guard += 1) {
      const key = monthKey(cursor);
      if (!buckets.has(key)) {
        buckets.set(key, { income: 0n, expense: 0n, year: cursor.getFullYear(), month: cursor.getMonth() });
      }
      cursor.setMonth(cursor.getMonth() + 1);
    }
  }

  const months: MonthlyFlow[] = [];
  for (const [key, bucket] of buckets) {
    const status = coverageOf(bucket.year, bucket.month, coverage);
    if (status === 'none') continue;
    months.push({
      month: key,
      incomeCents: bucket.income,
      expenseCents: bucket.expense,
      netCents: bucket.income - bucket.expense,
      coverage: status,
    });
  }

  return months.sort((left, right) => (left.month < right.month ? -1 : left.month > right.month ? 1 : 0));
}
