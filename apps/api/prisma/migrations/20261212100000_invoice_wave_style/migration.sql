-- Client 2026-12-12: the invoice matches the client's own (Wave-style) invoice.
-- Website in the header, "Payment Due" date on every invoice, 80 mm receipt option off by default.
ALTER TABLE "BusinessSettings" ADD COLUMN "website" TEXT;
ALTER TABLE "BusinessSettings" ADD COLUMN "paymentDueDays" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "BusinessSettings" ADD COLUMN "thermalReceiptEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BusinessSettings" ADD CONSTRAINT "BusinessSettings_paymentDueDays_check"
  CHECK ("paymentDueDays" BETWEEN 0 AND 365);

-- Existing invoices (test data only — production starts fresh): invoice date + 30 days.
-- The frozen-invoice trigger blocks updates, so it is switched off for this one statement.
ALTER TABLE "Invoice" ADD COLUMN "paymentDueDate" DATE;
ALTER TABLE "Invoice" DISABLE TRIGGER "Invoice_frozen";
UPDATE "Invoice" SET "paymentDueDate" = ("issuedAt" AT TIME ZONE 'America/Edmonton')::date + 30;
ALTER TABLE "Invoice" ENABLE TRIGGER "Invoice_frozen";
ALTER TABLE "Invoice" ALTER COLUMN "paymentDueDate" SET NOT NULL;
