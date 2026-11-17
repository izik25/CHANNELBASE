-- The per-channel "monthly spend limit" was never enforced; the admin spend guard replaces it.
ALTER TABLE "Channel" DROP COLUMN "monthlySpendLimitUsd";

-- CreateTable
CREATE TABLE "PlatformSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformSetting_pkey" PRIMARY KEY ("key")
);
