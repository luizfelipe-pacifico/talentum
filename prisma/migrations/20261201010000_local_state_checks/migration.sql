-- Estados finitos e origem de importação restritos no banco local.
--
-- docs/DATABASE.md, Open items 1 e 3. Até aqui, colunas de estado eram texto
-- livre e só o código da API garantia os valores aceitos; um lote de
-- importação apagado fora da rota de desfazer deixava lançamentos sem lote.
--
-- Por que gatilhos e não CHECK de tabela. O SQLite só acrescenta um CHECK a uma
-- tabela existente reconstruindo-a (CREATE nova, INSERT SELECT, DROP, RENAME).
-- Aqui isso significaria reconstruir 17 tabelas, inclusive `Transaction`, e:
--   1. uma única linha antiga com valor fora da lista faria o INSERT SELECT
--      falhar no meio do desbloqueio, deixando o banco com parte das tabelas
--      reconstruídas (o executor roda o SQL sem transação, por causa do
--      `PRAGMA foreign_keys`);
--   2. a cópia tabela a tabela (src/server/backup/libsql-file.ts) cria as
--      tabelas, copia as linhas e só então cria índices e gatilhos; com CHECK
--      na tabela, a mesma linha antiga impediria a migração do banco em claro;
--   3. uma migration de outra frente que acrescente coluna a uma dessas
--      tabelas antes desta teria a coluna apagada pela reconstrução.
-- `BEFORE INSERT` e `BEFORE UPDATE OF <coluna>` com `RAISE(ABORT)` recusam o
-- mesmo valor que um CHECK recusaria, sem reconstruir tabela, sem DROP e sem
-- tocar em linha existente. A mensagem imita a do CHECK do SQLite.
--
-- Ficam de fora, de propósito (docs/DATABASE.md explica cada uma):
-- `TimelineEvent.kind`, `NotificationState.kind` e `ReconciliationItem.reason`
-- (vocabulários que crescem a cada funcionalidade), `Account.currency`
-- (código ISO 4217; multimoeda é decisão aberta) e as tabelas de cartão, cuja
-- restrição pertence à frente de cartões.
--
-- Uma reconstrução futura de qualquer tabela abaixo apaga os gatilhos dela;
-- tests/regression/local-states-unconstrained.test.mjs falha nesse caso.

-- Estados finitos ----------------------------------------------------------

CREATE TRIGGER "OnboardingSession_status_check_insert" BEFORE INSERT ON "OnboardingSession"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('draft', 'completed')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: OnboardingSession.status'); END;

CREATE TRIGGER "OnboardingSession_status_check_update" BEFORE UPDATE OF "status" ON "OnboardingSession"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('draft', 'completed')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: OnboardingSession.status'); END;

CREATE TRIGGER "OnboardingSession_currentStep_check_insert" BEFORE INSERT ON "OnboardingSession"
WHEN NEW."currentStep" IS NULL OR NEW."currentStep" NOT IN ('profile', 'accounts', 'position', 'review')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: OnboardingSession.currentStep'); END;

CREATE TRIGGER "OnboardingSession_currentStep_check_update" BEFORE UPDATE OF "currentStep" ON "OnboardingSession"
WHEN NEW."currentStep" IS NULL OR NEW."currentStep" NOT IN ('profile', 'accounts', 'position', 'review')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: OnboardingSession.currentStep'); END;

CREATE TRIGGER "Account_type_check_insert" BEFORE INSERT ON "Account"
WHEN NEW."type" IS NULL OR NEW."type" NOT IN ('checking', 'payment', 'savings', 'brokerage', 'wallet', 'cash')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: Account.type'); END;

CREATE TRIGGER "Account_type_check_update" BEFORE UPDATE OF "type" ON "Account"
WHEN NEW."type" IS NULL OR NEW."type" NOT IN ('checking', 'payment', 'savings', 'brokerage', 'wallet', 'cash')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: Account.type'); END;

CREATE TRIGGER "PixIdentifier_type_check_insert" BEFORE INSERT ON "PixIdentifier"
WHEN NEW."type" IS NULL OR NEW."type" NOT IN ('cpf', 'cnpj', 'phone', 'email', 'random')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: PixIdentifier.type'); END;

