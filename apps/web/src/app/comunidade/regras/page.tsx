import type { Metadata } from 'next';
import { Icon } from '../../../components/lp/icon';
import { SiteShell } from '../../../components/lp/site-shell';
import { APPEAL_WINDOW_DAYS, COMMUNITY_RULES_VERSION, formatLongDate, MODERATION_RULES } from '../../../server/community-forms';

export const metadata: Metadata = {
  title: 'Regras da comunidade · Talentum',
  description: 'O que pode ser publicado na comunidade de sugestões do Talentum, o que a moderação remove e como pedir revisão de uma decisão.',
  alternates: { canonical: '/comunidade/regras' },
};

const REPO = 'https://github.com/luizfelipe-pacifico/talentum';

/* Regras da comunidade (Stage 20). MINUTA, como /termos e /privacidade: o
   texto descreve o que o código faz hoje (cloudflare/src/community.ts,
   appeals.ts, moderation.ts e maintenance.ts) e precisa de revisão por
   advogado antes de lançamento público. Estrutura inspirada nas diretrizes da
   comunidade do GitHub (o que não é permitido, o que acontece, como recorrer),
   na política de conteúdo do Reddit e nas regras do Discord; motivo da decisão
   e pedido de revisão seguem as noções de "statement of reasons" e "internal
   complaint handling" do DSA europeu (arts. 17 e 20) e o dever de informar os
   motivos da indisponibilização do Marco Civil da Internet (art. 20). As
   referências estão em docs/SECURITY.md, Feedback community.

   Cada regra tem a âncora de `MODERATION_RULES`: a decisão mostrada à autora
   leva direto à seção da regra citada. Prazos aqui são os do código; não há
   prazo de resposta prometido, porque o projeto não pode garanti-lo. */

const r = MODERATION_RULES;

