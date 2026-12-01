import { NextResponse } from 'next/server';
import { consumeActionCode } from '@/server/action-codes';
import { readSessionToken } from '@/server/vault/session';
import { fail } from '@/server/http';
import { db } from '@/server/db';
import { getLocalProfileId } from '@/server/profile';
import { DUE_SOON_DAYS, localAlerts } from '@/server/alerts';
import { loadAlertInputs, loadCommittedObligations, loadConsolidatedBalance, loadSpendingTransactions } from '@/server/dashboard-queries';
import {
  committedSummary,
  dailyAverageCents,
  endOfMonth,
  expensesCents,
  monthToDate,
  percentChange,
  previousMonthToDate,
  riskFreeBalanceCents,
} from '@/server/dashboard-metrics';

const path = '/api/dashboard';

const denied = () => fail('INVALID_ACTION_CODE', 'A ação não pôde ser validada.', 403);

/* Centavos viajam como string: BigInt não é serializável em JSON e a formatação
   pertence à renderização (docs/PRODUCT.md, R-25). */
const cents = (value: bigint) => value.toString();

export async function GET(request: Request) {
  if (!consumeActionCode(request.headers.get('X-Action-Code'), 'GET', path, readSessionToken(request))) return denied();

  const profileId = await getLocalProfileId();
  const headers = { 'Cache-Control': 'no-store' };

  // Sem perfil não há base financeira. Responder zero aqui seria afirmar que a
  // pessoa não tem dinheiro antes mesmo de ela ter cadastrado qualquer coisa.
  if (!profileId) {
    return NextResponse.json({ hasProfile: false }, { headers });
  }

  const now = new Date();
  const current = monthToDate(now);
  const previous = previousMonthToDate(now);
  const periodEnd = endOfMonth(now);

  const alertHorizon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + DUE_SOON_DAYS + 1);

  const [balance, currentSpending, previousSpending, obligations, pendingCount, importCount, alertInputs] = await Promise.all([
    // O mesmo saldo da projeção: as duas rotas filtram pela moeda de referência (L-4).
    loadConsolidatedBalance(profileId),
    // Gastos só na moeda de referência, como o saldo (L-4).
    loadSpendingTransactions(profileId, current),
    loadSpendingTransactions(profileId, previous),
    // Compromissos e faturas em aberto, sem contar duas vezes a fatura também
    // cadastrada como compromisso (docs/PRODUCT.md, V).
    loadCommittedObligations(profileId, periodEnd),
    db.reconciliationItem.count({ where: { profileId, status: 'pending' } }),
    db.importBatch.count({ where: { profileId, status: 'completed' } }),
    // Alertas de vencimento olham alguns dias além do mês: o dia 2 do mês
    // seguinte vence "em breve" quando hoje é dia 30.
    loadAlertInputs(profileId, alertHorizon),
  ]);

  const alerts = localAlerts({ now, ...alertInputs });

  const currentExpenses = expensesCents(currentSpending.transactions);
  const previousExpenses = expensesCents(previousSpending.transactions);
  const committed = committedSummary(obligations, periodEnd);

  return NextResponse.json(
    {
      hasProfile: true,
      period: { start: current.start.toISOString(), end: periodEnd.toISOString(), elapsedDays: current.elapsedDays },
      riskFreeBalanceCents: cents(riskFreeBalanceCents(balance.cents, committed.cents)),
      balanceCents: cents(balance.cents),
      committedCents: cents(committed.cents),
      committedCount: committed.count,
      committedEstimatedCount: committed.estimatedCount,
      balanceReferenceDate: balance.referenceDate?.toISOString() ?? null,
      monthExpensesCents: cents(currentExpenses),
      monthExpensesChange: percentChange(currentExpenses, previousExpenses),
      dailyAverageCents: cents(dailyAverageCents(currentExpenses, current.elapsedDays)),
      dailyAverageChange: percentChange(
        dailyAverageCents(currentExpenses, current.elapsedDays),
        dailyAverageCents(previousExpenses, previous.elapsedDays),
      ),
      accountsWithKnownBalance: balance.knownAccounts,
      accountsWithUnknownBalance: balance.unknownAccounts,
      accountsInOtherCurrency: balance.accountsInOtherCurrency,
      // Contas em outra moeda com lançamentos no mês, fora dos gastos e da média.
      spendingAccountsInOtherCurrency: currentSpending.accountsInOtherCurrency,
      pendingCount,
      importCount,
      alerts: alerts.map((alert) =>
        alert.kind === 'stale_data'
          ? { ...alert, accounts: alert.accounts.map((account) => ({ ...account, lastDataAt: account.lastDataAt.toISOString() })) }
          : {
              ...alert,
              obligations: alert.obligations.map((obligation) => ({
                ...obligation,
                amountCents: cents(obligation.amountCents),
                dueDate: obligation.dueDate.toISOString(),
              })),
            },
      ),
    },
    { headers },
  );
}
