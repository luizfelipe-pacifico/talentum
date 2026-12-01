/* Borda de dados dos cartões (Stage 8).

   Esquemas de entrada, leitura escopada por perfil e serialização para as rotas
   de `/api/cards*`, `/api/card-statements*`, `/api/card-benefits*` e
   `/api/card-statement-checks`. As regras de negócio puras ficam em
   `src/server/cards.ts`.

   Toda consulta filtra por `profileId`: um id opaco não é autorização
   (docs/DATABASE.md, §4). Dinheiro viaja como centavos inteiros em string. */

import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '@/server/db';
import {
  availableLimit,
  currentStatementBasis,
  daysUntil,
  estimateEarnings,
  feeWaiverProgress,
  itemsTotalCents,
  nextStatementCycle,
  outstandingCents,
  projectedByMonth,
  projectInstalments,
  spendOfItems,
  statementStatusAfterPayments,
  type EarnRule,
  type ProjectedInstalment,
  type StatementStatus,
} from '@/server/cards';

export { checkEarnRule, type EarnRuleInput } from '@/server/cards';

/* ── Esquemas de entrada ───────────────────────────────────────── */

/** Data civil `AAAA-MM-DD`, validada de verdade (31/02 é recusado). */
export const civilDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .transform((value, context) => {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day, 0, 0, 0, 0);
    if (year < 1980 || year > 2200 || date.getMonth() !== month - 1 || date.getDate() !== day) {
      context.addIssue({ code: 'custom', message: 'data inválida' });
      return z.NEVER;
    }
    return date;
  });

/** Centavos não negativos, até R$ 9.999.999.999.999,99. */
export const positiveCents = z
  .string()
  .regex(/^\d{1,15}$/)
  .transform((value) => BigInt(value));

/** Centavos com sinal, diferentes de zero. */
export const signedCents = z
  .string()
  .regex(/^-?\d{1,15}$/)
  .transform((value) => BigInt(value))
  .refine((value) => value !== 0n, 'zero não é lançamento');

const opaqueId = z.string().trim().min(1).max(64);
const day = z.number().int().min(1).max(31);
/** Chave gerada pelo formulário a cada envio: repetir o envio devolve o registro já criado. */
const idempotencyKey = z.string().uuid();

export const cardCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    institutionId: opaqueId.optional(),
    institutionName: z.string().trim().min(1).max(120).optional(),
    paymentAccountId: opaqueId.nullable().optional(),
    // Só os quatro últimos dígitos, e só se a pessoa quiser. Nunca o número.
    lastFourDigits: z.string().regex(/^\d{4}$/).nullable().optional(),
    closingDay: day.nullable().optional(),
    dueDay: day,
    limitCents: positiveCents.nullable().optional(),
    annualFeeCents: positiveCents.nullable().optional(),
    feeWaiverSpendCents: positiveCents.nullable().optional(),
    feeWaiverPeriod: z.enum(['statement', 'year']).nullable().optional(),
    idempotencyKey,
  })
  .refine(
    (value) => (value.feeWaiverSpendCents == null) === (value.feeWaiverPeriod == null),
    'regra de isenção exige valor e período',
  );

export const cardPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    paymentAccountId: opaqueId.nullable().optional(),
    lastFourDigits: z.string().regex(/^\d{4}$/).nullable().optional(),
    closingDay: day.nullable().optional(),
    dueDay: day.optional(),
    limitCents: positiveCents.nullable().optional(),
    annualFeeCents: positiveCents.nullable().optional(),
    feeWaiverSpendCents: positiveCents.nullable().optional(),
    feeWaiverPeriod: z.enum(['statement', 'year']).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'nada a alterar');

export const statementCreateSchema = z
  .object({
    periodStart: civilDate.nullable().optional(),
    closingDate: civilDate,
    dueDate: civilDate,
    totalCents: positiveCents,
    isEstimated: z.boolean().default(false),
    idempotencyKey,
  })
  .refine((value) => value.dueDate >= value.closingDate, 'o vencimento vem depois do fechamento');

