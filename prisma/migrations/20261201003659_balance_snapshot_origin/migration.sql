-- Origem explícita do saldo informado (docs/PRODUCT.md, L-3; docs/DATABASE.md, Open items, item 14).
--
-- `BANK_REPORTED`: o saldo foi lido de um extrato importado.
-- `USER_DECLARED`: a pessoa digitou o saldo (cadastro da conta ou "Informar saldo").
--
-- Migration aditiva: a coluna entra por ADD COLUMN e nenhuma tabela é
-- reconstruída. O CHECK é testado pelo SQLite contra as linhas existentes, e o
-- padrão `USER_DECLARED` o satisfaz. O preenchimento usa `importBatchId`, que
-- desde a migration `balance_snapshot_source` marca o saldo gravado por uma
-- importação. Um saldo importado cujo lote foi apagado fora da rota de desfazer
-- perdeu o vínculo antes desta migration e fica como `USER_DECLARED`: o banco
-- não guarda mais como distingui-lo.

-- AlterTable
ALTER TABLE "BalanceSnapshot" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'USER_DECLARED' CHECK ("source" IN ('BANK_REPORTED', 'USER_DECLARED'));

-- Backfill
UPDATE "BalanceSnapshot" SET "source" = 'BANK_REPORTED' WHERE "importBatchId" IS NOT NULL;
