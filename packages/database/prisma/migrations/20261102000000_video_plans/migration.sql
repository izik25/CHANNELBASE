-- AlterTable
ALTER TABLE "Episode" ADD COLUMN     "productionStartedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Plan" ADD COLUMN     "videosPerMonth" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "billingProvider" TEXT NOT NULL,
    "externalPaymentId" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Payment_externalPaymentId_key" ON "Payment"("externalPaymentId");

-- CreateIndex
CREATE INDEX "Payment_userId_idx" ON "Payment"("userId");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Episodes that already went through production before quotas existed shouldn't cost a
-- video if they're retried.
UPDATE "Episode" SET "productionStartedAt" = "updatedAt" WHERE "status" NOT IN ('IDEA', 'PLANNED');

-- The video plans sold through checkout. Production never runs the seed script, so they
-- ship with the migration. Older plans keep videosPerMonth = 0 and drop out of checkout.
INSERT INTO "Plan" ("id", "name", "priceUsd", "creditsPerMonth", "videosPerMonth", "features")
VALUES
    ('plan_starter', 'Starter', 35, 1000, 4, '["4 videos a month (1 a week)", "Channel setup, logo and branding included", "Cancel anytime"]'),
    ('plan_growth', 'Growth', 62, 2000, 8, '["8 videos a month (2 a week)", "Channel setup, logo and branding included", "Cancel anytime"]'),
    ('plan_pro', 'Pro', 88, 3000, 12, '["12 videos a month (3 a week)", "Channel setup, logo and branding included", "Cancel anytime"]')
ON CONFLICT ("name") DO UPDATE SET
    "priceUsd" = EXCLUDED."priceUsd",
    "creditsPerMonth" = EXCLUDED."creditsPerMonth",
    "videosPerMonth" = EXCLUDED."videosPerMonth",
    "features" = EXCLUDED."features";