CREATE TRIGGER "PixIdentifier_type_check_update" BEFORE UPDATE OF "type" ON "PixIdentifier"
WHEN NEW."type" IS NULL OR NEW."type" NOT IN ('cpf', 'cnpj', 'phone', 'email', 'random')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: PixIdentifier.type'); END;

CREATE TRIGGER "PixIdentifier_source_check_insert" BEFORE INSERT ON "PixIdentifier"
WHEN NEW."source" IS NULL OR NEW."source" NOT IN ('declared', 'detected')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: PixIdentifier.source'); END;

CREATE TRIGGER "PixIdentifier_source_check_update" BEFORE UPDATE OF "source" ON "PixIdentifier"
WHEN NEW."source" IS NULL OR NEW."source" NOT IN ('declared', 'detected')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: PixIdentifier.source'); END;

CREATE TRIGGER "Category_kind_check_insert" BEFORE INSERT ON "Category"
WHEN NEW."kind" IS NULL OR NEW."kind" NOT IN ('income', 'expense', 'transfer')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: Category.kind'); END;

CREATE TRIGGER "Category_kind_check_update" BEFORE UPDATE OF "kind" ON "Category"
WHEN NEW."kind" IS NULL OR NEW."kind" NOT IN ('income', 'expense', 'transfer')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: Category.kind'); END;

CREATE TRIGGER "ImportBatch_format_check_insert" BEFORE INSERT ON "ImportBatch"
WHEN NEW."format" IS NULL OR NEW."format" NOT IN ('csv', 'ofx', 'pdf')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: ImportBatch.format'); END;

CREATE TRIGGER "ImportBatch_format_check_update" BEFORE UPDATE OF "format" ON "ImportBatch"
WHEN NEW."format" IS NULL OR NEW."format" NOT IN ('csv', 'ofx', 'pdf')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: ImportBatch.format'); END;

CREATE TRIGGER "ImportBatch_status_check_insert" BEFORE INSERT ON "ImportBatch"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('completed')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: ImportBatch.status'); END;

CREATE TRIGGER "ImportBatch_status_check_update" BEFORE UPDATE OF "status" ON "ImportBatch"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('completed')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: ImportBatch.status'); END;

CREATE TRIGGER "ImportIssue_severity_check_insert" BEFORE INSERT ON "ImportIssue"
WHEN NEW."severity" IS NULL OR NEW."severity" NOT IN ('error', 'warning')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: ImportIssue.severity'); END;

CREATE TRIGGER "ImportIssue_severity_check_update" BEFORE UPDATE OF "severity" ON "ImportIssue"
WHEN NEW."severity" IS NULL OR NEW."severity" NOT IN ('error', 'warning')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: ImportIssue.severity'); END;

CREATE TRIGGER "Transaction_status_check_insert" BEFORE INSERT ON "Transaction"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('pending', 'posted')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: Transaction.status'); END;

CREATE TRIGGER "Transaction_status_check_update" BEFORE UPDATE OF "status" ON "Transaction"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('pending', 'posted')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: Transaction.status'); END;

CREATE TRIGGER "ScheduledObligation_status_check_insert" BEFORE INSERT ON "ScheduledObligation"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('open', 'paid', 'cancelled')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: ScheduledObligation.status'); END;

CREATE TRIGGER "ScheduledObligation_status_check_update" BEFORE UPDATE OF "status" ON "ScheduledObligation"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('open', 'paid', 'cancelled')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: ScheduledObligation.status'); END;

CREATE TRIGGER "ScheduledObligation_recurrence_check_insert" BEFORE INSERT ON "ScheduledObligation"
WHEN NEW."recurrence" IS NULL OR NEW."recurrence" NOT IN ('none', 'weekly', 'monthly', 'yearly')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: ScheduledObligation.recurrence'); END;

CREATE TRIGGER "ScheduledObligation_recurrence_check_update" BEFORE UPDATE OF "recurrence" ON "ScheduledObligation"
WHEN NEW."recurrence" IS NULL OR NEW."recurrence" NOT IN ('none', 'weekly', 'monthly', 'yearly')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: ScheduledObligation.recurrence'); END;

