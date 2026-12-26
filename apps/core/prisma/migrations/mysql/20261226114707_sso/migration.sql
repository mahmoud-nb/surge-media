-- AlterTable
ALTER TABLE `User` ADD COLUMN `emergencyLogin` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `Session` ADD COLUMN `identityId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `UserIdentity` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `identityKey` VARCHAR(191) NOT NULL,
    `issuer` VARCHAR(191) NOT NULL,
    `subject` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastLoginAt` DATETIME(3) NULL,

    UNIQUE INDEX `UserIdentity_identityKey_key`(`identityKey`),
    INDEX `UserIdentity_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Session_identityId_idx` ON `Session`(`identityId`);

-- AddForeignKey
ALTER TABLE `UserIdentity` ADD CONSTRAINT `UserIdentity_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Session` ADD CONSTRAINT `Session_identityId_fkey` FOREIGN KEY (`identityId`) REFERENCES `UserIdentity`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
