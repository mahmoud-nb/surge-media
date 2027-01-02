-- CreateEnum
CREATE TYPE "UploadStatus" AS ENUM ('RECEIVING', 'COMPLETING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "UploadSession" (
    "id" TEXT NOT NULL,
    "projectId" TEXT,
    "owner" TEXT NOT NULL,
    "tokenId" TEXT,
    "grantId" TEXT,
    "mediaId" TEXT NOT NULL,
    "replaces" BOOLEAN NOT NULL DEFAULT false,
    "filename" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "checksum" TEXT,
    "lastModified" TIMESTAMP(3),
    "request" JSONB NOT NULL,
    "chunkSize" INTEGER NOT NULL,
    "offset" INTEGER NOT NULL DEFAULT 0,
    "status" "UploadStatus" NOT NULL DEFAULT 'RECEIVING',
    "lockedBy" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UploadSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UploadPiece" (
    "sessionId" TEXT NOT NULL,
    "offset" INTEGER NOT NULL,
    "size" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,

    CONSTRAINT "UploadPiece_pkey" PRIMARY KEY ("sessionId","offset")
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

-- AddForeignKey
ALTER TABLE "UploadPiece" ADD CONSTRAINT "UploadPiece_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "UploadSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
