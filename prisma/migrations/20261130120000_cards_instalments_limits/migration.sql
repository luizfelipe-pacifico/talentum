-- AlterTable
ALTER TABLE "CardBenefit" ADD COLUMN "earnCurrency" TEXT;
ALTER TABLE "CardBenefit" ADD COLUMN "earnRate" INTEGER;
ALTER TABLE "CardBenefit" ADD COLUMN "earnUsdRateCents" BIGINT;
ALTER TABLE "CardBenefit" ADD COLUMN "idempotencyKey" TEXT;

-- AlterTable
ALTER TABLE "CardStatement" ADD COLUMN "idempotencyKey" TEXT;

-- AlterTable
ALTER TABLE "CreditCard" ADD COLUMN "idempotencyKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "CardBenefit_profileId_idempotencyKey_key" ON "CardBenefit"("profileId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "CardStatement_profileId_idempotencyKey_key" ON "CardStatement"("profileId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "CreditCard_profileId_idempotencyKey_key" ON "CreditCard"("profileId", "idempotencyKey");

