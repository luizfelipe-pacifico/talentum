import { db } from '@/server/db';
import { fail, guardWithProfile, isDenied, ok, prismaFailure, readJson } from '@/server/http';
import { prismaErrorKind } from '@/server/prisma-errors';
import { benefitCreateSchema, checkEarnRule } from '@/server/card-store';

/* Novo programa de benefício do cartão: cashback, pontos ou milhas, com a
   regra de acúmulo opcional que alimenta a estimativa da fatura.

   Idempotente: a `idempotencyKey` do formulário devolve o programa já criado
   quando o mesmo envio chega de novo. Um registro por programa
   (`@@unique([creditCardId, kind, programName])`): outro envio para o mesmo
   programa responde 409 em vez de duplicar o saldo. */

type Context = { params: Promise<{ cardId: string }> };

export async function POST(request: Request, context: Context) {
  const guarded = await guardWithProfile(request);
  if (isDenied(guarded)) return guarded.response;

  const { cardId } = await context.params;
  const parsed = benefitCreateSchema.safeParse(await readJson(request));
  if (!parsed.success) return fail('INVALID_BENEFIT', 'Os dados do benefício são inválidos.', 400);
  const input = parsed.data;
  const { profileId } = guarded;

  if (input.expiringBalance != null && input.expiringBalance > input.balance) {
    return fail('INVALID_BENEFIT', 'O saldo que expira não pode passar do saldo total.', 400);
  }
  const checked = checkEarnRule(input.kind, {
    earnRate: input.earnRate ?? null,
    earnCurrency: input.earnCurrency ?? null,
    earnUsdRateCents: input.earnUsdRateCents ?? null,
  });
  if ('problem' in checked) return fail('INVALID_BENEFIT', checked.problem, 400);

  const card = await db.creditCard.findFirst({ where: { id: cardId, profileId }, select: { id: true } });
  if (!card) return fail('CARD_NOT_FOUND', 'O cartão informado não existe.', 404);

  const replay = () =>
    db.cardBenefit.findFirst({
      where: { profileId, creditCardId: card.id, idempotencyKey: input.idempotencyKey },
      select: { id: true },
    });
  const previous = await replay();
  if (previous) return ok({ benefit: previous, replayed: true });

  try {
    const benefit = await db.cardBenefit.create({
      data: {
        profileId,
        creditCardId: card.id,
        kind: input.kind,
        programName: input.programName,
        balance: input.balance,
        expiringBalance: input.expiringBalance ?? null,
        expiresOn: input.expiresOn ?? null,
        ...checked.rule,
        idempotencyKey: input.idempotencyKey,
      },
      select: { id: true },
    });
    return ok({ benefit, replayed: false }, 201);
  } catch (error) {
    if (prismaErrorKind(error) === 'conflict') {
      const winner = await replay();
      if (winner) return ok({ benefit: winner, replayed: true });
    }
    return prismaFailure(error, {
      conflict: { code: 'BENEFIT_ALREADY_EXISTS', message: 'Este cartão já tem esse programa cadastrado.' },
    });
  }
}
