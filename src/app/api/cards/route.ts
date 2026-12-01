import { db } from '@/server/db';
import { fail, guardWithProfile, isDenied, ok, prismaFailure, readJson } from '@/server/http';
import { prismaErrorKind } from '@/server/prisma-errors';
import { cardCreateSchema, listCards } from '@/server/card-store';

/* Cartões de crédito do perfil local (Stage 8, docs/PRODUCT.md).

   Nenhum número de cartão, CVV, senha ou credencial é aceito: um apelido e, se
   a pessoa quiser, os quatro últimos dígitos para distinguir cartões.

   O cadastro é idempotente: o formulário manda uma `idempotencyKey` por envio,
   gravada com unicidade por perfil. O mesmo envio repetido (clique duplo,
   reenvio depois de falha de rede) devolve o cartão já criado em vez de 409. */

export async function GET(request: Request) {
  const guarded = await guardWithProfile(request);
  if (isDenied(guarded)) return guarded.response;

  return ok({ hasProfile: true, cards: await listCards(guarded.profileId, new Date()) });
}

export async function POST(request: Request) {
  const guarded = await guardWithProfile(request);
  if (isDenied(guarded)) return guarded.response;

  const parsed = cardCreateSchema.safeParse(await readJson(request));
  if (!parsed.success) return fail('INVALID_CARD', 'Os dados do cartão são inválidos.', 400);

  const { profileId } = guarded;
  const input = parsed.data;

  const replay = () =>
    db.creditCard.findFirst({ where: { profileId, idempotencyKey: input.idempotencyKey }, select: { id: true, name: true } });
  const previous = await replay();
  if (previous) return ok({ card: previous, replayed: true });

  let institutionId: string | null = null;
  if (input.institutionId) {
    const institution = await db.institution.findFirst({
      where: { id: input.institutionId, profileId },
      select: { id: true },
    });
    if (!institution) return fail('INSTITUTION_NOT_FOUND', 'A instituição informada não existe.', 404);
    institutionId = institution.id;
  }

  if (input.paymentAccountId) {
    const account = await db.account.findFirst({
      where: { id: input.paymentAccountId, profileId },
      select: { id: true },
    });
    if (!account) return fail('ACCOUNT_NOT_FOUND', 'A conta informada não existe.', 404);
  }

  try {
    const card = await db.$transaction(async (tx) => {
      if (!institutionId && input.institutionName) {
        const existing = await tx.institution.findFirst({
          where: { profileId, name: input.institutionName },
          select: { id: true },
        });
        institutionId =
          existing?.id ??
          (await tx.institution.create({ data: { profileId, name: input.institutionName }, select: { id: true } })).id;
      }

      return tx.creditCard.create({
        data: {
          profileId,
          institutionId,
          paymentAccountId: input.paymentAccountId ?? null,
          name: input.name,
          lastFourDigits: input.lastFourDigits ?? null,
          closingDay: input.closingDay ?? null,
          dueDay: input.dueDay,
          limitCents: input.limitCents ?? null,
          annualFeeCents: input.annualFeeCents ?? null,
          feeWaiverSpendCents: input.feeWaiverSpendCents ?? null,
          feeWaiverPeriod: input.feeWaiverPeriod ?? null,
          idempotencyKey: input.idempotencyKey,
        },
        select: { id: true, name: true },
      });
    });
    return ok({ card, replayed: false }, 201);
  } catch (error) {
    // Dois envios simultâneos com a mesma chave: o segundo devolve o primeiro.
    if (prismaErrorKind(error) === 'conflict') {
      const winner = await replay();
      if (winner) return ok({ card: winner, replayed: true });
    }
    // Apelido único por perfil, com outra chave: é outro cadastro com o mesmo nome.
    return prismaFailure(error, {
      conflict: { code: 'CARD_ALREADY_EXISTS', message: 'Já existe um cartão com esse apelido. Escolha outro apelido.' },
    });
  }
}
