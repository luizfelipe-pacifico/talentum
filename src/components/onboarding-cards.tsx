'use client';

import { useState } from 'react';
import { postJson } from '@/lib/api-client';
import { formatDay } from '@/lib/format';
import { errorText, FormError, Money } from '@/components/cards';
import { useAccounts } from '@/hooks/use-accounts';
import { toCents, useCards } from '@/hooks/use-cards';

/* Bloco 4 do primeiro acesso: cartões e faturas (docs/PRODUCT.md, "Block 4").

   Registra o cartão, a fatura atual e as compras parceladas pelas mesmas
   rotas da tela de cartões (`POST /api/cards`, `/api/cards/[id]/statements`
   e `/api/card-statements/[id]/items`); nenhum atalho grava direto. Cada passo
   leva a própria chave de idempotência, gerada uma vez por envio: se um passo
   falhar, tentar de novo reaproveita o que já foi gravado em vez de duplicar o
   cartão ou a fatura. Nunca pede número completo, código de segurança ou senha. */

type Instalment = { key: string; description: string; amount: string; position: string };

type Keys = { card: string; statement: string };

const newKeys = (): Keys => ({ card: crypto.randomUUID(), statement: crypto.randomUUID() });
const newInstalment = (): Instalment => ({ key: crypto.randomUUID(), description: '', amount: '', position: '' });

const pad = (value: number) => `${value}`.padStart(2, '0');
const civil = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Dia `day` do mês, limitado ao último dia em meses curtos. */
function clamped(year: number, month: number, day: number) {
  return new Date(year, month, Math.min(day, new Date(year, month + 1, 0).getDate()));
}

/**
 * Datas sugeridas da fatura a pagar: o próximo vencimento a partir de hoje e o
 * fechamento anterior a ele (sete dias antes quando o dia não é informado). A
 * pessoa confere e corrige pelas datas impressas na fatura.
 */
export function suggestedStatementDates(dueDay: number, closingDay: number | null, today = new Date()) {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let due = clamped(start.getFullYear(), start.getMonth(), dueDay);
  if (due < start) due = clamped(start.getFullYear(), start.getMonth() + 1, dueDay);
  let closing: Date;
  if (closingDay === null) {
    closing = new Date(due.getFullYear(), due.getMonth(), due.getDate() - 7);
  } else {
    closing = clamped(due.getFullYear(), due.getMonth(), closingDay);
    if (closing >= due) closing = clamped(due.getFullYear(), due.getMonth() - 1, closingDay);
  }
  return { closingDate: civil(closing), dueDate: civil(due), closesInFuture: closing >= start };
}

