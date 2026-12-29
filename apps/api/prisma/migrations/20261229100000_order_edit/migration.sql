-- "Edit order" (client 2026-12-29, calculations §23). The issued invoices never change: an edit
-- takes pieces off on credit notes (reason ORDER_EDITED) and puts the new or changed items on one
-- new invoice; OrderEdit links them, for the order history.
-- AlterEnum
ALTER TYPE "CreditReason" ADD VALUE 'ORDER_EDITED';

-- AlterTable
ALTER TABLE "CreditNote" ADD COLUMN     "orderEditId" UUID;

-- CreateTable
CREATE TABLE "OrderEdit" (
    "id" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "orderInvoiceId" UUID NOT NULL,
    "startedFromId" UUID NOT NULL,
    "newInvoiceId" UUID,
    "creditPaymentId" UUID,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "changes" JSONB NOT NULL,
    "createdById" UUID NOT NULL,
    "approvedById" UUID NOT NULL,

    CONSTRAINT "OrderEdit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OrderEdit_newInvoiceId_key" ON "OrderEdit"("newInvoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderEdit_creditPaymentId_key" ON "OrderEdit"("creditPaymentId");

-- CreateIndex
CREATE INDEX "OrderEdit_orderInvoiceId_idx" ON "OrderEdit"("orderInvoiceId");

-- AddForeignKey
ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_orderEditId_fkey" FOREIGN KEY ("orderEditId") REFERENCES "OrderEdit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderEdit" ADD CONSTRAINT "OrderEdit_orderInvoiceId_fkey" FOREIGN KEY ("orderInvoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderEdit" ADD CONSTRAINT "OrderEdit_startedFromId_fkey" FOREIGN KEY ("startedFromId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderEdit" ADD CONSTRAINT "OrderEdit_newInvoiceId_fkey" FOREIGN KEY ("newInvoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderEdit" ADD CONSTRAINT "OrderEdit_creditPaymentId_fkey" FOREIGN KEY ("creditPaymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderEdit" ADD CONSTRAINT "OrderEdit_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderEdit" ADD CONSTRAINT "OrderEdit_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Edits are part of the money trail: never deleted (docs/database-rules.md).
CREATE TRIGGER "OrderEdit_no_delete" BEFORE DELETE ON "OrderEdit" FOR EACH ROW EXECUTE FUNCTION hcf_no_delete();
CREATE TRIGGER "OrderEdit_no_truncate" BEFORE TRUNCATE ON "OrderEdit" FOR EACH STATEMENT EXECUTE FUNCTION hcf_no_delete();

-- The new "Edit order" permission (owner 2026-12-29): Owner and Manager by default. A shop already
-- set up gets it here (a new install from the base seed).
INSERT INTO "Permission" ("code", "description")
VALUES ('EDIT_ORDER', 'Edit an order before delivery (credit note + new invoice); approve edits with a PIN')
ON CONFLICT ("code") DO NOTHING;
INSERT INTO "RolePermission" ("roleId", "permissionCode")
SELECT r."id", 'EDIT_ORDER' FROM "Role" r WHERE r."name" IN ('Owner', 'Manager')
ON CONFLICT DO NOTHING;
