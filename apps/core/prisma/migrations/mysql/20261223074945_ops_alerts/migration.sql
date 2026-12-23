-- CreateTable
CREATE TABLE `OpsAlert` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `openKey` VARCHAR(191) NULL,
    `data` JSON NULL,
    `openedAt` DATETIME(3) NOT NULL,
    `seenAt` DATETIME(3) NOT NULL,
    `notifiedAt` DATETIME(3) NULL,
    `resolvedAt` DATETIME(3) NULL,
    `closedAt` DATETIME(3) NULL,
    `failures` INTEGER NOT NULL DEFAULT 0,

    UNIQUE INDEX `OpsAlert_openKey_key`(`openKey`),
    INDEX `OpsAlert_resolvedAt_idx`(`resolvedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OpsAlertSubscription` (
    `userId` VARCHAR(191) NOT NULL,
    `locale` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `OpsAlertSubscription` ADD CONSTRAINT `OpsAlertSubscription_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