export const statementPatchSchema = z
  .object({
    closingDate: civilDate.optional(),
    dueDate: civilDate.optional(),
    totalCents: positiveCents.optional(),
    isEstimated: z.boolean().optional(),
    /** Cancelar ou reabrir. `paid` é consequência dos pagamentos, nunca escolhido à mão. */
    status: z.enum(['open', 'cancelled']).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'nada a alterar');

export const itemCreateSchema = z
  .object({
    occurredOn: civilDate,
    description: z.string().trim().min(1).max(200),
    amountCents: signedCents,
    installmentNumber: z.number().int().min(1).max(120).nullable().optional(),
    installmentCount: z.number().int().min(1).max(120).nullable().optional(),
    /** Chave gerada pelo formulário: reenviar o mesmo formulário não duplica o item. */
    clientKey: z.string().uuid(),
  })
  .refine(
    (value) =>
      value.installmentNumber == null ||
      (value.installmentCount != null && value.installmentNumber <= value.installmentCount),
    'parcela fora do total de parcelas',
  );

export const paymentCreateSchema = z.object({ transactionId: opaqueId });

export const BENEFIT_KINDS = ['cashback', 'points', 'miles'] as const;

/* Regra de acúmulo: cashback em centésimos de ponto percentual (150 = 1,5%);
   pontos e milhas em milésimos por unidade da moeda (2200 = 2,2 por real ou
   por dólar). A cotação do dólar, em centavos de real, só vale para regra em
   dólar. */
const earnRuleFields = {
  earnRate: z.number().int().min(1).max(100_000).nullable().optional(),
  earnCurrency: z.enum(['BRL', 'USD']).nullable().optional(),
  earnUsdRateCents: z
    .string()
    .regex(/^\d{1,7}$/)
    .transform((value) => BigInt(value))
    .refine((value) => value > 0n, 'cotação zero')
    .nullable()
    .optional(),
};

export const benefitCreateSchema = z.object({
  kind: z.enum(BENEFIT_KINDS),
  programName: z.string().trim().min(1).max(80),
  /** Cashback em centavos; pontos e milhas em unidades. */
  balance: positiveCents,
  expiringBalance: positiveCents.nullable().optional(),
  expiresOn: civilDate.nullable().optional(),
  ...earnRuleFields,
  idempotencyKey,
});

export const benefitPatchSchema = z
  .object({
    programName: z.string().trim().min(1).max(80).optional(),
    balance: positiveCents.optional(),
    expiringBalance: positiveCents.nullable().optional(),
    expiresOn: civilDate.nullable().optional(),
    ...earnRuleFields,
  })
  .refine((value) => Object.keys(value).length > 0, 'nada a alterar');

/* ── Utilidades ────────────────────────────────────────────────── */

export const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);
export const cents = (value: bigint | null | undefined) => (value === null || value === undefined ? null : value.toString());

/** Violação de unicidade do Prisma: a escrita repetida já existe. */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/** Registro sumiu entre a leitura e a escrita (corrida com outra aba). */
export function isMissingRecord(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';
}

type Tx = Prisma.TransactionClient;

/**
 * Evento da linha do tempo para faturas de cartão.
 *
 * Redigido como os demais: diz o que aconteceu, sem valor, apelido, data ou
 * descrição de lançamento (docs/SECURITY.md, trilha sem dado sensível).
 */
export function cardStatementEvent(profileId: string, title: string, description: string) {
  return { profileId, kind: 'card_statement', title, description, reversible: false };
}

/**
 * Recalcula a situação da fatura a partir dos pagamentos conciliados.
 *
 * Chamado dentro da mesma transação que criou, removeu um pagamento ou mudou o
 * total: a situação nunca fica para trás do que está gravado.
 */
export async function refreshStatementStatus(tx: Tx, statementId: string): Promise<StatementStatus> {
  const statement = await tx.cardStatement.findUniqueOrThrow({
    where: { id: statementId },
    select: { status: true, totalCents: true, payments: { select: { amountCents: true } } },
  });
  const paid = statement.payments.reduce((total, payment) => total + payment.amountCents, 0n);
  const status = statementStatusAfterPayments(statement.status as StatementStatus, statement.totalCents, paid);
  if (status !== statement.status) {
    await tx.cardStatement.update({ where: { id: statementId }, data: { status } });
  }
  return status;
}

