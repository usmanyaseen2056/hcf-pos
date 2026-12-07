-- Phase 10: backups and uploads to the Owner's Google Drive.

-- AlterTable
ALTER TABLE "OutboxEvent" ADD COLUMN     "nextAttemptAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "BackupJob" ADD COLUMN     "encrypted" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "fileName" TEXT,
ADD COLUMN     "startedById" UUID;

-- CreateTable
CREATE TABLE "BackupSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "closingTime" TEXT NOT NULL DEFAULT '21:00',
    "usbFolder" TEXT,
    "keySalt" TEXT,
    "keyEnc" TEXT,
    "keySetAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "BackupSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DriveConnection" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "accountEmail" TEXT NOT NULL,
    "refreshTokenEnc" TEXT NOT NULL,
    "connectedAt" TIMESTAMPTZ(3) NOT NULL,
    "connectedById" UUID NOT NULL,
    "needsReconnect" BOOLEAN NOT NULL DEFAULT false,
    "lastUploadAt" TIMESTAMPTZ(3),
    "lastError" TEXT,

    CONSTRAINT "DriveConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DriveFile" (
    "path" TEXT NOT NULL,
    "driveId" TEXT NOT NULL,
    "uploadedAt" TIMESTAMPTZ(3) NOT NULL,
    "sizeBytes" BIGINT,

    CONSTRAINT "DriveFile_pkey" PRIMARY KEY ("path")
);

-- ───── docs/database-rules.md (Phase 10) ─────
-- One row each, and a closing time the scheduler can read.
ALTER TABLE "BackupSettings"
  ADD CONSTRAINT "BackupSettings_single_row" CHECK (id = 1),
  ADD CONSTRAINT "BackupSettings_closing_time" CHECK ("closingTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE "DriveConnection"
  ADD CONSTRAINT "DriveConnection_single_row" CHECK (id = 1);
