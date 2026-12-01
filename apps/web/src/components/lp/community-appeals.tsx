/* Decisões da moderação e pedidos de revisão (Stage 20; regras em
   /comunidade/regras).

   Padrão seguido: a página "Status da conta" do Instagram e do Facebook, que
   lista cada conteúdo removido com a regra citada e um único botão "Discordar
   da decisão"; o aviso de conteúdo removido do Reddit, visível só para quem
   escreveu. Aqui cada decisão é um bloco com o que foi feito, a regra (link
   para a seção dela), o motivo escrito pela moderação e o estado do pedido. O
   formulário abre no lugar (`Disclosure`), como as outras ações da comunidade.

   Todo texto de pessoas é renderizado pelo React como texto puro. */

import { formatLongDate, isModerationRule, LIMITS, MODERATION_RULES } from '../../server/community-forms';
import type { Decision, QueuedAppeal } from '../../server/community-types';
import { Disclosure } from './community';
import { FormChallenge, SubmitButton } from './form-helpers';
import { Icon } from './icon';

/** Regra citada, com link para a seção dela nas regras da comunidade. */
export function RuleLink({ rule }: { rule: string | null }) {
  if (!isModerationRule(rule)) return <span>não indicada (decisão anterior às regras publicadas)</span>;
  const { label, anchor } = MODERATION_RULES[rule];
  return <a href={`/comunidade/regras#${anchor}`}>{label}</a>;
}

function what(decision: { action: 'HIDE' | 'DELETE' }, type: 'POST' | 'COMMENT') {
  const noun = type === 'POST' ? 'Sugestão' : 'Comentário';
  const verb = decision.action === 'HIDE' ? 'ocultad' : 'excluíd';
  return `${noun} ${verb}${type === 'POST' ? 'a' : 'o'} pela moderação`;
}

function targetHref(target: Decision['target']) {
  if (!target.postId) return null;
  const base = `/comunidade/${encodeURIComponent(target.postId)}`;
  return target.commentId ? `${base}#comentario-${encodeURIComponent(target.commentId)}` : base;
}

/** Estado atual de uma decisão, em uma frase. */
function DecisionStatus({ decision }: { decision: Decision }) {
  const { appeal, target } = decision;
  if (appeal?.status === 'OPEN') {
    return (
      <p className="lp-appeal-state">
        <Icon name="bi-hourglass-split" />
        <span>
          Revisão pedida em {formatLongDate(appeal.createdAt)}. A moderação ainda não respondeu; o resultado aparece aqui.
        </span>
      </p>
    );
  }
  if (appeal?.status === 'RESTORED' || appeal?.status === 'UPHELD') {
    const restored = appeal.status === 'RESTORED';
    return (
      <div className={restored ? 'lp-appeal-result lp-appeal-result-ok' : 'lp-appeal-result'}>
        <p className="lp-appeal-state">
          <Icon name={restored ? 'bi-check2-circle' : 'bi-x-circle'} />
          <strong>
            {restored ? 'Revisão concluída: conteúdo restaurado' : 'Revisão concluída: decisão mantida'}
            {appeal.decidedAt ? ` em ${formatLongDate(appeal.decidedAt)}` : ''}.
          </strong>
        </p>
        {appeal.response ? (
          <p>
            Resposta da moderação: <span className="lp-user-text">{appeal.response}</span>
          </p>
        ) : null}
        {!restored ? <p className="lp-muted">Esta revisão encerra o caso dentro da comunidade.</p> : null}
      </div>
    );
  }
  if (appeal?.status === 'WITHDRAWN') {
    return <p className="lp-appeal-state lp-muted">Você excluiu o conteúdo, e o pedido de revisão foi encerrado.</p>;
  }
  if (target.state === 'RESTORED') return <p className="lp-appeal-state lp-muted">A moderação já restaurou este conteúdo.</p>;
  if (target.state === 'REMOVED') return <p className="lp-appeal-state lp-muted">O conteúdo foi apagado; não há o que revisar.</p>;
  if (target.state === 'SUPERSEDED') return <p className="lp-appeal-state lp-muted">Uma decisão mais recente substituiu esta.</p>;
  if (!decision.canAppeal) {
    return <p className="lp-appeal-state lp-muted">O prazo para pedir revisão terminou em {formatLongDate(decision.appealUntil)}.</p>;
  }
  return null;
}

