-- Client 2026-12-20 (follow-up): the invoice note is typed per bill at checkout, not a setting.
-- The setting column of 20261220100000 was never released; it goes.
ALTER TABLE "BusinessSettings" DROP COLUMN "invoiceNote";

-- Saved on the invoice when it is issued. "Invoice_frozen" lets only status, amountPaid,
-- amountCredited and notes change, so this note can never change afterwards.
ALTER TABLE "Invoice" ADD COLUMN "invoiceNote" TEXT;
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_invoiceNote_length"
  CHECK ("invoiceNote" IS NULL OR char_length("invoiceNote") BETWEEN 1 AND 150);
