import { NextResponse } from 'next/server';
import { consumeActionCode } from '@/server/action-codes';
import { readSessionToken } from '@/server/vault/session';
import { fail } from '@/server/http';
import { db } from '@/server/db';
import { getLocalProfileId } from '@/server/profile';
import { categoryBreakdown, monthToDate } from '@/server/dashboard-metrics';
import { loadSpendingTransactions } from '@/server/dashboard-queries';

const path = '/api/dashboard/categories';

export async function GET(request: Request) {
  if (!consumeActionCode(request.headers.get('X-Action-Code'), 'GET', path, readSessionToken(request))) {
    return fail('INVALID_ACTION_CODE', 'A ação não pôde ser validada.', 403);
  }

  const profileId = await getLocalProfileId();
  const headers = { 'Cache-Control': 'no-store' };
  if (!profileId) return NextResponse.json({ hasProfile: false }, { headers });

  const period = monthToDate(new Date());

  const [spending, categories] = await Promise.all([
    // Só a moeda de referência, como o saldo e os gastos do mês (L-4).
    loadSpendingTransactions(profileId, period),
    db.category.findMany({ where: { profileId }, select: { id: true, name: true } }),
  ]);

  const { slices, totalCents } = categoryBreakdown(
    spending.transactions,
    new Map(categories.map((category) => [category.id, category.name])),
  );

  return NextResponse.json(
    {
      hasProfile: true,
      period: { start: period.start.toISOString(), end: period.end.toISOString() },
      totalCents: totalCents.toString(),
      // A soma das fatias é sempre igual ao total: "Sem categoria" é uma fatia,
      // não um descarte (docs/PRODUCT.md, G-2).
      slices: slices.map((slice) => ({ name: slice.name, cents: slice.cents.toString() })),
      accountsInOtherCurrency: spending.accountsInOtherCurrency,
    },
    { headers },
  );
}
