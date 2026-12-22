-- CreateTable
CREATE TABLE `StatsReportSubscription` (
    `userId` VARCHAR(191) NOT NULL,
    `locale` VARCHAR(191) NOT NULL,
    `lastMonth` INTEGER NOT NULL,
    `failures` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `StatsReportSubscription` ADD CONSTRAINT `StatsReportSubscription_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
