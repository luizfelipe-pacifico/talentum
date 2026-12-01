import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { DecisionCard } from '../../../components/lp/community-appeals';
import { Icon } from '../../../components/lp/icon';
import { NoticeBar, SiteShell } from '../../../components/lp/site-shell';
import { StateArt } from '../../../components/lp/state-art';
import { readWorker } from '../../../server/community-bff';
import { APPEAL_WINDOW_DAYS, noticeFrom } from '../../../server/community-forms';
import type { DecisionList } from '../../../server/community-types';
import { turnstileSiteKey } from '../../../server/turnstile';

export const metadata: Metadata = { title: 'Decisões sobre o seu conteúdo · Talentum', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/* Decisões da moderação sobre o que a pessoa publicou, com o pedido de
   revisão. Página privada: sem sessão, o Worker responde 401 e a pessoa vai
   para Entrar. Quem decide autoria, prazo e pedido repetido é o Worker. */
export default async function Page({ searchParams }: { searchParams: Promise<{ aviso?: string | string[] }> }) {
  const { aviso } = await searchParams;
  const result = await readWorker<DecisionList>('/api/feedback/decisions');
  if (!result.ok && result.status === 401) redirect('/entrar?retorno=%2Fcomunidade&erro=sessao');
  const siteKey = turnstileSiteKey();

  return (
    <SiteShell area="comunidade">
      <div className="lp-wrap lp-page lp-page-narrow">
        <p className="lp-back">
          <a href="/comunidade">
            <Icon name="bi-arrow-left" />
            Todas as sugestões
          </a>
        </p>
        <header className="lp-page-head">
          <h1 className="lp-h-display-lg">Decisões sobre o seu conteúdo</h1>
          <p className="lp-lede">
            Quando a moderação oculta ou exclui algo que você publicou, a decisão aparece aqui com a regra e o motivo. Se
            discordar, peça uma revisão em até {APPEAL_WINDOW_DAYS} dias.
          </p>
          <p>
            <a href="/comunidade/regras#revisao">Como funciona a revisão</a>
          </p>
        </header>
        <NoticeBar notice={noticeFrom(aviso)} />
        {!result.ok ? (
          <section className="lp-empty" role="alert">
            <StateArt name="erro-tela" />
            <h2 className="lp-h-display">Não foi possível carregar as decisões</h2>
            <p className="lp-muted">O serviço da comunidade não respondeu. Nada foi alterado. Tente de novo em alguns minutos.</p>
            <a className="lp-btn" href="/comunidade/revisoes">
              Carregar de novo
            </a>
          </section>
        ) : result.data.decisions.length === 0 ? (
          <section className="lp-empty">
            <h2 className="lp-h-display">Nenhuma decisão sobre o seu conteúdo</h2>
            <p className="lp-muted">A moderação não ocultou nem excluiu nada que você publicou.</p>
            <a className="lp-btn" href="/comunidade">
              Voltar às sugestões
            </a>
          </section>
        ) : (
          <ol className="lp-report-list">
            {result.data.decisions.map((decision) => (
              <DecisionCard key={decision.id} decision={decision} siteKey={siteKey} />
            ))}
          </ol>
        )}
      </div>
    </SiteShell>
  );
}
