-- AlterTable
ALTER TABLE "BusinessSettings" ALTER COLUMN "returnWindowDays" SET DEFAULT 14;

-- AlterTable
ALTER TABLE "Refund" ADD COLUMN     "cashRounding" DECIMAL(4,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ReturnRecord" (
    "id" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "invoiceId" UUID NOT NULL,
    "creditNoteId" UUID,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "windowOverrideReason" TEXT,
    "refundDelivery" BOOLEAN NOT NULL DEFAULT false,
    "appliedToBalance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "refunded" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "refundMethod" "PaymentMethod",
    "createdById" UUID NOT NULL,
    "approvedById" UUID NOT NULL,

    CONSTRAINT "ReturnRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReturnRecordLine" (
    "id" UUID NOT NULL,
    "returnId" UUID NOT NULL,
    "componentId" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "condition" "StockStatus" NOT NULL,
    "locationId" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "ReturnRecordLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReturnRecord_creditNoteId_key" ON "ReturnRecord"("creditNoteId");

-- CreateIndex
CREATE INDEX "ReturnRecord_invoiceId_idx" ON "ReturnRecord"("invoiceId");

-- AddForeignKey
ALTER TABLE "ReturnRecord" ADD CONSTRAINT "ReturnRecord_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnRecord" ADD CONSTRAINT "ReturnRecord_creditNoteId_fkey" FOREIGN KEY ("creditNoteId") REFERENCES "CreditNote"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnRecord" ADD CONSTRAINT "ReturnRecord_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnRecord" ADD CONSTRAINT "ReturnRecord_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnRecordLine" ADD CONSTRAINT "ReturnRecordLine_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "ReturnRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnRecordLine" ADD CONSTRAINT "ReturnRecordLine_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "InvoiceLineComponent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnRecordLine" ADD CONSTRAINT "ReturnRecordLine_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Owner, 2026-12-02: 14 days from delivery or pickup (was 2). Shops still on the old default move.
UPDATE "BusinessSettings" SET "returnWindowDays" = 14 WHERE "returnWindowDays" = 2;

-- docs/database-rules.md: return records are never deleted; quantities and amounts are sane.
CREATE TRIGGER "ReturnRecord_no_delete" BEFORE DELETE ON "ReturnRecord" FOR EACH ROW EXECUTE FUNCTION hcf_no_delete();
CREATE TRIGGER "ReturnRecordLine_no_delete" BEFORE DELETE ON "ReturnRecordLine" FOR EACH ROW EXECUTE FUNCTION hcf_no_delete();
ALTER TABLE "ReturnRecordLine" ADD CONSTRAINT "ReturnRecordLine_quantity_positive" CHECK (quantity > 0 AND amount >= 0);
ALTER TABLE "ReturnRecord" ADD CONSTRAINT "ReturnRecord_amounts_nonneg" CHECK ("appliedToBalance" >= 0 AND refunded >= 0);
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_cash_rounding" CHECK (("cashRounding" = 0 OR method = 'CASH') AND abs("cashRounding") <= 0.02);
