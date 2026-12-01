'use client';

import { useCallback, useEffect, useState } from 'react';
import { getJson } from '@/lib/api-client';

/* Lançamentos salvos.

   Como no painel, o estado é discriminado: não existe lista padrão para
   exibir. Uma tabela vazia durante o carregamento ou após falha afirmaria que a
   pessoa não tem lançamentos (docs/PRODUCT.md, R-29). */

export type TransactionRow = {
  id: string;
  occurredOn: string;
  description: string;
  amountCents: string;
  status: string;
  account: { id: string; name: string } | null;
  category: { id: string; name: string; kind: string } | null;
  importBatchId: string | null;
};

export type TransactionsPayload =
  | { hasProfile: false }
  | { hasProfile: true; total: number; transactions: TransactionRow[]; nextCursor: string | null };

export type TransactionsState =
  | { status: 'loading' }
  | { status: 'error'; retry: () => void }
  | { status: 'ready'; payload: TransactionsPayload };

/** Filtros aceitos por `GET /api/transactions`; o backend valida cada um. */
export type TransactionFilters = { accountId?: string; from?: string; to?: string; search?: string };

export function transactionsQuery(filters: TransactionFilters, limit: number): string {
  const query = new URLSearchParams({ limit: String(limit) });
  if (filters.accountId) query.set('accountId', filters.accountId);
  if (filters.from) query.set('from', filters.from);
  if (filters.to) query.set('to', filters.to);
  if (filters.search) query.set('search', filters.search);
  return `/api/transactions?${query.toString()}`;
}

export function useTransactions(filters: TransactionFilters = {}): TransactionsState {
  const { accountId, from, to, search } = filters;
  const [state, setState] = useState<TransactionsState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((current) => current + 1);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt is the retry trigger; changing it refetches
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    getJson<TransactionsPayload>(transactionsQuery({ accountId, from, to, search }, 100), controller.signal)
      .then((payload) => {
        if (active) setState({ status: 'ready', payload });
      })
      .catch(() => {
        if (active) setState({ status: 'error', retry });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [accountId, from, to, search, attempt, retry]);

  return state;
}
