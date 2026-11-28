-- CreateTable
CREATE TABLE "MediaStream" (
    "id" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "duration" DOUBLE PRECISION NOT NULL,
    "segmentDuration" DOUBLE PRECISION NOT NULL,
    "variants" JSONB NOT NULL,
    "storagePrefix" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaStream_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MediaStream_storagePrefix_key" ON "MediaStream"("storagePrefix");

-- CreateIndex
CREATE UNIQUE INDEX "MediaStream_mediaId_protocol_key" ON "MediaStream"("mediaId", "protocol");

-- AddForeignKey
ALTER TABLE "MediaStream" ADD CONSTRAINT "MediaStream_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media"("id") ON DELETE CASCADE ON UPDATE CASCADE;