export default function Page() {
  return (
    <SiteShell area="comunidade">
      <article className="lp-wrap lp-page lp-page-prose">
        <p className="lp-back">
          <a href="/comunidade">
            <Icon name="bi-arrow-left" />
            Todas as sugestões
          </a>
        </p>
        <header className="lp-page-head">
          <h1 className="lp-h-display-lg">Regras da comunidade</h1>
          <p className="lp-lede">
            A comunidade existe para sugerir melhorias e relatar problemas do Talentum. Estas regras dizem o que pode ser
            publicado, o que a moderação remove e como pedir revisão de uma decisão.
          </p>
          <p className="lp-muted">Versão de {formatLongDate(COMMUNITY_RULES_VERSION)}</p>
        </header>
        <p className="lp-legal-aviso">
          <Icon name="bi-exclamation-triangle" />
          <span>
            Minuta em revisão jurídica. O texto descreve o que a comunidade faz hoje, mas ainda não foi revisado por
            advogado.
          </span>
        </p>

        <div className="lp-legal-doc lp-legal-page">
          <h2 id="resumo">Em poucas linhas</h2>
          <ul>
            <li>Escreva sobre o Talentum: o que falta, o que não funciona, o que poderia ser diferente.</li>
            <li>Nunca publique valores, extratos, saldos ou dados de outra pessoa, nem os seus.</li>
            <li>Critique ideias, não pessoas.</li>
            <li>
              Se a moderação ocultar ou excluir algo seu, você vê o motivo e pode pedir uma revisão em até{' '}
              {APPEAL_WINDOW_DAYS} dias.
            </li>
          </ul>

          <h2 id="bem-vindo">O que é bem-vindo</h2>
          <ul>
            <li>uma melhoria que você gostaria de ver, com o problema que ela resolve;</li>
            <li>um erro que você encontrou, com os passos para repetir e o sistema que você usa;</li>
            <li>comentários que acrescentam um caso, uma dúvida ou uma alternativa à sugestão;</li>
            <li>apoio às sugestões que também ajudariam você.</li>
          </ul>
          <p>
            Para descrever um erro, use dados inventados: “uma conta com R$ 100,00” serve tão bem quanto o valor real.
          </p>

          <h2 id="removido">O que a moderação remove</h2>
          <p>
            Cada decisão cita uma das regras abaixo. O nome da regra é o mesmo que aparece para você na decisão.
          </p>

          <h3 id={r.FINANCIAL_DATA.anchor}>{r.FINANCIAL_DATA.label}</h3>
          <p>
            Valores, saldos, extratos, faturas, lançamentos, chaves Pix, números de conta ou cartão, patrimônio e capturas
            de tela de aplicativos de banco, inclusive os seus. O Talentum guarda os dados financeiros só no seu computador;
            a comunidade é pública e não deve recebê-los.
          </p>

          <h3 id={r.PERSONAL_DATA.anchor}>{r.PERSONAL_DATA.label}</h3>
          <p>
            Dados que identificam outra pessoa sem que ela tenha publicado: nome completo, e-mail, telefone, endereço, CPF
            e outros documentos, fotos ou perfis em outras redes. Também vale para os seus documentos e contatos: o seu nome
            público já assina o que você escreve.
          </p>

          <h3 id={r.ABUSE.anchor}>{r.ABUSE.label}</h3>
          <p>
            Ataques pessoais, xingamentos, ameaças, assédio, perseguição e conteúdo discriminatório por origem, raça, cor,
            etnia, religião, gênero, orientação sexual, deficiência ou idade. Discordar de uma sugestão é permitido; atacar
            quem a escreveu não é.
          </p>

          <h3 id={r.SPAM.anchor}>{r.SPAM.label}</h3>
          <p>
            Propaganda, links de afiliado, promoção de produtos ou serviços financeiros, o mesmo texto publicado várias
            vezes, publicações ou apoios automatizados e contas criadas para inflar uma sugestão.
          </p>

          <h3 id={r.ILLEGAL.anchor}>{r.ILLEGAL.label}</h3>
          <p>
            Conteúdo ilícito, golpes, pirataria, violação de direito autoral, conteúdo sexual explícito e instruções para
            invadir contas ou explorar falhas. Falha de segurança no Talentum não se publica aqui: reporte em particular
            pela{' '}
            <a href={`${REPO}/blob/main/.github/SECURITY.md`} target="_blank" rel="noreferrer noopener">
              política de segurança do repositório
            </a>
            .
          </p>

          <h3 id={r.OFF_TOPIC.anchor}>{r.OFF_TOPIC.label}</h3>
          <p>
            Conteúdo que não trata do Talentum, incluindo recomendações de investimento e pedidos de opinião sobre onde
            aplicar dinheiro. O Talentum não presta consultoria de investimentos, e a comunidade também não.
          </p>

          <h2 id="denuncias">Como denunciar</h2>
          <p>
            Com a conta conectada, use <strong>Denunciar</strong> abaixo da sugestão ou do comentário e diga o que há de
            errado. Cada pessoa denuncia o mesmo conteúdo uma vez; ninguém denuncia o próprio conteúdo. A denúncia não é
            pública e quem escreveu não sabe quem denunciou. Denunciar não remove nada sozinho: uma pessoa da moderação lê
            e decide.
          </p>

          <h2 id="moderacao">O que a moderação pode fazer</h2>
          <p>
            Moderam as pessoas a quem o mantenedor do projeto deu esse papel. As decisões são tomadas por pessoas, sem
            remoção automática. A moderação pode:
          </p>
          <ul>
            <li>
              <strong>Ocultar</strong> uma sugestão ou um comentário: o texto deixa de aparecer para outras pessoas, mas
              você continua vendo o que escreveu.
            </li>
            <li>
              <strong>Excluir</strong>: o conteúdo some para todos. O texto fica guardado por {APPEAL_WINDOW_DAYS} dias,
              só para a revisão, e depois é apagado.
            </li>
            <li>
              <strong>Encerrar uma sugestão</strong> que já foi atendida ou decidida: ela continua visível, mas não recebe
              comentários nem apoios. Encerrar não é punição.
            </li>
            <li>
              <strong>Restaurar</strong> o que foi ocultado e <strong>arquivar</strong> uma denúncia que não descreve
              uma violação.
            </li>
          </ul>
          <p>
            Hoje a moderação não suspende nem exclui contas. Cada decisão fica registrada com a regra, o motivo escrito e a
            data, e você vê esse registro em{' '}
            <a href="/comunidade/revisoes">Decisões sobre o seu conteúdo</a>, com a conta conectada. A moderação não
            vê o seu e-mail.
          </p>

          <h2 id="revisao">Como pedir revisão</h2>
          <p>
            Se você discorda de uma decisão de ocultar ou excluir algo seu, abra{' '}
            <a href="/comunidade/revisoes">Decisões sobre o seu conteúdo</a> e use <strong>Pedir revisão</strong>:
          </p>
          <ul>
            <li>cada decisão aceita um pedido, feito em até {APPEAL_WINDOW_DAYS} dias depois dela;</li>
            <li>explique em até 1.000 caracteres por que a decisão deveria mudar, sem dados financeiros ou pessoais;</li>
            <li>
              a moderação lê o seu pedido e o conteúdo original e responde: <strong>conteúdo restaurado</strong> ou{' '}
              <strong>decisão mantida</strong>, sempre com o motivo;
            </li>
            <li>
              quando há mais de uma pessoa na moderação, quem revisa deve ser outra pessoa, não quem tomou a decisão;
            </li>
            <li>se você excluir o conteúdo enquanto o pedido está aberto, o pedido é encerrado.</li>
          </ul>
          <p>
            Os pedidos são analisados por ordem de chegada. O projeto é mantido por voluntários e não há prazo garantido de
            resposta; o resultado aparece na mesma página assim que for registrado. A resposta encerra a revisão dentro da
            comunidade e não impede que você use outros meios previstos em lei.
          </p>

          <h2 id="seus-dados">Seus dados neste processo</h2>
          <ul>
            <li>O texto excluído pela moderação é apagado {APPEAL_WINDOW_DAYS} dias depois da exclusão, ou na hora em que uma revisão mantém a decisão.</li>
            <li>O pedido de revisão e a resposta da moderação são apagados 180 dias depois da resposta.</li>
            <li>Ao excluir a sua conta, os textos guardados e os pedidos de revisão são apagados na hora.</li>
          </ul>
          <p>
            O restante está na <a href="/privacidade">Política de Privacidade</a>. Estas regras completam os{' '}
            <a href="/termos">Termos de Uso</a>, seção 5.
          </p>

          <h2 id="mudancas">Mudanças nestas regras</h2>
          <p>
            Cada versão tem data própria, mostrada no topo. Decisões tomadas antes de uma mudança seguem a versão vigente na
            data da decisão.
          </p>
        </div>
      </article>
    </SiteShell>
  );
}
