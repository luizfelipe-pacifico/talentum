import { z } from 'zod';
import { db } from '@/server/db';
import { fail, guardWithProfile, isDenied, ok, readJson } from '@/server/http';

/* Saldos informados de uma conta.

   Feature 2 de docs/PRODUCT.md. Um saldo é sempre um fato datado: o painel
   soma o snapshot mais recente com os lançamentos posteriores a ele
   (docs/PRODUCT.md, I-1), então gravar sem data de referência tornaria o
   cálculo indeterminado. */

type Context = { params: Promise<{ accountId: string }> };

const createSchema = z.object({
  /** Centavos inteiros como string. Pode ser negativo — conta fica no vermelho. */
  balanceCents: z.string().regex(/^-?\d{1,18}$/),
  capturedAt: z.string().datetime().optional(),
});

async function ownedAccount(profileId: string, accountId: string) {
  return db.account.findFirst({ where: { id: accountId, profileId }, select: { id: true } });
}

export async function GET(request: Request, context: Context) {
  const guarded = await guardWithProfile(request);
  if (isDenied(guarded)) return guarded.response;

  const { accountId } = await context.params;
  const account = await ownedAccount(guarded.profileId, accountId);
  if (!account) return fail('ACCOUNT_NOT_FOUND', 'A conta informada não existe.', 404);

  const snapshots = await db.balanceSnapshot.findMany({
    where: { accountId: account.id, account: { profileId: guarded.profileId } },
    orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }],
    take: 60,
    select: { id: true, balanceCents: true, capturedAt: true, source: true, createdAt: true },
  });

  return ok({
    hasProfile: true,
    snapshots: snapshots.map((snapshot) => ({
      id: snapshot.id,
      balanceCents: snapshot.balanceCents.toString(),
      capturedAt: snapshot.capturedAt.toISOString(),
      createdAt: snapshot.createdAt.toISOString(),
      // `BANK_REPORTED` veio de extrato importado; `USER_DECLARED` foi digitado
      // pela pessoa (docs/PRODUCT.md, L-3).
      source: snapshot.source,
    })),
  });
}

export async function POST(request: Request, context: Context) {
  const guarded = await guardWithProfile(request);
  if (isDenied(guarded)) return guarded.response;

  const { accountId } = await context.params;
  const account = await ownedAccount(guarded.profileId, accountId);
  if (!account) return fail('ACCOUNT_NOT_FOUND', 'A conta informada não existe.', 404);

  const parsed = createSchema.safeParse(await readJson(request));
  if (!parsed.success) return fail('INVALID_BALANCE', 'O saldo informado é inválido.', 400);

  const snapshot = await db.balanceSnapshot.create({
    data: {
      accountId: account.id,
      balanceCents: BigInt(parsed.data.balanceCents),
      capturedAt: parsed.data.capturedAt ? new Date(parsed.data.capturedAt) : new Date(),
      // Sem lote: este saldo foi digitado pela pessoa, e a reversão de
      // importação não o apaga. A origem nunca vem do cliente: quem digita
      // não pode declarar que o número veio do banco (docs/PRODUCT.md, L-3).
      importBatchId: null,
      source: 'USER_DECLARED',
    },
    select: { id: true, balanceCents: true, capturedAt: true, source: true },
  });

  return ok(
    {
      snapshot: {
        id: snapshot.id,
        balanceCents: snapshot.balanceCents.toString(),
        capturedAt: snapshot.capturedAt.toISOString(),
        source: snapshot.source,
      },
    },
    201,
  );
}
