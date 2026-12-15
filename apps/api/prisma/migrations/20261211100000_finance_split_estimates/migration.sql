-- Client changes 2026-12-11 (owner approved): Finance payments, split payments, one customer
-- document "Estimate" (stored with the fixed-price quotation rows, numbered E-… per kind),
-- customer name search from the first letter. Nothing is deleted.

-- CreateEnum
CREATE TYPE "QuotationKind" AS ENUM ('QUOTATION', 'ESTIMATE');

-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE 'FINANCE';

-- DropIndex
DROP INDEX "Quotation_number_key";

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "financeCompanyId" UUID,
ADD COLUMN     "financeReceivedAt" DATE,
ADD COLUMN     "financeReceivedById" UUID,
ADD COLUMN     "splitId" UUID;

-- AlterTable
ALTER TABLE "Quotation" ADD COLUMN     "kind" "QuotationKind" NOT NULL DEFAULT 'QUOTATION';

-- CreateTable
CREATE TABLE "FinanceCompany" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinanceCompany_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Payment_splitId_idx" ON "Payment"("splitId");

-- CreateIndex
CREATE INDEX "Payment_method_financeReceivedAt_idx" ON "Payment"("method", "financeReceivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Quotation_kind_number_key" ON "Quotation"("kind", "number");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_financeCompanyId_fkey" FOREIGN KEY ("financeCompanyId") REFERENCES "FinanceCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_financeReceivedById_fkey" FOREIGN KEY ("financeReceivedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ── Rules Prisma cannot express (docs/database-rules.md) ──
-- A Finance payment always names its finance company; other methods never do. Text casts: the new
-- enum value cannot be used as a literal in the transaction that adds it.
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_finance_company_chk"
  CHECK (("method"::text = 'FINANCE') = ("financeCompanyId" IS NOT NULL));
-- Finance is never pending and never rounded; only a Finance payment can be "received from finance".
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_finance_rules_chk"
  CHECK ("method"::text <> 'FINANCE' OR "status"::text <> 'PENDING_VERIFICATION');
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_finance_received_chk"
  CHECK ("financeReceivedAt" IS NULL OR "method"::text = 'FINANCE');

-- Finance companies are deactivated, never deleted.
CREATE TRIGGER "FinanceCompany_no_delete" BEFORE DELETE ON "FinanceCompany" FOR EACH ROW EXECUTE FUNCTION hcf_no_delete();
CREATE TRIGGER "FinanceCompany_no_truncate" BEFORE TRUNCATE ON "FinanceCompany" FOR EACH STATEMENT EXECUTE FUNCTION hcf_no_delete();

-- Customer search: "M" finds first OR last names starting with M (lower-case prefix, indexed).
CREATE INDEX "Customer_firstName_prefix_idx" ON "Customer" (lower("firstName") text_pattern_ops);
CREATE INDEX "Customer_lastName_prefix_idx" ON "Customer" (lower("lastName") text_pattern_ops);