/* ── Parcelas projetadas e limite disponível ───────────────────── */

/** Teto de itens parcelados lidos por consulta: protege a leitura de um banco anômalo. */
const MAX_INSTALMENT_ITEMS = 5000;

/**
 * Parcelas futuras estimadas do perfil (ou de um cartão), a partir dos itens
 * marcados como parcela k de N (`projectInstalments`, docs/PRODUCT.md, Stage 8).
 */
export async function loadInstalmentProjections(
  profileId: string,
  reference: Date,
  creditCardId?: string,
): Promise<ProjectedInstalment[]> {
  const byCard = creditCardId ? { creditCardId } : {};
  const [items, statements] = await Promise.all([
    db.cardStatementItem.findMany({
      where: {
        profileId,
        installmentNumber: { not: null },
        installmentCount: { gt: 1 },
        amountCents: { gt: 0n },
        cardStatement: { status: { not: 'cancelled' }, ...byCard },
      },
      take: MAX_INSTALMENT_ITEMS,
      select: {
        description: true,
        amountCents: true,
        installmentNumber: true,
        installmentCount: true,
        cardStatement: {
          select: { id: true, dueDate: true, creditCardId: true, creditCard: { select: { dueDay: true } } },
        },
      },
    }),
    db.cardStatement.findMany({
      where: { profileId, status: { not: 'cancelled' }, ...byCard },
      select: { creditCardId: true, dueDate: true, status: true },
    }),
  ]);

  return projectInstalments(
    items.flatMap((item) =>
      item.installmentNumber !== null && item.installmentCount !== null
        ? [
            {
              creditCardId: item.cardStatement.creditCardId,
              dueDay: item.cardStatement.creditCard.dueDay,
              statementId: item.cardStatement.id,
              statementDueDate: item.cardStatement.dueDate,
              description: item.description,
              amountCents: item.amountCents,
              installmentNumber: item.installmentNumber,
              installmentCount: item.installmentCount,
            },
          ]
        : [],
    ),
    statements,
    reference,
  );
}

/** O que cada cartão já tem comprometido: faturas em aberto e parcelas projetadas. */
async function loadCardExposure(profileId: string, reference: Date, creditCardId?: string) {
  const byCard = creditCardId ? { creditCardId } : {};
  const [open, projected] = await Promise.all([
    db.cardStatement.findMany({
      where: { profileId, status: 'open', ...byCard },
      select: { creditCardId: true, totalCents: true, payments: { select: { amountCents: true } } },
    }),
    loadInstalmentProjections(profileId, reference, creditCardId),
  ]);
  const openByCard = new Map<string, bigint>();
  for (const statement of open) {
    const paid = statement.payments.reduce((total, payment) => total + payment.amountCents, 0n);
    openByCard.set(
      statement.creditCardId,
      (openByCard.get(statement.creditCardId) ?? 0n) + outstandingCents(statement.totalCents, paid),
    );
  }
  const projectedByCard = new Map<string, bigint>();
  for (const instalment of projected) {
    projectedByCard.set(
      instalment.creditCardId,
      (projectedByCard.get(instalment.creditCardId) ?? 0n) + instalment.amountCents,
    );
  }
  return { openByCard, projectedByCard, projected };
}

function serializeAvailableLimit(limitCents: bigint | null, openCents: bigint, projectedCents: bigint) {
  const limit = availableLimit(limitCents, openCents, projectedCents);
  if (!limit) return null;
  return {
    limitCents: limit.limitCents.toString(),
    usedCents: limit.usedCents.toString(),
    openStatementsCents: limit.openStatementsCents.toString(),
    projectedCents: limit.projectedCents.toString(),
    availableCents: limit.availableCents.toString(),
  };
}

/* ── Leitura ───────────────────────────────────────────────────── */