function toDay(raw: string): number | null | undefined {
  if (raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 && value <= 31 ? value : undefined;
}

export function OnboardingCards() {
  const [open, setOpen] = useState(false);
  // Remontar a lista depois de salvar busca de novo e descarta uma consulta
  // anterior ainda pendente, que traria a lista sem o cartão novo.
  const [version, setVersion] = useState(0);

  return (
    <section className="subform" aria-labelledby="onboarding-cartoes">
      <div className="row-between">
        <h3 className="h-sub" id="onboarding-cartoes">
          Cartões de crédito
        </h3>
        <span className="chip">
          <i className="bi bi-laptop" aria-hidden="true" />
          Fica só neste dispositivo
        </span>
      </div>
      <p className="small muted">
        Tem cartão com fatura em aberto ou compras parceladas? Cadastre o cartão e o valor da fatura atual: o Saldo
        Livre de Risco desconta o que falta pagar até o vencimento, e as parcelas seguintes entram como estimativa.
      </p>

      <RegisteredCards key={version} open={open} onOpen={() => setOpen(true)} />

      {open && (
        <OnboardingCardForm
          onSaved={() => {
            setOpen(false);
            setVersion((current) => current + 1);
          }}
          onCancel={() => setOpen(false)}
        />
      )}
    </section>
  );
}

function RegisteredCards({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  const cards = useCards();
  const registered = cards.status === 'ready' ? cards.data.cards.filter((card) => card.isActive) : [];

  return (
    <>
      {registered.length > 0 && (
        <ul className="entity-list">
          {registered.map((card) => (
            <li key={card.id}>
              <span>
                <strong>{card.name}</strong>
                <span className="small muted">
                  {card.openStatement
                    ? `Fatura que vence em ${formatDay(card.openStatement.dueDate)}`
                    : 'Sem fatura em aberto cadastrada'}
                </span>
              </span>
              {card.openStatement && <Money cents={card.openStatement.outstandingCents} />}
            </li>
          ))}
        </ul>
      )}
      {!open && (
        <div className="row-tight">
          <button type="button" className="btn btn-sm btn-neutral" onClick={onOpen}>
            <i className="bi bi-credit-card" aria-hidden="true" />
            {registered.length > 0 ? 'Cadastrar outro cartão' : 'Cadastrar cartão e fatura'}
          </button>
        </div>
      )}
    </>
  );
}

function OnboardingCardForm({ onSaved, onCancel }: { onSaved: () => void; onCancel: () => void }) {
  const accounts = useAccounts();
  const [name, setName] = useState('');
  const [institutionName, setInstitutionName] = useState('');
  const [lastFour, setLastFour] = useState('');
  const [closingDay, setClosingDay] = useState('');
  const [dueDay, setDueDay] = useState('');
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [limit, setLimit] = useState('');
  const [total, setTotal] = useState('');
  const [dates, setDates] = useState<{ closingDate: string; dueDate: string } | null>(null);
  const [estimated, setEstimated] = useState(false);
  const [instalments, setInstalments] = useState<Instalment[]>([]);
  const [keys] = useState<Keys>(newKeys);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accountOptions =
    accounts.status === 'ready' && accounts.payload.hasProfile ? accounts.payload.accounts.filter((a) => a.isActive) : [];

  // As datas da fatura nascem dos dias informados e podem ser corrigidas à mão.
  const due = toDay(dueDay);
  const closing = toDay(closingDay);
  const suggested = typeof due === 'number' && closing !== undefined ? suggestedStatementDates(due, closing) : null;
  const shownDates = dates ?? suggested;

  const setInstalment = (key: string, patch: Partial<Instalment>) =>
    setInstalments((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const submit = async () => {
    if (!name.trim()) return setError('Dê um apelido para o cartão, como "Cartão principal".');
    if (typeof due !== 'number') return setError('Informe o dia do vencimento, de 1 a 31.');
    if (closing === undefined) return setError('O dia do fechamento vai de 1 a 31.');
    if (lastFour.trim() && !/^\d{4}$/.test(lastFour.trim())) return setError('Os últimos dígitos são exatamente quatro números.');
    const limitCents = limit.trim() ? toCents(limit) : null;
    if (limit.trim() && limitCents === null) return setError('O limite não é um valor válido.');
    const totalCents = total.trim() ? toCents(total) : null;
    if (total.trim() && totalCents === null) return setError('O valor da fatura não é um valor válido.');
    if (totalCents && (!shownDates || shownDates.dueDate < shownDates.closingDate)) {
      return setError('Confira as datas: o vencimento vem depois do fechamento.');
    }

    const parsedInstalments: { description: string; amountCents: string; number: number; count: number; clientKey: string }[] = [];
    for (const row of instalments) {
      if (!row.description.trim() && !row.amount.trim() && !row.position.trim()) continue;
      const amountCents = toCents(row.amount);
      const match = row.position.trim().match(/^(\d{1,3})\s*(?:\/|de)\s*(\d{1,3})$/);
      if (!row.description.trim() || amountCents === null || amountCents === '0' || !match) {
        return setError('Em cada compra parcelada, informe a descrição, o valor da parcela e a parcela desta fatura, como 3/10.');
      }
      const number = Number(match[1]);
      const count = Number(match[2]);
      if (number < 1 || count < 2 || number > count) return setError('A parcela desta fatura vai de 1 até o total, como 3/10.');
      parsedInstalments.push({ description: row.description.trim(), amountCents, number, count, clientKey: row.key });
    }
    if (parsedInstalments.length > 0 && !totalCents) {
      return setError('Para registrar compras parceladas, informe o valor da fatura atual.');
    }

    setBusy(true);
    setError(null);
    try {
      const created = await postJson<{ card: { id: string } }>('/api/cards', {
        name: name.trim(),
        ...(institutionName.trim() ? { institutionName: institutionName.trim() } : {}),
        lastFourDigits: lastFour.trim() || null,
        closingDay: closing,
        dueDay: due,
        paymentAccountId: paymentAccountId || null,
        limitCents,
        idempotencyKey: keys.card,
      });
      if (totalCents && shownDates) {
        const statement = await postJson<{ statement: { id: string } }>(`/api/cards/${created.card.id}/statements`, {
          closingDate: shownDates.closingDate,
          dueDate: shownDates.dueDate,
          totalCents,
          isEstimated: estimated,
          idempotencyKey: keys.statement,
        });
        for (const instalment of parsedInstalments) {
          await postJson(`/api/card-statements/${statement.statement.id}/items`, {
            occurredOn: shownDates.closingDate,
            description: instalment.description,
            amountCents: instalment.amountCents,
            installmentNumber: instalment.number,
            installmentCount: instalment.count,
            clientKey: instalment.clientKey,
          });
        }
      }
      onSaved();
    } catch (caught) {
      // As chaves continuam as mesmas: tentar de novo não duplica o que já foi gravado.
      setError(errorText(caught, 'O cartão não pôde ser cadastrado. Tente de novo; nada é gravado duas vezes.'));
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <p className="small muted">Número completo, código de segurança e senha nunca são pedidos.</p>
      <div className="field-row">
        <label className="field">
          Apelido do cartão
          <input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} autoComplete="off" />
        </label>
        <label className="field">
          Banco emissor (opcional)
          <input value={institutionName} onChange={(event) => setInstitutionName(event.target.value)} maxLength={120} />
        </label>
        <label className="field">
          Últimos quatro dígitos (opcional)
          <input
            value={lastFour}
            onChange={(event) => setLastFour(event.target.value)}
            inputMode="numeric"
            maxLength={4}
            autoComplete="off"
          />
        </label>
      </div>
      <div className="field-row">
        <label className="field">
          Dia do vencimento
          <input
            value={dueDay}
            onChange={(event) => {
              setDueDay(event.target.value);
              setDates(null);
            }}
            inputMode="numeric"
            maxLength={2}
          />
        </label>
        <label className="field">
          Dia do fechamento (opcional)
          <input
            value={closingDay}
            onChange={(event) => {
              setClosingDay(event.target.value);
              setDates(null);
            }}
            inputMode="numeric"
            maxLength={2}
          />
        </label>
        <label className="field">
          Limite (opcional)
          <input value={limit} onChange={(event) => setLimit(event.target.value)} inputMode="decimal" placeholder="R$ 0,00" />
        </label>
      </div>
      <label className="field">
        Conta que paga a fatura (opcional)
        <select value={paymentAccountId} onChange={(event) => setPaymentAccountId(event.target.value)}>
          <option value="">Nenhuma conta definida</option>
          {accountOptions.map((account) => (
            <option key={account.id} value={account.id}>
              {account.name}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="fieldset-plain">
        <legend className="small">Fatura atual</legend>
        <p className="small muted">
          Se ainda não souber o valor, deixe em branco e cadastre depois em Cartões. Um valor aproximado também serve:
          marque que é estimativa.
        </p>
        <div className="field-row">
          <label className="field">
            Valor da fatura
            <input value={total} onChange={(event) => setTotal(event.target.value)} inputMode="decimal" placeholder="R$ 0,00" />
          </label>
          <label className="field">
            Fechamento
            <input
              type="date"
              value={shownDates?.closingDate ?? ''}
              disabled={!shownDates}
              onChange={(event) => shownDates && setDates({ ...shownDates, closingDate: event.target.value })}
            />
          </label>
          <label className="field">
            Vencimento
            <input
              type="date"
              value={shownDates?.dueDate ?? ''}
              disabled={!shownDates}
              onChange={(event) => shownDates && setDates({ ...shownDates, dueDate: event.target.value })}
            />
          </label>
        </div>
        {!shownDates && <p className="small muted">Informe o dia do vencimento para sugerir as datas da fatura.</p>}
        <label className="check-field">
          <input type="checkbox" checked={estimated} onChange={(event) => setEstimated(event.target.checked)} />
          O valor é uma estimativa (a fatura ainda não fechou)
        </label>
      </fieldset>

      <fieldset className="fieldset-plain">
        <legend className="small">Compras parceladas nesta fatura (opcional)</legend>
        <p className="small muted">
          Para cada compra, informe o valor da parcela e qual parcela está nesta fatura, como aparece nela: 3/10. As
          parcelas seguintes entram nas próximas faturas como estimativa.
        </p>
        {instalments.map((row, index) => (
          <div className="field-row" key={row.key}>
            <label className="field">
              Descrição da compra {index + 1}
              <input
                value={row.description}
                onChange={(event) => setInstalment(row.key, { description: event.target.value })}
                maxLength={200}
              />
            </label>
            <label className="field">
              Valor da parcela
              <input
                value={row.amount}
                onChange={(event) => setInstalment(row.key, { amount: event.target.value })}
                inputMode="decimal"
                placeholder="R$ 0,00"
              />
            </label>
            <label className="field">
              Parcela desta fatura
              <input
                value={row.position}
                onChange={(event) => setInstalment(row.key, { position: event.target.value })}
                placeholder="3/10"
              />
            </label>
          </div>
        ))}
        <div className="row-tight">
          <button
            type="button"
            className="btn btn-sm btn-quiet"
            disabled={busy}
            onClick={() => setInstalments((current) => [...current, newInstalment()])}
          >
            <i className="bi bi-plus-lg" aria-hidden="true" />
            Adicionar compra parcelada
          </button>
        </div>
      </fieldset>

      {error && <FormError>{error}</FormError>}
      <div className="row-tight">
        <button type="button" className="btn btn-primary" onClick={submit} disabled={busy}>
          {busy ? 'Salvando cartão…' : 'Salvar cartão'}
        </button>
        <button type="button" className="btn btn-neutral" onClick={onCancel} disabled={busy}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
