'use client';

import Link from 'next/link';
import { useId, useState, type ReactNode } from 'react';
import { useApp } from '@/components/app-state';
import { StateArt } from '@/components/state-art';
import { CashFlowChart, CashProjectionChart } from '@/components/dashboard-charts';
import { useCategoryBreakdown } from '@/hooks/use-category-breakdown';
import { useDashboardData, type DashboardAlert, type DashboardMetrics } from '@/hooks/use-dashboard-data';
import { shareOfTotal } from '@/lib/chart';
import { formatCents, formatDay, formatPercent, formatPeriod } from '@/lib/format';

/* Dashboard.

   Regras aplicadas, de docs/PRODUCT.md: um único veredito (R-1), explicável
   sem clique (R-2), no máximo seis elementos de métrica (R-3), todo número com
   comparação (R-4), quatro estados desenhados (R-28) e nenhum zero renderizado
   sem confirmação do backend (R-29). */

function Money({ cents, hero = false }: { cents: string; hero?: boolean }) {
  const money = formatCents(cents);
  return (
    <p className={hero ? 'figure figure-hero' : 'figure'}>
      <span className="figure-symbol">{money.symbol}</span>
      <span className={money.negative ? 'figure-value figure-negative' : 'figure-value'}>{money.value}</span>
    </p>
  );
}

/** Comparação obrigatória. Sem base, diz que não há base — nunca inventa "0%". */
function Delta({ change, label }: { change: number | null; label: string }) {
  const text = formatPercent(change);
  if (text === null) return <p className="small muted">Sem base de comparação {label}.</p>;
  const direction = change === 0 ? 'flat' : (change as number) > 0 ? 'up' : 'down';
  const icon =
    direction === 'up' ? 'bi-arrow-up-right' : direction === 'down' ? 'bi-arrow-down-right' : 'bi-dash';
  return (
    <p className={`delta delta-${direction}`}>
      <i className={`bi ${icon}`} aria-hidden="true" />
      <span className="num">{text}</span>
      <span className="muted">{label}</span>
    </p>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="card">
      <p className="eyebrow">{title}</p>
      {children}
    </article>
  );
}

function Skeleton() {
  return (
    <div className="stack-lg" aria-busy="true" aria-live="polite">
      <p className="sr-only">Consultando seus dados.</p>
      <section className="card card-lg">
        <span className="skeleton skeleton-eyebrow" />
        <span className="skeleton skeleton-hero" />
        <span className="skeleton skeleton-line" />
      </section>
      <section className="grid grid-260">
        {[0, 1, 2, 3].map((index) => (
          <article key={index} className="card">
            <span className="skeleton skeleton-eyebrow" />
            <span className="skeleton skeleton-metric" />
            <span className="skeleton skeleton-line" />
          </article>
        ))}
      </section>
    </div>
  );
}

function ErrorState({ retry }: { retry: () => void }) {
  return (
    <section className="card card-lg empty error-state" role="alert">
      <StateArt name="falha-consulta" />
      <h2 className="h-display">Não foi possível consultar seus dados</h2>
      <p className="muted">
        Nada foi alterado. Nenhum valor aparece enquanto a consulta não responder, para não mostrar um
        saldo sem confirmação.
      </p>
      <button type="button" className="btn btn-neutral" onClick={retry}>
        <i className="bi bi-arrow-clockwise" aria-hidden="true" />
        Tentar novamente
      </button>
    </section>
  );
}

function EmptyState({ onImport }: { onImport: () => void }) {
  return (
    <section className="card card-lg empty">
      <StateArt name="base-vazia" size="lg" />
      <h2 className="h-display">Sua base financeira ainda está vazia</h2>
      <p className="muted">
        Importe um extrato ou cadastre sua posição atual. Nenhum valor é presumido: os indicadores
        aparecem depois que houver dados salvos neste computador.
      </p>
      <div className="row-tight">
        <button type="button" className="btn btn-primary" onClick={onImport}>
          Importar extrato
        </button>
        <Link className="btn btn-neutral" href="/onboarding">
          Cadastrar posição atual
        </Link>
      </div>
    </section>
  );
}

