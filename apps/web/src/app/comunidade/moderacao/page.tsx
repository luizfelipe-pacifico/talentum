import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ModerationForm } from '../../../components/lp/community';
import { AppealQueueItem } from '../../../components/lp/community-appeals';
import { NoticeBar, SiteShell } from '../../../components/lp/site-shell';
import { readWorker } from '../../../server/community-bff';
import { formatLongDate, noticeFrom } from '../../../server/community-forms';
import type { QueuedAppeal, Report } from '../../../server/community-types';

export const metadata: Metadata = { title: 'Moderação · Talentum', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

type Search = { aviso?: string | string[]; aba?: string | string[] };

/* Filas da moderação em abas, como as caixas de entrada que separam o que
   chegou por tipo (Gmail, GitHub Notifications): denúncias abertas e pedidos
   de revisão. Quem não tem o papel de moderação recebe 403 do Worker e vê só a
   explicação; a página não decide permissão alguma. */
export default async function Page({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const tab = (Array.isArray(params.aba) ? params.aba[0] : params.aba) === 'revisoes' ? 'revisoes' : 'denuncias';
  const [reports, appeals] = await Promise.all([
    readWorker<{ reports: Report[] }>('/api/feedback/moderation/reports'),
    readWorker<{ appeals: QueuedAppeal[] }>('/api/feedback/moderation/appeals'),
  ]);
  if ((!reports.ok && reports.status === 401) || (!appeals.ok && appeals.status === 401)) redirect('/entrar?retorno=%2Fcomunidade&erro=sessao');
  const active = tab === 'revisoes' ? appeals : reports;
  const reportCount = reports.ok ? reports.data.reports.length : null;
  const appealCount = appeals.ok ? appeals.data.appeals.length : null;

  return (
    <SiteShell area="comunidade">
      <div className="lp-wrap lp-page lp-page-narrow">
        <header className="lp-page-head">
          <h1 className="lp-h-display-lg">Moderação</h1>
          <p className="lp-muted">
            Itens abertos, do mais antigo para o mais recente. Cada decisão fica registrada com a regra e o motivo, e quem
            escreveu o conteúdo os vê. <a href="/comunidade/regras">Regras da comunidade</a>
          </p>
        </header>
        <nav className="lp-tabs" aria-label="Filas da moderação">
          <a href="/comunidade/moderacao" aria-current={tab === 'denuncias' ? 'page' : undefined}>
            Denúncias{reportCount !== null ? ` (${reportCount})` : ''}
          </a>
          <a href="/comunidade/moderacao?aba=revisoes" aria-current={tab === 'revisoes' ? 'page' : undefined}>
            Pedidos de revisão{appealCount !== null ? ` (${appealCount})` : ''}
          </a>
        </nav>
        <NoticeBar notice={noticeFrom(params.aviso)} />
        {!active.ok ? (
          <p className="lp-muted" role="alert">
            {active.status === 403
              ? 'Sua conta não tem permissão de moderação.'
              : active.status === 429
                ? 'Muitas consultas à fila em pouco tempo. Aguarde alguns minutos e carregue a página de novo.'
                : 'O serviço da comunidade não respondeu. Tente de novo em alguns minutos.'}
          </p>
        ) : tab === 'revisoes' ? (
          appeals.ok && appeals.data.appeals.length > 0 ? (
            <ol className="lp-report-list">
              {appeals.data.appeals.map((appeal) => (
                <AppealQueueItem key={appeal.id} appeal={appeal} />
              ))}
            </ol>
          ) : (
            <p className="lp-muted">Nenhum pedido de revisão aberto.</p>
          )
        ) : reports.ok && reports.data.reports.length > 0 ? (
          <ol className="lp-report-list">
            {reports.data.reports.map((report) => (
              <li key={report.id} className="lp-panel-card">
                <p className="lp-post-meta">
                  <strong>{report.target.type === 'POST' ? 'Sugestão' : 'Comentário'}</strong>
                  <span aria-hidden="true">·</span>
                  <span>denunciado em {formatLongDate(report.createdAt)}</span>
                </p>
                <blockquote className="lp-user-text lp-report-preview">{report.target.preview}</blockquote>
                <p>
                  <strong>Motivo:</strong> <span className="lp-user-text">{report.reason}</span>
                </p>
                <p>
                  <a href={`/comunidade/${encodeURIComponent(report.target.postId)}`}>Abrir a sugestão</a>
                </p>
                <ModerationForm
                  label="Decidir"
                  actions={['HIDE', 'DISMISS']}
                  back="fila"
                  reportId={report.id}
                  postId={report.target.postId}
                  commentId={report.target.type === 'COMMENT' ? report.target.id : undefined}
                />
              </li>
            ))}
          </ol>
        ) : (
          <p className="lp-muted">Nenhuma denúncia aberta.</p>
        )}
      </div>
    </SiteShell>
  );
}
