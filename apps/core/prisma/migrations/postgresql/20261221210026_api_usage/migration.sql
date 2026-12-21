-- CreateTable
CREATE TABLE "ApiUsage" (
    "space" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "period" INTEGER NOT NULL,
    "credential" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "requests" BIGINT NOT NULL DEFAULT 0,
    "durationMs" BIGINT NOT NULL DEFAULT 0,
    "under100" BIGINT NOT NULL DEFAULT 0,
    "under500" BIGINT NOT NULL DEFAULT 0,
    "under2000" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "ApiUsage_pkey" PRIMARY KEY ("space","bucket","period","credential","route","status")
);

-- CreateIndex
CREATE INDEX "ApiUsage_bucket_period_idx" ON "ApiUsage"("bucket", "period");

-- CreateIndex
CREATE INDEX "ApiUsage_credential_bucket_period_idx" ON "ApiUsage"("credential", "bucket", "period");
