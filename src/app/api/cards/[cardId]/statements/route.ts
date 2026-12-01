import { db } from '@/server/db';
import { fail, guardWithProfile, isDenied, ok, prismaFailure, readJson } from '@/server/http';
import { prismaErrorKind } from '@/server/prisma-errors';
import { cardStatementEvent, statementCreateSchema } from '@/server/card-store';

/* Nova fatura de um cartão.

   Idempotente em dois níveis. A `idempotencyKey` do formulário devolve a
   fatura já criada quando o mesmo envio chega de novo (clique duplo, reenvio
   depois de falha de rede). E uma fatura por vencimento
   (`@@unique([creditCardId, dueDate])`): outro envio para o mesmo vencimento
   responde 409 em vez de criar uma segunda fatura que seria descontada duas
   vezes do Saldo Livre de Risco. A criação e o evento da linha do tempo são
   gravados na mesma transação. */

type Context = { params: Promise<{ cardId: string }> };

export async function POST(request: Request, context: Context) {
  const guarded = await guardWithProfile(request);
  if (isDenied(guarded)) return guarded.response;

  const { cardId } = await context.params;
  const parsed = statementCreateSchema.safeParse(await readJson(request));
  if (!parsed.success) return fail('INVALID_STATEMENT', 'Os dados da fatura são inválidos.', 400);
  const input = parsed.data;
  const { profileId } = guarded;

  const card = await db.creditCard.findFirst({ where: { id: cardId, profileId }, select: { id: true } });
  if (!card) return fail('CARD_NOT_FOUND', 'O cartão informado não existe.', 404);

  const replay = () =>
    db.cardStatement.findFirst({
      where: { profileId, creditCardId: card.id, idempotencyKey: input.idempotencyKey },
      select: { id: true },
    });
  const previous = await replay();
  if (previous) return ok({ statement: previous, replayed: true });

  try {
    const statement = await db.$transaction(async (tx) => {
      const created = await tx.cardStatement.create({
        data: {
          profileId,
          creditCardId: card.id,
          periodStart: input.periodStart ?? null,
          closingDate: input.closingDate,
          dueDate: input.dueDate,
          totalCents: input.totalCents,
          isEstimated: input.isEstimated,
          idempotencyKey: input.idempotencyKey,
        },
        select: { id: true },
      });
      await tx.timelineEvent.create({
        data: cardStatementEvent(profileId, 'Fatura de cartão cadastrada', 'Uma fatura de cartão foi cadastrada.'),
      });
      return created;
    });
    return ok({ statement, replayed: false }, 201);
  } catch (error) {
    if (prismaErrorKind(error) === 'conflict') {
      const winner = await replay();
      if (winner) return ok({ statement: winner, replayed: true });
    }
    return prismaFailure(error, {
      conflict: {
        code: 'STATEMENT_ALREADY_EXISTS',
        message: 'Este cartão já tem uma fatura com esse vencimento. Abra a fatura existente para alterá-la.',
      },
    });
  }
}
