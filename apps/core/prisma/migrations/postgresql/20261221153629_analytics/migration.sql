-- AlterTable
ALTER TABLE "Media" ADD COLUMN     "lastServedHour" INTEGER;

-- CreateTable
CREATE TABLE "SpaceUsage" (
    "space" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "period" INTEGER NOT NULL,
    "requests" BIGINT NOT NULL DEFAULT 0,
    "notModified" BIGINT NOT NULL DEFAULT 0,
    "bytes" BIGINT NOT NULL DEFAULT 0,
    "savedBytes" BIGINT NOT NULL DEFAULT 0,
    "streamStarts" BIGINT NOT NULL DEFAULT 0,
    "bots" BIGINT NOT NULL DEFAULT 0,
    "oldVersion" BIGINT NOT NULL DEFAULT 0,
    "trashed" BIGINT NOT NULL DEFAULT 0,
    "denied" BIGINT NOT NULL DEFAULT 0,
    "generations" BIGINT NOT NULL DEFAULT 0,
    "views" BIGINT NOT NULL DEFAULT 0,
    "plays" BIGINT NOT NULL DEFAULT 0,
    "completions" BIGINT NOT NULL DEFAULT 0,
    "watchSeconds" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "SpaceUsage_pkey" PRIMARY KEY ("space","bucket","period")
);

-- CreateTable
CREATE TABLE "MediaUsage" (
    "mediaId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "period" INTEGER NOT NULL,
    "requests" BIGINT NOT NULL DEFAULT 0,
    "notModified" BIGINT NOT NULL DEFAULT 0,
    "bytes" BIGINT NOT NULL DEFAULT 0,
    "savedBytes" BIGINT NOT NULL DEFAULT 0,
    "streamStarts" BIGINT NOT NULL DEFAULT 0,
    "bots" BIGINT NOT NULL DEFAULT 0,
    "oldVersion" BIGINT NOT NULL DEFAULT 0,
    "trashed" BIGINT NOT NULL DEFAULT 0,
    "denied" BIGINT NOT NULL DEFAULT 0,
    "views" BIGINT NOT NULL DEFAULT 0,
    "plays" BIGINT NOT NULL DEFAULT 0,
    "q25" BIGINT NOT NULL DEFAULT 0,
    "q50" BIGINT NOT NULL DEFAULT 0,
    "q75" BIGINT NOT NULL DEFAULT 0,
    "completions" BIGINT NOT NULL DEFAULT 0,
    "watchSeconds" BIGINT NOT NULL DEFAULT 0,
    "playbackErrors" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "MediaUsage_pkey" PRIMARY KEY ("mediaId","space","bucket","period")
);

-- CreateTable
CREATE TABLE "UsageBreakdown" (
    "space" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "period" INTEGER NOT NULL,
    "dimension" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "requests" BIGINT NOT NULL DEFAULT 0,
    "bytes" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "UsageBreakdown_pkey" PRIMARY KEY ("space","bucket","period","dimension","value")
);

-- CreateIndex
CREATE INDEX "SpaceUsage_bucket_period_idx" ON "SpaceUsage"("bucket", "period");

-- CreateIndex
CREATE INDEX "MediaUsage_space_bucket_period_idx" ON "MediaUsage"("space", "bucket", "period");

-- CreateIndex
CREATE INDEX "MediaUsage_bucket_period_idx" ON "MediaUsage"("bucket", "period");

-- CreateIndex
CREATE INDEX "UsageBreakdown_bucket_period_idx" ON "UsageBreakdown"("bucket", "period");

-- CreateIndex
CREATE INDEX "Media_projectId_lastServedHour_idx" ON "Media"("projectId", "lastServedHour");
