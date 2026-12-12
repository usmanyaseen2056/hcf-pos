-- Client change requests 2026-12-08 (owner OK): supplier files (6) and delivery company details (8).

-- AlterTable
ALTER TABLE "DeliveryPerson" ADD COLUMN     "address" TEXT,
ADD COLUMN     "email" TEXT,
ADD COLUMN     "notes" TEXT;

-- CreateTable
CREATE TABLE "SupplierFile" (
    "id" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "fileName" TEXT NOT NULL,
    "note" TEXT,
    "uploadedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "uploadedById" UUID NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "deactivatedAt" TIMESTAMPTZ(3),
    "deactivatedById" UUID,

    CONSTRAINT "SupplierFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupplierFile_supplierId_isActive_idx" ON "SupplierFile"("supplierId", "isActive");

-- AddForeignKey
ALTER TABLE "SupplierFile" ADD CONSTRAINT "SupplierFile_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierFile" ADD CONSTRAINT "SupplierFile_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierFile" ADD CONSTRAINT "SupplierFile_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierFile" ADD CONSTRAINT "SupplierFile_deactivatedById_fkey" FOREIGN KEY ("deactivatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Supplier files are deactivated, never deleted (docs/database-rules.md rule 2).
CREATE TRIGGER "SupplierFile_no_delete" BEFORE DELETE ON "SupplierFile" FOR EACH ROW EXECUTE FUNCTION hcf_no_delete();
CREATE TRIGGER "SupplierFile_no_truncate" BEFORE TRUNCATE ON "SupplierFile" FOR EACH STATEMENT EXECUTE FUNCTION hcf_no_delete();