CREATE TRIGGER "IncomeSource_frequency_check_insert" BEFORE INSERT ON "IncomeSource"
WHEN NEW."frequency" IS NULL OR NEW."frequency" NOT IN ('once', 'weekly', 'biweekly', 'monthly', 'variable')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: IncomeSource.frequency'); END;

CREATE TRIGGER "IncomeSource_frequency_check_update" BEFORE UPDATE OF "frequency" ON "IncomeSource"
WHEN NEW."frequency" IS NULL OR NEW."frequency" NOT IN ('once', 'weekly', 'biweekly', 'monthly', 'variable')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: IncomeSource.frequency'); END;

CREATE TRIGGER "MerchantRule_matchType_check_insert" BEFORE INSERT ON "MerchantRule"
WHEN NEW."matchType" IS NULL OR NEW."matchType" NOT IN ('contains', 'startsWith', 'exact')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: MerchantRule.matchType'); END;

CREATE TRIGGER "MerchantRule_matchType_check_update" BEFORE UPDATE OF "matchType" ON "MerchantRule"
WHEN NEW."matchType" IS NULL OR NEW."matchType" NOT IN ('contains', 'startsWith', 'exact')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: MerchantRule.matchType'); END;

CREATE TRIGGER "ReconciliationItem_status_check_insert" BEFORE INSERT ON "ReconciliationItem"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('pending', 'resolved')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: ReconciliationItem.status'); END;

CREATE TRIGGER "ReconciliationItem_status_check_update" BEFORE UPDATE OF "status" ON "ReconciliationItem"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('pending', 'resolved')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: ReconciliationItem.status'); END;

CREATE TRIGGER "ReconciliationDecision_kind_check_insert" BEFORE INSERT ON "ReconciliationDecision"
WHEN NEW."kind" IS NULL OR NEW."kind" NOT IN ('confirm', 'category', 'obligation', 'adjustment', 'transfer', 'rule')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: ReconciliationDecision.kind'); END;

CREATE TRIGGER "ReconciliationDecision_kind_check_update" BEFORE UPDATE OF "kind" ON "ReconciliationDecision"
WHEN NEW."kind" IS NULL OR NEW."kind" NOT IN ('confirm', 'category', 'obligation', 'adjustment', 'transfer', 'rule')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: ReconciliationDecision.kind'); END;

CREATE TRIGGER "FinancialAdjustment_kind_check_insert" BEFORE INSERT ON "FinancialAdjustment"
WHEN NEW."kind" IS NULL OR NEW."kind" NOT IN ('interest', 'fee', 'discount', 'correction')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: FinancialAdjustment.kind'); END;

CREATE TRIGGER "FinancialAdjustment_kind_check_update" BEFORE UPDATE OF "kind" ON "FinancialAdjustment"
WHEN NEW."kind" IS NULL OR NEW."kind" NOT IN ('interest', 'fee', 'discount', 'correction')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: FinancialAdjustment.kind'); END;

CREATE TRIGGER "DatabaseBackup_status_check_insert" BEFORE INSERT ON "DatabaseBackup"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('verified')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: DatabaseBackup.status'); END;

CREATE TRIGGER "DatabaseBackup_status_check_update" BEFORE UPDATE OF "status" ON "DatabaseBackup"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('verified')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: DatabaseBackup.status'); END;

CREATE TRIGGER "DatabaseBackup_kind_check_insert" BEFORE INSERT ON "DatabaseBackup"
WHEN NEW."kind" IS NULL OR NEW."kind" NOT IN ('manual', 'pre_migration', 'pre_restore', 'pre_deletion')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: DatabaseBackup.kind'); END;

CREATE TRIGGER "DatabaseBackup_kind_check_update" BEFORE UPDATE OF "kind" ON "DatabaseBackup"
WHEN NEW."kind" IS NULL OR NEW."kind" NOT IN ('manual', 'pre_migration', 'pre_restore', 'pre_deletion')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: DatabaseBackup.kind'); END;

CREATE TRIGGER "Goal_status_check_insert" BEFORE INSERT ON "Goal"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('active', 'archived')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: Goal.status'); END;

CREATE TRIGGER "Goal_status_check_update" BEFORE UPDATE OF "status" ON "Goal"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('active', 'archived')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: Goal.status'); END;

