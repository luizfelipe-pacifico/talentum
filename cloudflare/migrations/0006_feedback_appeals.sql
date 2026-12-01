-- Pedido de revisão de decisões da moderação (Stage 20; docs/DATABASE.md,
-- Community; docs/SECURITY.md, Feedback community).
--
-- Cada decisão de ocultar ou excluir cita uma regra publicada em
-- /comunidade/regras. Quem escreveu o conteúdo pode pedir UMA revisão por
-- decisão (UNIQUE em moderation_action_id), em até 30 dias. Nenhuma coluna
-- guarda e-mail, IP, token ou valor financeiro; o texto do pedido e a resposta
-- da moderação são apagados pelo cron 180 dias depois da decisão.

-- Regra citada na decisão (fundamento da "statement of reasons"). Nula nas
-- decisões anteriores a esta migration e nas que não removem conteúdo.
ALTER TABLE moderation_actions ADD COLUMN rule TEXT
  CHECK (rule IS NULL OR rule IN ('FINANCIAL_DATA', 'PERSONAL_DATA', 'ABUSE', 'SPAM', 'ILLEGAL', 'OFF_TOPIC'));

CREATE TABLE feedback_appeals (
  id TEXT PRIMARY KEY NOT NULL,
  moderation_action_id TEXT NOT NULL UNIQUE,
  appellant_user_id TEXT NOT NULL,
  statement TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'UPHELD', 'RESTORED', 'WITHDRAWN')),
  response TEXT,
  decided_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  decided_at TEXT,
  FOREIGN KEY (moderation_action_id) REFERENCES moderation_actions(id) ON DELETE CASCADE,
  FOREIGN KEY (appellant_user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (decided_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX idx_feedback_appeals_status_created ON feedback_appeals(status, created_at);
CREATE INDEX idx_feedback_appeals_appellant ON feedback_appeals(appellant_user_id);
CREATE INDEX idx_feedback_appeals_decided ON feedback_appeals(decided_at);
-- Decisões por alvo: a lista da autora e a checagem de "decisão mais recente".
CREATE INDEX idx_moderation_actions_post ON moderation_actions(post_id, created_at);
CREATE INDEX idx_moderation_actions_comment ON moderation_actions(comment_id, created_at);
