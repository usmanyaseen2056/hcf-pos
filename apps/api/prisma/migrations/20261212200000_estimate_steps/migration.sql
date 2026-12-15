-- Client 2026-12-12: estimates follow the client's Wave flow.
-- Draft → Approved → Sent → Accepted (or Rejected) → Converted, each step with who and when.
-- "Edit estimate" keeps the E-number, reopens the saved cart and marks the PDF "Revised <date>".
-- Estimates may now hold part of a set (3 of 4 chairs).
ALTER TYPE "DocStatus" ADD VALUE IF NOT EXISTS 'APPROVED' AFTER 'DRAFT';

ALTER TABLE "Quotation" ADD COLUMN "cart" JSONB;
ALTER TABLE "Quotation" ADD COLUMN "revisedAt" TIMESTAMPTZ(3);
ALTER TABLE "Quotation" ADD COLUMN "approvedAt" TIMESTAMPTZ(3);
ALTER TABLE "Quotation" ADD COLUMN "approvedById" UUID;
ALTER TABLE "Quotation" ADD COLUMN "sentAt" TIMESTAMPTZ(3);
ALTER TABLE "Quotation" ADD COLUMN "sentById" UUID;
ALTER TABLE "Quotation" ADD COLUMN "decidedAt" TIMESTAMPTZ(3);
ALTER TABLE "Quotation" ADD COLUMN "decidedById" UUID;

ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_approvedById_fkey"
  FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_sentById_fkey"
  FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_decidedById_fkey"
  FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "QuotationLine" ADD COLUMN "setItemQuantities" JSONB;
