-- CreateTable
CREATE TABLE "StatsReportSubscription" (
    "userId" TEXT NOT NULL PRIMARY KEY,
    "locale" TEXT NOT NULL,
    "lastMonth" INTEGER NOT NULL,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "StatsReportSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