const statementSelect = {
  id: true,
  periodStart: true,
  closingDate: true,
  dueDate: true,
  totalCents: true,
  isEstimated: true,
  status: true,
  payments: { select: { amountCents: true } },
  items: { select: { amountCents: true } },
} as const;

type StatementRow = Prisma.CardStatementGetPayload<{ select: typeof statementSelect }>;

export function serializeStatementSummary(statement: StatementRow) {
  const paid = statement.payments.reduce((total, payment) => total + payment.amountCents, 0n);
  return {
    id: statement.id,
    periodStart: iso(statement.periodStart),
    closingDate: iso(statement.closingDate),
    dueDate: iso(statement.dueDate),
    totalCents: statement.totalCents.toString(),
    paidCents: paid.toString(),
    outstandingCents:
      statement.status === 'open' ? outstandingCents(statement.totalCents, paid).toString() : '0',
    isEstimated: statement.isEstimated,
    status: statement.status,
    itemCount: statement.items.length,
    itemsTotalCents: itemsTotalCents(statement.items).toString(),
  };
}

const cardSelect = {
  id: true,
  name: true,
  lastFourDigits: true,
  closingDay: true,
  dueDay: true,
  limitCents: true,
  annualFeeCents: true,
  feeWaiverSpendCents: true,
  feeWaiverPeriod: true,
  isActive: true,
  institution: { select: { id: true, name: true } },
  paymentAccount: { select: { id: true, name: true } },
} as const;

type CardRow = Prisma.CreditCardGetPayload<{ select: typeof cardSelect }>;

function serializeCardBase(card: CardRow, reference: Date) {
  const cycle = nextStatementCycle({ closingDay: card.closingDay, dueDay: card.dueDay }, reference);
  return {
    id: card.id,
    name: card.name,
    lastFourDigits: card.lastFourDigits,
    institution: card.institution,
    paymentAccount: card.paymentAccount,
    closingDay: card.closingDay,
    dueDay: card.dueDay,
    limitCents: cents(card.limitCents),
    annualFeeCents: cents(card.annualFeeCents),
    feeWaiver:
      card.feeWaiverSpendCents !== null && card.feeWaiverPeriod
        ? { thresholdCents: card.feeWaiverSpendCents.toString(), period: card.feeWaiverPeriod }
        : null,
    isActive: card.isActive,
    nextCycle: {
      periodStart: iso(cycle.periodStart),
      closingDate: iso(cycle.closingDate),
      dueDate: iso(cycle.dueDate),
      closingIsEstimated: cycle.closingIsEstimated,
    },
  };
}

/** Lista de cartões do perfil, com a fatura em aberto mais próxima de cada um. */
export async function listCards(profileId: string, reference: Date) {
  const exposure = await loadCardExposure(profileId, reference);
  const cards = await db.creditCard.findMany({
    where: { profileId },
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    select: {
      ...cardSelect,
      statements: {
        where: { status: 'open' },
        orderBy: { dueDate: 'asc' },
        take: 1,
        select: statementSelect,
      },
      _count: { select: { statements: true } },
    },
  });

  return cards.map((card) => ({
    ...serializeCardBase(card, reference),
    statementCount: card._count.statements,
    openStatement: card.statements[0] ? serializeStatementSummary(card.statements[0]) : null,
    availableLimit: serializeAvailableLimit(
      card.limitCents,
      exposure.openByCard.get(card.id) ?? 0n,
      exposure.projectedByCard.get(card.id) ?? 0n,
    ),
  }));
}

