-- CreateTable
CREATE TABLE "OpsAlert" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "openKey" TEXT,
    "data" JSONB,
    "openedAt" TIMESTAMP(3) NOT NULL,
    "seenAt" TIMESTAMP(3) NOT NULL,
    "notifiedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "failures" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "OpsAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpsAlertSubscription" (
    "userId" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OpsAlertSubscription_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "OpsAlert_openKey_key" ON "OpsAlert"("openKey");

-- CreateIndex
CREATE INDEX "OpsAlert_resolvedAt_idx" ON "OpsAlert"("resolvedAt");

-- AddForeignKey
ALTER TABLE "OpsAlertSubscription" ADD CONSTRAINT "OpsAlertSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
