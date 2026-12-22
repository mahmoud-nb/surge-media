-- CreateTable
CREATE TABLE "StatsReportSubscription" (
    "userId" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "lastMonth" INTEGER NOT NULL,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StatsReportSubscription_pkey" PRIMARY KEY ("userId")
);

-- AddForeignKey
ALTER TABLE "StatsReportSubscription" ADD CONSTRAINT "StatsReportSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
