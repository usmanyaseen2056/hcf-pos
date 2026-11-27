-- CreateEnum
CREATE TYPE "DamageDecision" AS ENUM ('BACK_TO_SELLABLE', 'CLEARANCE', 'RETURN_TO_SUPPLIER', 'WRITE_OFF');

-- AlterTable
ALTER TABLE "BusinessSettings" ADD COLUMN     "printLogoAssetId" UUID;

-- CreateTable
CREATE TABLE "DamagedItem" (
    "id" UUID NOT NULL,
    "skuId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID NOT NULL,
    "decision" "DamageDecision",
    "decidedAt" TIMESTAMPTZ(3),
    "decidedById" UUID,
    "closedAt" TIMESTAMPTZ(3),

    CONSTRAINT "DamagedItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DamagedItem_closedAt_idx" ON "DamagedItem"("closedAt");

-- AddForeignKey
ALTER TABLE "BusinessSettings" ADD CONSTRAINT "BusinessSettings_printLogoAssetId_fkey" FOREIGN KEY ("printLogoAssetId") REFERENCES "Asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DamagedItem" ADD CONSTRAINT "DamagedItem_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "Sku"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DamagedItem" ADD CONSTRAINT "DamagedItem_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DamagedItem" ADD CONSTRAINT "DamagedItem_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DamagedItem" ADD CONSTRAINT "DamagedItem_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Raw SQL (docs/database-rules.md)
ALTER TABLE "DamagedItem"
  ADD CONSTRAINT "DamagedItem_quantity_pos" CHECK ("quantity" > 0);