/** Detalhe do cartão: faturas, benefícios e termômetro de isenção. */
export async function loadCardDetail(profileId: string, cardId: string, reference: Date) {
  const card = await db.creditCard.findFirst({
    where: { id: cardId, profileId },
    select: {
      ...cardSelect,
      statements: { orderBy: { dueDate: 'desc' }, take: 24, select: statementSelect },
      benefits: {
        orderBy: [{ kind: 'asc' }, { programName: 'asc' }],
        select: {
          id: true,
          kind: true,
          programName: true,
          balance: true,
          expiringBalance: true,
          expiresOn: true,
          earnRate: true,
          earnCurrency: true,
          earnUsdRateCents: true,
        },
      },
    },
  });
  if (!card) return null;

  // O gasto de cada fatura é a soma das cobranças; sem itens lançados, o total
  // declarado é a melhor informação disponível.
  const [spendStatements, exposure] = await Promise.all([
    db.cardStatement.findMany({
      where: { profileId, creditCardId: card.id },
      select: { dueDate: true, status: true, totalCents: true, items: { select: { amountCents: true } } },
    }),
    loadCardExposure(profileId, reference, card.id),
  ]);
  const spends = spendStatements.map((statement) => ({
    dueDate: statement.dueDate,
    status: statement.status,
    spendCents: statement.items.length > 0 ? spendOfItems(statement.items) : statement.totalCents,
  }));
  const feeWaiver = feeWaiverProgress(
    card.feeWaiverSpendCents !== null && card.feeWaiverPeriod
      ? { thresholdCents: card.feeWaiverSpendCents, period: card.feeWaiverPeriod as 'statement' | 'year' }
      : null,
    spends,
    reference,
  );
  // "Esta fatura" para a estimativa de benefício: a mesma base do termômetro por fatura.
  const basis = currentStatementBasis(spends);

  return {
    ...serializeCardBase(card, reference),
    statements: card.statements.map(serializeStatementSummary),
    availableLimit: serializeAvailableLimit(
      card.limitCents,
      exposure.openByCard.get(card.id) ?? 0n,
      exposure.projectedByCard.get(card.id) ?? 0n,
    ),
    projectedMonths: projectedByMonth(exposure.projected).map((month) => ({
      dueDate: month.dueDate.toISOString(),
      amountCents: month.amountCents.toString(),
      count: month.count,
    })),
    projectedInstalments: exposure.projected.slice(0, 120).map((instalment) => ({
      description: instalment.description,
      amountCents: instalment.amountCents.toString(),
      installmentNumber: instalment.installmentNumber,
      installmentCount: instalment.installmentCount,
      dueDate: instalment.dueDate.toISOString(),
    })),
    benefits: card.benefits.map((benefit) => {
      const rule: EarnRule | null =
        benefit.earnRate !== null
          ? {
              kind: benefit.kind as EarnRule['kind'],
              earnRate: benefit.earnRate,
              earnCurrency: (benefit.earnCurrency as EarnRule['earnCurrency']) ?? null,
              earnUsdRateCents: benefit.earnUsdRateCents,
            }
          : null;
      const estimate = rule && basis ? estimateEarnings(rule, basis.spendCents) : null;
      return {
        id: benefit.id,
        kind: benefit.kind,
        programName: benefit.programName,
        balance: benefit.balance.toString(),
        expiringBalance: cents(benefit.expiringBalance),
        expiresOn: iso(benefit.expiresOn),
        daysUntilExpiry: daysUntil(benefit.expiresOn, reference),
        earnRule: rule
          ? { rate: rule.earnRate, currency: rule.earnCurrency, usdRateCents: cents(rule.earnUsdRateCents) }
          : null,
        estimate:
          rule && basis
            ? {
                amount: estimate === null ? null : estimate.toString(),
                spendCents: basis.spendCents.toString(),
                basisDueDate: basis.dueDate.toISOString(),
                basisStatus: basis.status,
              }
            : null,
      };
    }),
    feeWaiver: feeWaiver
      ? {
          period: feeWaiver.period,
          thresholdCents: feeWaiver.thresholdCents.toString(),
          spentCents: feeWaiver.spentCents.toString(),
          remainingCents: feeWaiver.remainingCents.toString(),
          percent: feeWaiver.percent,
          met: feeWaiver.met,
          basisDueDate: iso(feeWaiver.basisDueDate),
        }
      : null,
  };
}

/** Fatura do perfil com o cartão, ou `null`. */
export function findStatement(profileId: string, statementId: string) {
  return db.cardStatement.findFirst({
    where: { id: statementId, profileId },
    select: {
      id: true,
      status: true,
      totalCents: true,
      dueDate: true,
      creditCard: { select: { id: true, name: true, paymentAccountId: true } },
    },
  });
}
