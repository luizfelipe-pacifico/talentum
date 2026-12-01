'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { formatCents } from '@/lib/format';
import { getJson } from '@/lib/api-client';
import { trapFocus } from '@/lib/focus-trap';
import { StateArt } from '@/components/state-art';
import { useAccounts } from '@/hooks/use-accounts';
import { transactionsQuery, useTransactions, type TransactionFilters, type TransactionsPayload } from '@/hooks/use-transactions';

/* Lista de lançamentos.

   Feature 5 de docs/PRODUCT.md. Cada linha corresponde a uma `Transaction`
   devolvida pelo backend; a tela não calcula saldo nem reclassifica nada.

   Filtros (docs/DESIGN-SYSTEM.md, catálogo de padrões, "Filters"): a busca
   fica sempre visível, como no Gmail e nos extratos dos apps de banco. Conta
   e período ficam ao lado da busca no computador e, a partir de 900 px para
   baixo, entram num painel aberto pelo botão "Filtrar" com o número de filtros
   ativos: folha inferior no celular, painel lateral no tablet, com "Limpar
   filtros" e um botão que diz quantos lançamentos vão aparecer (NN/g, mobile
   faceted search; Amazon e eBay). */

type Period = '' | 'mes' | 'anterior' | '30' | '90';

const PERIODS: { value: Period; label: string }[] = [
  { value: '', label: 'Todo o período' },
  { value: 'mes', label: 'Este mês' },
  { value: 'anterior', label: 'Mês anterior' },
  { value: '30', label: 'Últimos 30 dias' },
  { value: '90', label: 'Últimos 90 dias' },
];

type Draft = { accountId: string; period: Period };

/** Limites do período em ISO. Os lançamentos são gravados à meia-noite local do dia civil. */
function periodRange(period: Period, now = new Date()): { from?: string; to?: string } {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  if (period === 'mes') return { from: new Date(y, m, 1).toISOString() };
  if (period === 'anterior') return { from: new Date(y, m - 1, 1).toISOString(), to: new Date(y, m, 0, 23, 59, 59, 999).toISOString() };
  if (period === '30' || period === '90') return { from: new Date(y, m, d - Number(period) + 1).toISOString() };
  return {};
}

function filtersOf(draft: Draft, search: string): TransactionFilters {
  return { accountId: draft.accountId || undefined, search: search.trim() || undefined, ...periodRange(draft.period) };
}

const activeCount = (draft: Draft) => (draft.accountId ? 1 : 0) + (draft.period ? 1 : 0);

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

function Skeleton() {
  return (
    <section className="card" aria-busy="true" aria-live="polite">
      <p className="sr-only">Consultando os lançamentos.</p>
      <span className="skeleton skeleton-eyebrow" />
      {[0, 1, 2, 3, 4, 5].map((index) => (
        <span key={index} className="skeleton skeleton-line" />
      ))}
    </section>
  );
}

