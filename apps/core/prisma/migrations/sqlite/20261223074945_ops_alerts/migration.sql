-- CreateTable
CREATE TABLE "OpsAlert" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "openKey" TEXT,
    "data" JSONB,
    "openedAt" DATETIME NOT NULL,
    "seenAt" DATETIME NOT NULL,
    "notifiedAt" DATETIME,
    "resolvedAt" DATETIME,
    "closedAt" DATETIME,
    "failures" INTEGER NOT NULL DEFAULT 0
);

-- CreateTable
CREATE TABLE "OpsAlertSubscription" (
    "userId" TEXT NOT NULL PRIMARY KEY,
    "locale" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "OpsAlertSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "OpsAlert_openKey_key" ON "OpsAlert"("openKey");

-- CreateIndex
CREATE INDEX "OpsAlert_resolvedAt_idx" ON "OpsAlert"("resolvedAt");
