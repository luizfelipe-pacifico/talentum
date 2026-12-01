import { db } from '@/server/db';
import { fail, guardWithProfile, isDenied, ok, prismaFailure, readJson } from '@/server/http';
import { type BENEFIT_KINDS, benefitPatchSchema, checkEarnRule } from '@/server/card-store';

/* Um programa de benefício: atualizar saldo, expiração e regra de acúmulo, ou remover. */

type Context = { params: Promise<{ benefitId: string }> };

export async function PATCH(request: Request, context: Context) {
  const guarded = await guardWithProfile(request);
  if (isDenied(guarded)) return guarded.response;

  const { benefitId } = await context.params;
  const parsed = benefitPatchSchema.safeParse(await readJson(request));
  if (!parsed.success) return fail('INVALID_BENEFIT', 'Os dados do benefício são inválidos.', 400);
  const input = parsed.data;

  const benefit = await db.cardBenefit.findFirst({
    where: { id: benefitId, profileId: guarded.profileId },
    select: {
      id: true,
      kind: true,
      balance: true,
      expiringBalance: true,
      earnRate: true,
      earnCurrency: true,
      earnUsdRateCents: true,
    },
  });
  if (!benefit) return fail('BENEFIT_NOT_FOUND', 'O benefício informado não existe.', 404);

  const balance = input.balance ?? benefit.balance;
  const expiring = input.expiringBalance !== undefined ? input.expiringBalance : benefit.expiringBalance;
  if (expiring !== null && expiring > balance) {
    return fail('INVALID_BENEFIT', 'O saldo que expira não pode passar do saldo total.', 400);
  }

  // A regra é validada inteira, com o que já está gravado e o que mudou.
  const touchesRule = input.earnRate !== undefined || input.earnCurrency !== undefined || input.earnUsdRateCents !== undefined;
  const { earnRate, earnCurrency, earnUsdRateCents, ...rest } = input;
  let rule = {};
  if (touchesRule) {
    const checked = checkEarnRule(benefit.kind as (typeof BENEFIT_KINDS)[number], {
      earnRate: earnRate !== undefined ? earnRate : benefit.earnRate,
      earnCurrency: earnCurrency !== undefined ? earnCurrency : (benefit.earnCurrency as 'BRL' | 'USD' | null),
      earnUsdRateCents: earnUsdRateCents !== undefined ? earnUsdRateCents : benefit.earnUsdRateCents,
    });
    if ('problem' in checked) return fail('INVALID_BENEFIT', checked.problem, 400);
    rule = checked.rule;
  }

  try {
    await db.cardBenefit.update({ where: { id: benefit.id, profileId: guarded.profileId }, data: { ...rest, ...rule } });
    return ok({ updated: true });
  } catch (error) {
    return prismaFailure(error, {
      conflict: { code: 'BENEFIT_ALREADY_EXISTS', message: 'Este cartão já tem esse programa cadastrado.' },
      notFound: { code: 'BENEFIT_NOT_FOUND', message: 'O benefício informado não existe.' },
    });
  }
}

export async function DELETE(request: Request, context: Context) {
  const guarded = await guardWithProfile(request);
  if (isDenied(guarded)) return guarded.response;

  const { benefitId } = await context.params;
  // `deleteMany` escopado por perfil: repetir a remoção responde 404, sem erro interno.
  const removed = await db.cardBenefit.deleteMany({ where: { id: benefitId, profileId: guarded.profileId } });
  if (removed.count === 0) return fail('BENEFIT_NOT_FOUND', 'O benefício informado não existe.', 404);
  return ok({ deleted: true });
}
