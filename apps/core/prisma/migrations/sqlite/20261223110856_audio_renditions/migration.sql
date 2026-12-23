-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_MediaRendition" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "mediaId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "container" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "codecs" TEXT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "duration" REAL NOT NULL,
    "bitrate" INTEGER NOT NULL,
    "size" INTEGER NOT NULL,
    "checksum" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MediaRendition_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_MediaRendition" ("bitrate", "checksum", "codecs", "container", "createdAt", "duration", "height", "id", "mediaId", "mimeType", "name", "size", "storageKey", "width") SELECT "bitrate", "checksum", "codecs", "container", "createdAt", "duration", "height", "id", "mediaId", "mimeType", "name", "size", "storageKey", "width" FROM "MediaRendition";
DROP TABLE "MediaRendition";
ALTER TABLE "new_MediaRendition" RENAME TO "MediaRendition";
CREATE UNIQUE INDEX "MediaRendition_storageKey_key" ON "MediaRendition"("storageKey");
CREATE UNIQUE INDEX "MediaRendition_mediaId_name_key" ON "MediaRendition"("mediaId", "name");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