function CategoryChart() {
  const state = useCategoryBreakdown();

  if (state.status === 'loading') {
    return (
      <section className="card">
        <h2 className="h-display">Para onde o dinheiro foi</h2>
        <span className="skeleton skeleton-chart" />
      </section>
    );
  }
  if (state.status === 'error') {
    return (
      <section className="card error-strip" role="alert">
        <h2 className="h-display">Para onde o dinheiro foi</h2>
        <p className="muted">Não foi possível consultar os gastos por categoria.</p>
        <button type="button" className="btn btn-neutral btn-sm" onClick={state.retry}>
          <i className="bi bi-arrow-clockwise" aria-hidden="true" />
          Tentar novamente
        </button>
      </section>
    );
  }
  if (!state.payload.hasProfile) return null;

  const { slices, totalCents, period } = state.payload;
  const total = BigInt(totalCents);
  // Zero confirmado pelo backend é uma afirmação válida (R-29): dizê-la é
  // melhor que esconder o gráfico e deixar a dúvida entre "sem gasto" e "falhou".
  if (total === 0n) {
    return (
      <section className="card">
        <div className="card-header">
          <h2 className="h-display">Para onde o dinheiro foi</h2>
          <span className="small muted">{formatPeriod(period.start, period.end)}</span>
        </div>
        <StateArt name="sem-gastos" size="sm" />
        <p className="muted">Nenhum gasto confirmado neste período. Lançamentos pendentes aparecem aqui depois de confirmados.</p>
      </section>
    );
  }

  return (
    <section className="card">
      {/* O título enuncia a pergunta que o gráfico responde (R-9). */}
      <div className="card-header">
        <h2 className="h-display">Para onde o dinheiro foi</h2>
        <span className="small muted">{formatPeriod(period.start, period.end)}</span>
      </div>

      {/* O gráfico é a própria tabela: os valores continuam legíveis sem depender
          da cor e a barra é acessório visual (R-11, R-35). */}
      <table className="catbar">
        <caption className="sr-only">Gastos por categoria no período, do maior para o menor.</caption>
        <thead>
          <tr>
            <th scope="col">Categoria</th>
            <th scope="col">Participação</th>
            <th scope="col" className="right">
              Valor
            </th>
          </tr>
        </thead>
        <tbody>
          {slices.map((slice) => {
            // A barra e o rótulo medem a mesma coisa: a fatia do total do período.
            const percent = shareOfTotal(BigInt(slice.cents), total);
            const recessive = slice.name === 'Sem categoria' || slice.name === 'Outros';
            return (
              <tr key={slice.name}>
                <th scope="row">{slice.name}</th>
                <td>
                  <span className="catbar-track" aria-hidden="true">
                    <span
                      className={recessive ? 'catbar-fill catbar-fill-recessive' : 'catbar-fill'}
                      style={{ width: `${Math.max(percent, 1)}%` }}
                    />
                  </span>
                  <span className="catbar-share num">{percent.toFixed(1).replace('.', ',')}%</span>
                </td>
                <td className="right num">{formatCents(slice.cents).value}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {state.payload.accountsInOtherCurrency > 0 && (
        <p className="small muted">
          Só contas em real. {plural(state.payload.accountsInOtherCurrency, 'conta em outra moeda ficou', 'contas em outra moeda ficaram')} de
          fora, porque somar moedas diferentes sem cotação daria um total falso.
        </p>
      )}
      {slices.some((slice) => slice.name === 'Sem categoria') && (
        <p className="small muted">
          Lançamentos sem categoria aparecem como grupo próprio para que a soma das barras continue
          igual ao total de gastos.
        </p>
      )}
    </section>
  );
}

/** Data por extenso, com o ano quando não é o ano corrente (regra 6 de UX writing). */
function dayLabel(iso: string) {
  const date = new Date(iso);
  return date.getFullYear() === new Date().getFullYear()
    ? formatDay(iso)
    : new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

function dueLabel(iso: string) {
  const due = new Date(iso);
  const today = new Date();
  const sameDay = due.getFullYear() === today.getFullYear() && due.getMonth() === today.getMonth() && due.getDate() === today.getDate();
  return sameDay ? `vence hoje, ${dayLabel(iso)}` : `vence em ${dayLabel(iso)}`;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/* Alertas locais (MVP 6): calculados no backend a partir do que está gravado.
   Ficam na faixa de atenção, junto da fila de conciliação, porque pedem uma
   ação da pessoa; cada um diz o que aconteceu e qual é o próximo passo. */
function Alerts({ alerts, onImport }: { alerts: DashboardAlert[]; onImport: () => void }) {
  if (alerts.length === 0) return null;
  return (
    <section className="stack" aria-label="Alertas">
      {alerts.map((alert) => {
        if (alert.kind === 'stale_data') {
          return (
            <article key={alert.kind} className="callout callout-info alert-card">
              <i className="bi bi-hourglass-split" aria-hidden="true" />
              <div className="stack-sm">
                <h2 className="alert-title">
                  {plural(alert.count, 'conta está', 'contas estão')} sem dados novos há mais de 30 dias
                </h2>
                <ul className="alert-list">
                  {alert.accounts.map((account) => (
                    <li key={account.id}>
                      <strong>{account.name}</strong> · último dado em {dayLabel(account.lastDataAt)}
                    </li>
                  ))}
                </ul>
                <p className="small">O saldo e os gastos dessas contas podem estar desatualizados. Importe o extrato mais recente ou informe o saldo atual.</p>
                <div className="row-tight">
                  <button type="button" className="btn btn-sm btn-neutral" onClick={onImport}>Importar extrato</button>
                  <Link className="btn btn-sm btn-quiet" href="/contas">Informar saldo em Contas</Link>
                </div>
              </div>
            </article>
          );
        }
        const overdue = alert.kind === 'obligation_overdue';
        return (
          <article key={alert.kind} className={`callout ${overdue ? 'callout-err' : 'callout-warn'} alert-card`}>
            <i className={`bi ${overdue ? 'bi-exclamation-octagon' : 'bi-calendar-event'}`} aria-hidden="true" />
            <div className="stack-sm">
              <h2 className="alert-title">
                {overdue
                  ? plural(alert.count, 'obrigação vencida', 'obrigações vencidas')
                  : `${plural(alert.count, 'obrigação vence', 'obrigações vencem')} nos próximos 3 dias`}
              </h2>
              <ul className="alert-list">
                {alert.obligations.map((obligation) => (
                  <li key={obligation.id}>
                    <strong>{obligation.description}</strong> · R$ {formatCents(obligation.amountCents).value}
                    {obligation.isEstimated && ' (estimado)'} · {overdue ? `venceu em ${dayLabel(obligation.dueDate)}` : dueLabel(obligation.dueDate)}
                  </li>
                ))}
              </ul>
              {alert.count > alert.obligations.length && (
                <p className="small">e mais {plural(alert.count - alert.obligations.length, 'obrigação', 'obrigações')}.</p>
              )}
              <p className="small">
                {overdue
                  ? 'Obrigações vencidas continuam descontadas do Saldo Livre de Risco até serem marcadas como pagas.'
                  : 'Esses valores já estão descontados do Saldo Livre de Risco.'}
              </p>
              <Link className="btn btn-sm btn-neutral" href="/extratos/recorrencias">Abrir obrigações</Link>
            </div>
          </article>
        );
      })}
    </section>
  );
}

/* "Entender o cálculo" (R-2 e P11): a conta do veredito, escrita com os números
   e os termos da própria pessoa, a um toque do valor. Divulgação progressiva
   como o "Ver detalhes" dos apps de banco: um botão com aria-expanded abre o
   bloco logo abaixo, sem sair da tela (WAI-ARIA, padrão Disclosure). */
function CalculationExplainer({ data }: { data: DashboardMetrics }) {
  const [open, setOpen] = useState(false);
  const regionId = useId();
  const end = formatDay(data.period.end);
  const balance = formatCents(data.balanceCents);
  const committed = formatCents(data.committedCents);
  const result = formatCents(data.riskFreeBalanceCents);
  const accounts = plural(data.accountsWithKnownBalance, 'conta', 'contas');

  return (
    <div className="calc">
      <button type="button" className="calc-toggle" aria-expanded={open} aria-controls={regionId} onClick={() => setOpen((current) => !current)}>
        Entender o cálculo
        <i className="bi bi-chevron-down" aria-hidden="true" />
      </button>
      <div id={regionId} className="calc-body" hidden={!open}>
        <dl className="calc-steps">
          <div className="calc-step">
            <dt>Saldo em conta</dt>
            <dd>
              {balance.symbol} {balance.value}
            </dd>
            <p>
              Soma do último saldo informado de {accounts} em real, mais os lançamentos confirmados depois
              dele{data.balanceReferenceDate ? `. Saldo mais antigo usado: ${formatDay(data.balanceReferenceDate)}` : ''}.
            </p>
          </div>
          <div className="calc-step">
            <dt>
              <span className="calc-op" aria-hidden="true">−</span>
              <span className="sr-only">menos </span>
              Já comprometido até {end}
            </dt>
            <dd>
              {committed.symbol} {committed.value}
            </dd>
            <p>
              {data.committedCount === 0
                ? 'Nenhuma obrigação ou fatura de cartão em aberto vence até o fim do período.'
                : `${plural(data.committedCount, 'obrigação ou fatura de cartão em aberto', 'obrigações e faturas de cartão em aberto')} com vencimento até ${end}, incluindo as vencidas que ainda não foram pagas.`}
            </p>
          </div>
          <div className="calc-step calc-step-total">
            <dt>
              <span className="calc-op" aria-hidden="true">=</span>
              <span className="sr-only">igual a </span>
              Saldo Livre de Risco
            </dt>
            <dd>
              {result.symbol} {result.value}
            </dd>
          </div>
        </dl>
        <p className="small muted">
          Rendas previstas não entram: dinheiro que ainda não chegou não está disponível. Lançamentos que
          aguardam conciliação também ficam de fora até serem confirmados.
        </p>
        <Link className="btn-link" href="/extratos/recorrencias">
          Ver obrigações cadastradas
          <i className="bi bi-arrow-right-short" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

function Metrics({ data, onImport }: { data: DashboardMetrics; onImport: () => void }) {
  const period = formatPeriod(data.period.start, data.period.end);
  const incomplete = data.accountsWithUnknownBalance > 0;

  return (
    <div className="stack-lg">
      {/* Veredito: o número que o produto existe para entregar. */}
      <section className="card card-lg verdict">
        <p className="eyebrow">Saldo Livre de Risco · {period}</p>
        <Money cents={data.riskFreeBalanceCents} hero />
        <p className="verdict-formula">
          <span className="num">{formatCents(data.balanceCents).value}</span> em conta
          <i className="bi bi-dash" aria-hidden="true" />
          <span className="num">{formatCents(data.committedCents).value}</span> já comprometidos
          {data.committedCount > 0 &&
            ` em ${data.committedCount} ${data.committedCount === 1 ? 'obrigação' : 'obrigações'}`}
        </p>
        <CalculationExplainer data={data} />
        {data.committedEstimatedCount > 0 && (
          <p className="callout callout-info">
            <i className="bi bi-info-circle" aria-hidden="true" />
            <span className="small">
              {data.committedEstimatedCount === 1
                ? '1 obrigação entra com valor estimado.'
                : `${data.committedEstimatedCount} obrigações entram com valor estimado.`}{' '}
              O resultado muda quando o valor exato for informado.
            </span>
          </p>
        )}
        {incomplete && (
          <p className="callout callout-warn">
            <i className="bi bi-exclamation-triangle" aria-hidden="true" />
            <span className="small">
              {data.accountsWithUnknownBalance}{' '}
              {data.accountsWithUnknownBalance === 1 ? 'conta ainda não tem' : 'contas ainda não têm'}{' '}
              saldo informado. O valor acima está incompleto.
            </span>
          </p>
        )}
        {data.accountsInOtherCurrency > 0 && (
          <p className="callout callout-info">
            <i className="bi bi-currency-exchange" aria-hidden="true" />
            <span className="small">
              {plural(data.accountsInOtherCurrency, 'conta em outra moeda ficou', 'contas em outra moeda ficaram')} fora deste
              valor. O Saldo Livre de Risco soma apenas contas em real, porque somar moedas diferentes sem cotação daria um número falso.
            </span>
          </p>
        )}
      </section>

      <section className="grid grid-260">
        <Card title="Saldo em conta">
          <Money cents={data.balanceCents} />
          <p className="small muted">
            {data.accountsWithKnownBalance}{' '}
            {data.accountsWithKnownBalance === 1
              ? 'conta com saldo conhecido'
              : 'contas com saldo conhecido'}
            {data.balanceReferenceDate && `, saldo informado em ${formatDay(data.balanceReferenceDate)}`}
          </p>
        </Card>

        <Card title="Gastos do mês">
          <Money cents={data.monthExpensesCents} />
          <Delta change={data.monthExpensesChange} label="no mesmo período do mês anterior" />
          {data.spendingAccountsInOtherCurrency > 0 && (
            <p className="small muted">
              Só contas em real. {plural(data.spendingAccountsInOtherCurrency, 'conta em outra moeda ficou', 'contas em outra moeda ficaram')} de
              fora deste valor e da média diária.
            </p>
          )}
        </Card>

        <Card title="Média diária">
          <Money cents={data.dailyAverageCents} />
          <Delta change={data.dailyAverageChange} label="no ritmo do mês anterior" />
        </Card>

        <Card title="Comprometido no período">
          <Money cents={data.committedCents} />
          <p className="small muted">
            {data.committedCount === 0
              ? 'Nenhuma obrigação cadastrada para este período.'
              : `${data.committedCount} ${
                  data.committedCount === 1 ? 'obrigação vence' : 'obrigações vencem'
                } até o fim do período.`}
          </p>
        </Card>
      </section>

      <Alerts alerts={data.alerts ?? []} onImport={onImport} />

      {data.pendingCount > 0 && (
        <section className="card attention">
          <div className="card-header">
            <h2 className="h-display">Precisa da sua decisão</h2>
          </div>
          <p className="muted">
            {data.pendingCount}{' '}
            {data.pendingCount === 1
              ? 'lançamento aguarda confirmação'
              : 'lançamentos aguardam confirmação'}
            . Lançamentos pendentes só entram no saldo e nos gastos depois de confirmados.
          </p>
          <Link className="btn btn-primary" href="/conciliacao">
            Abrir fila de conciliação
          </Link>
        </section>
      )}

      {/* Faixa de tendência, na ordem narrativa de docs/PRODUCT.md, Parte 4:
          primeiro o futuro que o veredito promete (G-1), depois para onde o
          dinheiro foi (G-2) e por fim a evolução mensal (G-3). Cada um se
          esconde sozinho quando não há dado que sustente a afirmação. */}
      <CashProjectionChart />
      <CategoryChart />
      <CashFlowChart />
    </div>
  );
}

export function DashboardPage() {
  const app = useApp();
  const state = useDashboardData();

  if (state.status === 'loading') return <Skeleton />;
  if (state.status === 'error') return <ErrorState retry={state.retry} />;
  if (!state.payload.hasProfile) return <EmptyState onImport={app.openImport} />;

  const data = state.payload;
  const withoutBase =
    data.accountsWithKnownBalance === 0 &&
    data.accountsWithUnknownBalance === 0 &&
    data.importCount === 0;

  return withoutBase ? <EmptyState onImport={app.openImport} /> : <Metrics data={data} onImport={app.openImport} />;
}
