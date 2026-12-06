-- CreateEnum
CREATE TYPE "BelowFloorApprover" AS ENUM ('OWNER_ONLY', 'MANAGER_OR_OWNER');

-- AlterTable
ALTER TABLE "BusinessSettings" ADD COLUMN     "belowFloorApprover" "BelowFloorApprover" NOT NULL DEFAULT 'OWNER_ONLY';

-- AlterTable
ALTER TABLE "Estimate" ADD COLUMN     "cart" JSONB;

