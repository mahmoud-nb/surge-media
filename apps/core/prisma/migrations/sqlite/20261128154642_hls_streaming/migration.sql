-- CreateTable
CREATE TABLE "MediaStream" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "mediaId" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "duration" REAL NOT NULL,
    "segmentDuration" REAL NOT NULL,
    "variants" JSONB NOT NULL,
    "storagePrefix" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MediaStream_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "MediaStream_storagePrefix_key" ON "MediaStream"("storagePrefix");

-- CreateIndex
CREATE UNIQUE INDEX "MediaStream_mediaId_protocol_key" ON "MediaStream"("mediaId", "protocol");
