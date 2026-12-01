'use client';

/* Configurações > Atualizações (Etapa 21): versão instalada, canal de
   atualização e como voltar para uma versão anterior.

   O canal segue o padrão de programas de teste de sistemas e navegadores
   (macOS Beta Updates, Chrome Beta, Windows Insider): a versão estável é o
   padrão e a beta é uma escolha explícita, com o risco dito na própria opção.
   A gravação é imediata e idempotente (PUT do valor inteiro), como os outros
   ajustes desta tela. O canal só muda o aviso; quem instala continua exigindo
   o manifesto assinado (electron/update-verify.cjs). */

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { callApi, getJson } from '@/lib/api-client';

type Channel = 'stable' | 'beta';
type ChannelState = { hasProfile: false } | { hasProfile: true; channel: Channel; currentVersion: string; releasesUrl: string };

const OPTIONS: { value: Channel; label: string; description: string }[] = [
  { value: 'stable', label: 'Só versões estáveis', description: 'Recomendado. Avisa apenas de versões publicadas como estáveis.' },
  {
    value: 'beta',
    label: 'Versões beta também',
    description: 'Avisa antes das novidades, que ainda podem ter erros. Gere um backup antes de instalar uma beta.',
  },
];

export function UpdateChannelCard() {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'ready'; payload: ChannelState }>({ status: 'loading' });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const load = useCallback(() => {
    setState({ status: 'loading' });
    getJson<ChannelState>('/api/updates/channel')
      .then((payload) => setState({ status: 'ready', payload }))
      .catch(() => setState({ status: 'error' }));
  }, []);
  useEffect(load, [load]);

  let content: React.ReactNode;
  if (state.status === 'loading')
    content = (
      <div aria-busy="true">
        <span className="sr-only">Consultando o canal de atualização</span>
        <span className="skeleton skeleton-line" />
        <span className="skeleton skeleton-line" />
      </div>
    );
  else if (state.status === 'error')
    content = (
      <div className="callout callout-warn" role="alert">
        <i className="bi bi-exclamation-triangle" aria-hidden="true" />
        <div>
          <p className="small">Não foi possível consultar o canal de atualização.</p>
          <button type="button" className="btn btn-sm btn-neutral" onClick={load}>
            Tentar novamente
          </button>
        </div>
      </div>
    );
  else if (!state.payload.hasProfile)
    content = (
      <p className="small muted">
        O canal de atualização fica disponível depois do primeiro acesso. <Link className="btn-link" href="/onboarding">Fazer o primeiro acesso</Link>
      </p>
    );
  else {
    const current = state.payload;
    const choose = async (channel: Channel) => {
      if (channel === current.channel) return;
      setSaving(true);
      setMessage(null);
      setState({ status: 'ready', payload: { ...current, channel } });
      try {
        const saved = await callApi<ChannelState>('PUT', '/api/updates/channel', { json: { channel } });
        setState({ status: 'ready', payload: saved });
        setMessage({
          tone: 'ok',
          text: channel === 'beta' ? 'Canal beta escolhido. O próximo aviso já considera as versões beta.' : 'Canal estável escolhido. O Talentum avisa só de versões estáveis.',
        });
      } catch {
        setState({ status: 'ready', payload: current });
        setMessage({ tone: 'error', text: 'Não foi possível salvar. O canal anterior continua valendo.' });
      } finally {
        setSaving(false);
      }
    };

    content = (
      <div className="stack">
        <p className="update-versions">
          <span>
            Versão instalada <strong>{current.currentVersion}</strong>
          </span>
        </p>
        <fieldset className="field-group">
          <legend>Avisar sobre</legend>
          {OPTIONS.map((option) => (
            <label key={option.value} className="check-field">
              <input
                type="radio"
                name="canal-atualizacao"
                value={option.value}
                checked={current.channel === option.value}
                disabled={saving}
                onChange={() => void choose(option.value)}
              />
              <span>
                <strong>{option.label}</strong>
                <br />
                <span className="small muted">{option.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <p role="status" aria-live="polite" className={message?.tone === 'error' ? 'field-error' : 'small muted'}>
          {message?.text ?? ''}
        </p>
        <div className="stack-tight">
          <h3 className="h-sub">Voltar para uma versão anterior</h3>
          <p className="small muted">O Talentum nunca instala uma versão mais antiga sozinho. Para voltar:</p>
          <ol className="update-steps small">
            <li>Gere um backup em Dados e backup.</li>
            <li>Baixe o instalador da versão anterior na lista de versões.</li>
            <li>Instale por cima da versão atual. Instalar não apaga os seus dados.</li>
          </ol>
          <p className="small muted">Se a versão anterior não abrir os seus dados, reinstale a versão {current.currentVersion}.</p>
          <div className="row-tight">
            <a className="btn-link" href={current.releasesUrl} target="_blank" rel="noreferrer noopener">
              Abrir a lista de versões no GitHub
              <i className="bi bi-box-arrow-up-right" aria-hidden="true" />
            </a>
            <Link className="btn-link" href="/perfil/privacidade">
              Dados e backup
              <i className="bi bi-arrow-right-short" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <section className="card" id="atualizacoes" aria-labelledby="titulo-atualizacoes">
      <div className="card-header">
        <h2 className="h-display" id="titulo-atualizacoes">
          Atualizações
        </h2>
      </div>
      {content}
    </section>
  );
}
