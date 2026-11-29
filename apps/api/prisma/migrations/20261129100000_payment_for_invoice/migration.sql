-- The invoice a payment was taken for. A pending e-Transfer has no allocation until it is
-- confirmed, so without this the receipt and the confirmation would not know the invoice.
ALTER TABLE "Payment" ADD COLUMN "forInvoiceId" UUID;
CREATE INDEX "Payment_forInvoiceId_idx" ON "Payment"("forInvoiceId");
