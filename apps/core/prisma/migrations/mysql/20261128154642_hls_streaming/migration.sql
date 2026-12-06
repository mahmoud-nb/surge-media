-- CreateTable
CREATE TABLE `MediaStream` (
    `id` VARCHAR(191) NOT NULL,
    `mediaId` VARCHAR(191) NOT NULL,
    `protocol` VARCHAR(191) NOT NULL,
    `duration` DOUBLE NOT NULL,
    `segmentDuration` DOUBLE NOT NULL,
    `variants` JSON NOT NULL,
    `storagePrefix` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `MediaStream_storagePrefix_key`(`storagePrefix`),
    UNIQUE INDEX `MediaStream_mediaId_protocol_key`(`mediaId`, `protocol`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `MediaStream` ADD CONSTRAINT `MediaStream_mediaId_fkey` FOREIGN KEY (`mediaId`) REFERENCES `Media`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
