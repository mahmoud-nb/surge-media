-- CreateTable
CREATE TABLE "UploadSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT,
    "owner" TEXT NOT NULL,
    "tokenId" TEXT,
    "grantId" TEXT,
    "mediaId" TEXT NOT NULL,
    "replaces" BOOLEAN NOT NULL DEFAULT false,
    "filename" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "checksum" TEXT,
    "lastModified" DATETIME,
    "request" JSONB NOT NULL,
    "chunkSize" INTEGER NOT NULL,
    "offset" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'RECEIVING',
    "lockedBy" TEXT,
    "leaseUntil" DATETIME,
    "errorCode" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "UploadPiece" (
    "sessionId" TEXT NOT NULL,
    "offset" INTEGER NOT NULL,
    "size" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,

    PRIMARY KEY ("sessionId", "offset"),
    CONSTRAINT "UploadPiece_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "UploadSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "UploadSession_owner_status_idx" ON "UploadSession"("owner", "status");

-- CreateIndex
CREATE INDEX "UploadSession_tokenId_status_idx" ON "UploadSession"("tokenId", "status");

-- CreateIndex
CREATE INDEX "UploadSession_grantId_status_idx" ON "UploadSession"("grantId", "status");

-- CreateIndex
CREATE INDEX "UploadSession_status_idx" ON "UploadSession"("status");

-- CreateIndex
CREATE INDEX "UploadSession_expiresAt_idx" ON "UploadSession"("expiresAt");
