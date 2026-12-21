-- AlterTable
ALTER TABLE `Media` ADD COLUMN `lastServedHour` INTEGER NULL;

-- CreateTable
CREATE TABLE `SpaceUsage` (
    `space` VARCHAR(191) NOT NULL,
    `bucket` VARCHAR(191) NOT NULL,
    `period` INTEGER NOT NULL,
    `requests` BIGINT NOT NULL DEFAULT 0,
    `notModified` BIGINT NOT NULL DEFAULT 0,
    `bytes` BIGINT NOT NULL DEFAULT 0,
    `savedBytes` BIGINT NOT NULL DEFAULT 0,
    `streamStarts` BIGINT NOT NULL DEFAULT 0,
    `bots` BIGINT NOT NULL DEFAULT 0,
    `oldVersion` BIGINT NOT NULL DEFAULT 0,
    `trashed` BIGINT NOT NULL DEFAULT 0,
    `denied` BIGINT NOT NULL DEFAULT 0,
    `generations` BIGINT NOT NULL DEFAULT 0,
    `views` BIGINT NOT NULL DEFAULT 0,
    `plays` BIGINT NOT NULL DEFAULT 0,
    `completions` BIGINT NOT NULL DEFAULT 0,
    `watchSeconds` BIGINT NOT NULL DEFAULT 0,

    INDEX `SpaceUsage_bucket_period_idx`(`bucket`, `period`),
    PRIMARY KEY (`space`, `bucket`, `period`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MediaUsage` (
    `mediaId` VARCHAR(191) NOT NULL,
    `space` VARCHAR(191) NOT NULL,
    `bucket` VARCHAR(191) NOT NULL,
    `period` INTEGER NOT NULL,
    `requests` BIGINT NOT NULL DEFAULT 0,
    `notModified` BIGINT NOT NULL DEFAULT 0,
    `bytes` BIGINT NOT NULL DEFAULT 0,
    `savedBytes` BIGINT NOT NULL DEFAULT 0,
    `streamStarts` BIGINT NOT NULL DEFAULT 0,
    `bots` BIGINT NOT NULL DEFAULT 0,
    `oldVersion` BIGINT NOT NULL DEFAULT 0,
    `trashed` BIGINT NOT NULL DEFAULT 0,
    `denied` BIGINT NOT NULL DEFAULT 0,
    `views` BIGINT NOT NULL DEFAULT 0,
    `plays` BIGINT NOT NULL DEFAULT 0,
    `q25` BIGINT NOT NULL DEFAULT 0,
    `q50` BIGINT NOT NULL DEFAULT 0,
    `q75` BIGINT NOT NULL DEFAULT 0,
    `completions` BIGINT NOT NULL DEFAULT 0,
    `watchSeconds` BIGINT NOT NULL DEFAULT 0,
    `playbackErrors` BIGINT NOT NULL DEFAULT 0,

    INDEX `MediaUsage_space_bucket_period_idx`(`space`, `bucket`, `period`),
    INDEX `MediaUsage_bucket_period_idx`(`bucket`, `period`),
    PRIMARY KEY (`mediaId`, `space`, `bucket`, `period`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `UsageBreakdown` (
    `space` VARCHAR(191) NOT NULL,
    `bucket` VARCHAR(191) NOT NULL,
    `period` INTEGER NOT NULL,
    `dimension` VARCHAR(191) NOT NULL,
    `value` VARCHAR(191) NOT NULL,
    `requests` BIGINT NOT NULL DEFAULT 0,
    `bytes` BIGINT NOT NULL DEFAULT 0,

    INDEX `UsageBreakdown_bucket_period_idx`(`bucket`, `period`),
    PRIMARY KEY (`space`, `bucket`, `period`, `dimension`, `value`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Media_projectId_lastServedHour_idx` ON `Media`(`projectId`, `lastServedHour`);
