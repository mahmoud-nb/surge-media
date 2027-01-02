-- CreateTable
CREATE TABLE `UploadSession` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NULL,
    `owner` VARCHAR(191) NOT NULL,
    `tokenId` VARCHAR(191) NULL,
    `grantId` VARCHAR(191) NULL,
    `mediaId` VARCHAR(191) NOT NULL,
    `replaces` BOOLEAN NOT NULL DEFAULT false,
    `filename` VARCHAR(191) NOT NULL,
    `size` INTEGER NOT NULL,
    `checksum` VARCHAR(191) NULL,
    `lastModified` DATETIME(3) NULL,
    `request` JSON NOT NULL,
    `chunkSize` INTEGER NOT NULL,
    `offset` INTEGER NOT NULL DEFAULT 0,
    `status` ENUM('RECEIVING', 'COMPLETING', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'RECEIVING',
    `lockedBy` VARCHAR(191) NULL,
    `leaseUntil` DATETIME(3) NULL,
    `errorCode` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expiresAt` DATETIME(3) NOT NULL,

    INDEX `UploadSession_owner_status_idx`(`owner`, `status`),
    INDEX `UploadSession_tokenId_status_idx`(`tokenId`, `status`),
    INDEX `UploadSession_grantId_status_idx`(`grantId`, `status`),
    INDEX `UploadSession_status_idx`(`status`),
    INDEX `UploadSession_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `UploadPiece` (
    `sessionId` VARCHAR(191) NOT NULL,
    `offset` INTEGER NOT NULL,
    `size` INTEGER NOT NULL,
    `storageKey` VARCHAR(191) NOT NULL,

    PRIMARY KEY (`sessionId`, `offset`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `UploadPiece` ADD CONSTRAINT `UploadPiece_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `UploadSession`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