function FilterFields({ draft, onChange, accounts }: { draft: Draft; onChange: (next: Draft) => void; accounts: { id: string; name: string }[] }) {
  return (
    <>
      <label className="field">
        Conta
        <select value={draft.accountId} onChange={(event) => onChange({ ...draft, accountId: event.target.value })}>
          <option value="">Todas as contas</option>
          {accounts.map((account) => (
            <option key={account.id} value={account.id}>
              {account.name}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        Período
        <select value={draft.period} onChange={(event) => onChange({ ...draft, period: event.target.value as Period })}>
          {PERIODS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

/** Painel de filtros do tablet e do celular. Aplica só ao confirmar, e diz antes quantos lançamentos vão aparecer. */
function FilterSheet({
  initial,
  search,
  accounts,
  onApply,
  onClose,
}: {
  initial: Draft;
  search: string;
  accounts: { id: string; name: string }[];
  onApply: (draft: Draft) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [preview, setPreview] = useState<number | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => (panelRef.current ? trapFocus(panelRef.current) : undefined), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Quantos lançamentos o filtro escolhido mostra, consultado no backend.
  useEffect(() => {
    const controller = new AbortController();
    setPreview(null);
    getJson<TransactionsPayload>(transactionsQuery(filtersOf(draft, search), 1), controller.signal)
      .then((payload) => setPreview(payload.hasProfile ? payload.total : 0))
      .catch(() => undefined);
    return () => controller.abort();
  }, [draft, search]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onApply(draft);
  };

  return (
    <div className="drawer-wrap filter-wrap">
      <button type="button" className="overlay-scrim" aria-label="Fechar filtros" onClick={onClose} />
      <div ref={panelRef} className="drawer filter-panel" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="drawer-head">
          <h2 className="h-display" id={titleId}>
            Filtrar lançamentos
          </h2>
          <button type="button" className="close-button" onClick={onClose} aria-label="Fechar">
            <i className="bi bi-x-lg" aria-hidden="true" />
          </button>
        </div>
        <form className="filter-form" onSubmit={submit}>
          <div className="drawer-body stack">
            <FilterFields draft={draft} onChange={setDraft} accounts={accounts} />
          </div>
          <div className="filter-actions">
            <button type="button" className="btn btn-neutral" disabled={activeCount(draft) === 0} onClick={() => setDraft({ accountId: '', period: '' })}>
              Limpar filtros
            </button>
            <button type="submit" className="btn btn-primary">
              {preview === null ? 'Ver lançamentos' : `Ver ${plural(preview, 'lançamento', 'lançamentos')}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function Toolbar({
  draft,
  setDraft,
  search,
  setSearch,
  accounts,
}: {
  draft: Draft;
  setDraft: (next: Draft) => void;
  search: string;
  setSearch: (value: string) => void;
  accounts: { id: string; name: string }[];
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const count = activeCount(draft);

  const close = () => {
    setSheetOpen(false);
    opener.current?.focus();
  };

  return (
    <div className="tx-toolbar">
      <label className="field tx-search">
        Buscar na descrição
        <input type="search" value={search} maxLength={120} placeholder="Ex.: mercado" onChange={(event) => setSearch(event.target.value)} />
      </label>
      <div className="tx-filters-inline">
        <FilterFields draft={draft} onChange={setDraft} accounts={accounts} />
        {count > 0 && (
          <button type="button" className="btn btn-quiet" onClick={() => setDraft({ accountId: '', period: '' })}>
            Limpar filtros
          </button>
        )}
      </div>
      <button
        ref={opener}
        type="button"
        className="btn btn-neutral tx-filter-button"
        aria-haspopup="dialog"
        aria-expanded={sheetOpen}
        onClick={() => setSheetOpen(true)}
      >
        <i className="bi bi-funnel" aria-hidden="true" />
        Filtrar
        {count > 0 && (
          <span className="filter-count">
            {count}
            <span className="sr-only"> {count === 1 ? 'filtro ativo' : 'filtros ativos'}</span>
          </span>
        )}
      </button>
      {sheetOpen && (
        <FilterSheet
          initial={draft}
          search={search}
          accounts={accounts}
          onApply={(next) => {
            setDraft(next);
            close();
          }}
          onClose={close}
        />
      )}
    </div>
  );
}

/** Resumo dos filtros ativos, para que a lista diga sempre o que está mostrando (P7). */
function describe(draft: Draft, search: string, accounts: { id: string; name: string }[]) {
  const parts: string[] = [];
  if (draft.accountId) parts.push(accounts.find((account) => account.id === draft.accountId)?.name ?? 'Conta escolhida');
  if (draft.period) parts.push(PERIODS.find((option) => option.value === draft.period)?.label.toLowerCase() ?? '');
  if (search.trim()) parts.push(`com “${search.trim()}” na descrição`);
  return parts.join(' · ');
}

export function StatementsPage() {
  // `?conta=` chega do detalhe da conta e vira o filtro de conta inicial.
  const initialAccount = useSearchParams().get('conta') ?? '';
  const [draft, setDraft] = useState<Draft>({ accountId: initialAccount, period: '' });
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const accountsState = useAccounts();
  const accounts = accountsState.status === 'ready' && accountsState.payload.hasProfile ? accountsState.payload.accounts : [];

  // A busca consulta o backend 300 ms depois da última tecla, não a cada letra.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const state = useTransactions(filtersOf(draft, debounced));
  const filtered = activeCount(draft) > 0 || debounced.trim() !== '';

  if (state.status === 'loading') return <Skeleton />;

  if (state.status === 'error') {
    return (
      <section className="card card-lg error-state" role="alert">
        <StateArt name="falha-consulta" />
        <p className="eyebrow">Lançamentos indisponíveis</p>
        <h2 className="h-display">Não foi possível consultar seus lançamentos</h2>
        <p className="muted">Nada foi alterado. Nenhuma linha aparece enquanto a consulta não responder.</p>
        <button type="button" className="btn btn-neutral" onClick={state.retry}>
          <i className="bi bi-arrow-clockwise" aria-hidden="true" />
          Tentar novamente
        </button>
      </section>
    );
  }

  if (!state.payload.hasProfile || (state.payload.total === 0 && !filtered)) {
    return (
      <section className="card card-lg empty">
        <StateArt name="sem-lancamentos" />
        <h2 className="h-display">Nenhum lançamento ainda</h2>
        <p className="muted">
          Importe um extrato em CSV, OFX ou PDF. Os lançamentos ficam salvos neste computador e
          aparecem aqui assim que a importação termina.
        </p>
        <Link className="btn btn-primary" href="/extratos/importar">
          Importar extrato
        </Link>
      </section>
    );
  }

  const { transactions, total } = state.payload;
  const uncategorized = transactions.filter((row) => row.category === null).length;
  const summary = describe(draft, debounced, accounts);

  return (
    <div className="stack-lg">
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="h-display">{plural(total, 'lançamento', 'lançamentos')}</h2>
            {summary && <p className="small muted">{summary}</p>}
          </div>
          <Link className="btn btn-sm btn-primary" href="/extratos/importar">
            <i className="bi bi-cloud-arrow-up" aria-hidden="true" />
            Importar extrato
          </Link>
        </div>

        <Toolbar draft={draft} setDraft={setDraft} search={search} setSearch={setSearch} accounts={accounts} />

        {total === 0 ? (
          <div className="empty">
            <p className="callout-title">Nenhum lançamento com estes filtros</p>
            <p className="small muted">Escolha outra conta, um período maior ou outra palavra na busca.</p>
            <button
              type="button"
              className="btn btn-neutral"
              onClick={() => {
                setDraft({ accountId: '', period: '' });
                setSearch('');
              }}
            >
              Limpar filtros e busca
            </button>
          </div>
        ) : (
          <>
            {uncategorized > 0 && (
              <p className="callout callout-info">
                <i className="bi bi-tags" aria-hidden="true" />
                <span className="small">
                  {uncategorized}{' '}
                  {uncategorized === 1
                    ? 'lançamento ainda não tem categoria'
                    : 'lançamentos ainda não têm categoria'}
                  . Eles aparecem no painel como &quot;Sem categoria&quot; até serem classificados.
                </span>
              </p>
            )}

            {/* No celular a tabela vira lista: descrição e valor na primeira linha,
                data, conta e categoria na segunda (padrão de extrato do Nubank e do Itaú). */}
            <table className="tbl tbl-data tx-table">
              <caption className="sr-only">Lançamentos, do mais recente para o mais antigo.</caption>
              <thead>
                <tr>
                  <th scope="col">Data</th>
                  <th scope="col">Descrição</th>
                  <th scope="col">Conta</th>
                  <th scope="col">Categoria</th>
                  <th scope="col" className="right">
                    Valor
                  </th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((row) => {
                  const money = formatCents(row.amountCents);
                  return (
                    <tr key={row.id}>
                      <td className="num tx-date">{shortDate(row.occurredOn)}</td>
                      <td className="tx-desc">
                        <Link className="btn-link" href={`/extratos/${row.id}`}>
                          {row.description}
                        </Link>
                      </td>
                      <td className="small muted tx-account">{row.account?.name ?? '—'}</td>
                      <td className="small tx-category">
                        {row.category ? row.category.name : <span className="muted">Sem categoria</span>}
                      </td>
                      <td className="right tx-amount">
                        <span className={money.negative ? 'num figure-negative' : 'num'}>
                          {money.symbol} {money.value}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {state.payload.nextCursor && (
              <p className="small muted">
                Mostrando os {transactions.length} lançamentos mais recentes de {total}.
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