export function DecisionCard({ decision, siteKey }: { decision: Decision; siteKey: string | null }) {
  const href = targetHref(decision.target);
  const hiddenNow = decision.action === 'HIDE' && decision.target.state === 'MODERATED';
  const canOpen = href && (hiddenNow || decision.target.state === 'RESTORED');
  const noun = decision.target.type === 'POST' ? 'a sugestão' : 'o comentário';
  return (
    <li className="lp-panel-card lp-decision" id={`decisao-${decision.id}`}>
      <header className="lp-decision-head">
        <h2 className="lp-decision-title">{what(decision, decision.target.type)}</h2>
        <p className="lp-post-meta">
          <time dateTime={decision.createdAt}>{formatLongDate(decision.createdAt)}</time>
        </p>
      </header>
      {decision.target.preview ? (
        <blockquote className="lp-user-text lp-report-preview">{decision.target.preview}</blockquote>
      ) : null}
      <dl className="lp-decision-facts">
        <div>
          <dt>Regra</dt>
          <dd>
            <RuleLink rule={decision.rule} />
          </dd>
        </div>
        <div>
          <dt>Motivo</dt>
          <dd className="lp-user-text">{decision.reason}</dd>
        </div>
      </dl>
      {canOpen ? (
        <p>
          <a href={href}>{hiddenNow ? `Abrir ${noun} ${decision.target.type === 'POST' ? 'oculta' : 'oculto'}` : `Abrir ${noun}`}</a>
        </p>
      ) : null}
      <DecisionStatus decision={decision} />
      {decision.canAppeal ? (
        <>
          <p className="lp-muted lp-tiny">Você pode pedir revisão até {formatLongDate(decision.appealUntil)}. Cada decisão aceita um pedido.</p>
          <Disclosure label="Pedir revisão" icon="bi-arrow-repeat">
            <form method="post" action="/api/comunidade/revisoes" className="lp-form">
              <input type="hidden" name="decisao" value={decision.id} />
              <input type="hidden" name="chave" value={crypto.randomUUID()} />
              <label className="lp-field">
                <span>Por que esta decisão deveria mudar?</span>
                <textarea
                  name="texto"
                  className="lp-input"
                  rows={4}
                  required
                  minLength={LIMITS.appeal.min}
                  maxLength={LIMITS.appeal.max}
                  aria-describedby={`ajuda-${decision.id}`}
                />
                <small className="lp-muted" id={`ajuda-${decision.id}`}>
                  De 10 a 1.000 caracteres. Não inclua valores, extratos nem dados de outras pessoas.
                </small>
              </label>
              <FormChallenge siteKey={siteKey} action="community" />
              <SubmitButton className="lp-btn lp-btn-primary lp-btn-sm" pendingLabel="Enviando pedido de revisão">
                Enviar pedido de revisão
              </SubmitButton>
            </form>
          </Disclosure>
        </>
      ) : null}
    </li>
  );
}

/** Um pedido aberto na fila da moderação, com a decisão, o conteúdo e o formulário de resultado. */
export function AppealQueueItem({ appeal }: { appeal: QueuedAppeal }) {
  const { decision, target } = appeal;
  const href = target.postId ? `/comunidade/${encodeURIComponent(target.postId)}` : null;
  return (
    <li className="lp-panel-card lp-decision">
      <header className="lp-decision-head">
        <h2 className="lp-decision-title">{what(decision, target.type)}</h2>
        <p className="lp-post-meta">
          <span>pedido em {formatLongDate(appeal.createdAt)}</span>
          <span aria-hidden="true">·</span>
          <span>decisão de {formatLongDate(decision.createdAt)}</span>
        </p>
      </header>
      {decision.byViewer ? (
        <p className="lp-callout lp-callout-warn">
          <Icon name="bi-person-exclamation" />
          <span>Você tomou a decisão original. Se outra pessoa da moderação puder revisar, deixe este pedido para ela.</span>
        </p>
      ) : null}
      <div className="lp-decision-content">
        {target.title ? <p className="lp-decision-content-title">{target.title}</p> : null}
        <blockquote className="lp-user-text lp-report-preview">{target.body || 'O texto já foi apagado.'}</blockquote>
      </div>
      <dl className="lp-decision-facts">
        <div>
          <dt>Regra</dt>
          <dd>
            <RuleLink rule={decision.rule} />
          </dd>
        </div>
        <div>
          <dt>Motivo registrado</dt>
          <dd className="lp-user-text">{decision.reason}</dd>
        </div>
        <div>
          <dt>Pedido da pessoa</dt>
          <dd className="lp-user-text">{appeal.statement}</dd>
        </div>
      </dl>
      {href ? (
        <p>
          <a href={href}>Abrir a sugestão</a>
        </p>
      ) : null}
      <form method="post" action="/api/comunidade/moderacao/revisoes" className="lp-form">
        <input type="hidden" name="pedido" value={appeal.id} />
        <input type="hidden" name="chave" value={crypto.randomUUID()} />
        <fieldset className="lp-choice">
          <legend>Resultado</legend>
          <label>
            <input type="radio" name="resultado" value="restaurar" required />
            Restaurar o conteúdo
          </label>
          <label>
            <input type="radio" name="resultado" value="manter" required />
            Manter a decisão
          </label>
        </fieldset>
        <label className="lp-field">
          <span>Resposta à pessoa</span>
          <textarea name="motivo" className="lp-input" rows={3} required minLength={LIMITS.reason.min} maxLength={LIMITS.reason.max} />
          <small className="lp-muted">A pessoa lê este texto na decisão. Explique o resultado sem citar dados pessoais.</small>
        </label>
        <SubmitButton className="lp-btn lp-btn-sm" pendingLabel="Registrando resultado">
          Registrar resultado
        </SubmitButton>
      </form>
    </li>
  );
}