CREATE TRIGGER "GoalContribution_kind_check_insert" BEFORE INSERT ON "GoalContribution"
WHEN NEW."kind" IS NULL OR NEW."kind" NOT IN ('deposit', 'withdrawal')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: GoalContribution.kind'); END;

CREATE TRIGGER "GoalContribution_kind_check_update" BEFORE UPDATE OF "kind" ON "GoalContribution"
WHEN NEW."kind" IS NULL OR NEW."kind" NOT IN ('deposit', 'withdrawal')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: GoalContribution.kind'); END;

CREATE TRIGGER "Debt_status_check_insert" BEFORE INSERT ON "Debt"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('open', 'paid')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: Debt.status'); END;

CREATE TRIGGER "Debt_status_check_update" BEFORE UPDATE OF "status" ON "Debt"
WHEN NEW."status" IS NULL OR NEW."status" NOT IN ('open', 'paid')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: Debt.status'); END;

CREATE TRIGGER "Asset_pillar_check_insert" BEFORE INSERT ON "Asset"
WHEN NEW."pillar" IS NULL OR NEW."pillar" NOT IN ('stocks', 'real_estate', 'cash', 'international', 'outside')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: Asset.pillar'); END;

CREATE TRIGGER "Asset_pillar_check_update" BEFORE UPDATE OF "pillar" ON "Asset"
WHEN NEW."pillar" IS NULL OR NEW."pillar" NOT IN ('stocks', 'real_estate', 'cash', 'international', 'outside')
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: Asset.pillar'); END;

-- Lançamento importado e lote (Open item 1) --------------------------------
--
-- Decisão: um lançamento importado referencia o próprio lote enquanto existir,
-- e o lote só sai pela rota de desfazer (`DELETE /api/imports/:importBatchId`),
-- que apaga antes os lançamentos e o saldo que ele gravou. Assim o
-- `ON DELETE SET NULL` de `Transaction.importBatchId` nunca chega a agir.
-- Apagar o perfil inteiro continua possível: as condições olham se o dono
-- ainda existe, e na cascata a linha do dono já saiu.

CREATE TRIGGER "ImportBatch_delete_with_history" BEFORE DELETE ON "ImportBatch"
WHEN EXISTS (SELECT 1 FROM "LocalProfile" WHERE "id" = OLD."profileId")
  AND (EXISTS (SELECT 1 FROM "Transaction" WHERE "importBatchId" = OLD."id")
    OR EXISTS (SELECT 1 FROM "BalanceSnapshot" WHERE "importBatchId" = OLD."id"))
BEGIN SELECT RAISE(ABORT, 'IMPORT_BATCH_HAS_ENTRIES'); END;

CREATE TRIGGER "Transaction_importBatchId_immutable" BEFORE UPDATE OF "importBatchId" ON "Transaction"
WHEN NEW."importBatchId" IS NOT OLD."importBatchId"
  AND EXISTS (SELECT 1 FROM "LocalProfile" WHERE "id" = OLD."profileId")
BEGIN SELECT RAISE(ABORT, 'IMPORTED_TRANSACTION_BATCH_IMMUTABLE'); END;

-- Origem do saldo (Open item 14) -------------------------------------------
--
-- `BANK_REPORTED` sempre tem lote; `USER_DECLARED` nunca tem. Um saldo é um
-- fato datado e não muda de origem depois de gravado.

CREATE TRIGGER "BalanceSnapshot_source_matches_batch" BEFORE INSERT ON "BalanceSnapshot"
WHEN (NEW."source" = 'BANK_REPORTED' AND NEW."importBatchId" IS NULL)
  OR (NEW."source" = 'USER_DECLARED' AND NEW."importBatchId" IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: BalanceSnapshot.source'); END;

CREATE TRIGGER "BalanceSnapshot_source_immutable" BEFORE UPDATE OF "source", "importBatchId" ON "BalanceSnapshot"
WHEN (NEW."source" IS NOT OLD."source" OR NEW."importBatchId" IS NOT OLD."importBatchId")
  AND EXISTS (SELECT 1 FROM "Account" JOIN "LocalProfile" ON "LocalProfile"."id" = "Account"."profileId" WHERE "Account"."id" = OLD."accountId")
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: BalanceSnapshot.source'); END;
