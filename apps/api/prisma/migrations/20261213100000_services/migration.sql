-- Service lines (client 2026-12-13): Assembly, Price adjustment … sold without stock and cost.
ALTER TYPE "LineType" ADD VALUE 'SERVICE';

CREATE TABLE "Service" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "defaultPrice" DECIMAL(12,2) NOT NULL,
    "isTaxable" BOOLEAN NOT NULL DEFAULT true,
    "allowNegative" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Service_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Service_name_key" ON "Service"("name");
ALTER TABLE "Service" ADD CONSTRAINT "Service_price_nonneg" CHECK ("defaultPrice" >= 0);
CREATE TRIGGER "Service_no_delete" BEFORE DELETE ON "Service" FOR EACH ROW EXECUTE FUNCTION hcf_no_delete();
CREATE TRIGGER "Service_no_truncate" BEFORE TRUNCATE ON "Service" FOR EACH STATEMENT EXECUTE FUNCTION hcf_no_delete();

ALTER TABLE "InvoiceLine" ADD COLUMN "serviceId" UUID,
  ADD COLUMN "isTaxable" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "note" TEXT;
ALTER TABLE "QuotationLine" ADD COLUMN "serviceId" UUID,
  ADD COLUMN "isTaxable" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "note" TEXT;
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "QuotationLine" ADD CONSTRAINT "QuotationLine_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Only a service line may be below 0. (::text because a new enum value cannot be used in the
-- transaction that adds it.)
ALTER TABLE "InvoiceLine" DROP CONSTRAINT "InvoiceLine_total_nonneg";
ALTER TABLE "InvoiceLine"
  ADD CONSTRAINT "InvoiceLine_total_nonneg" CHECK ("lineTotal" >= 0 OR "lineType"::text = 'SERVICE'),
  ADD CONSTRAINT "InvoiceLine_service" CHECK (("lineType"::text = 'SERVICE') = ("serviceId" IS NOT NULL));

-- The two services of the base data (fixed ids: the seed finds them again after a rename).
INSERT INTO "Service" ("id", "name", "defaultPrice", "allowNegative") VALUES
  ('7b6c1f0a-5a51-4d0e-9a51-000000000001', 'Assembly', 75.00, false),
  ('7b6c1f0a-5a51-4d0e-9a51-000000000002', 'Price adjustment', 0.00, true);
