-- CreateTable
CREATE TABLE `ApiUsage` (
    `space` VARCHAR(191) NOT NULL,
    `bucket` VARCHAR(191) NOT NULL,
    `period` INTEGER NOT NULL,
    `credential` VARCHAR(191) NOT NULL,
    `route` VARCHAR(191) NOT NULL,
    `status` INTEGER NOT NULL,
    `requests` BIGINT NOT NULL DEFAULT 0,
    `durationMs` BIGINT NOT NULL DEFAULT 0,
    `under100` BIGINT NOT NULL DEFAULT 0,
    `under500` BIGINT NOT NULL DEFAULT 0,
    `under2000` BIGINT NOT NULL DEFAULT 0,

    INDEX `ApiUsage_bucket_period_idx`(`bucket`, `period`),
    INDEX `ApiUsage_credential_bucket_period_idx`(`credential`, `bucket`, `period`),
    PRIMARY KEY (`space`, `bucket`, `period`, `credential`, `route`, `status`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
