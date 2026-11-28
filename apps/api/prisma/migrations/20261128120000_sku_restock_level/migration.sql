-- "Re-stock to": the level the Re-stock list suggests topping a SKU up to (0 = not set).
ALTER TABLE "Sku" ADD COLUMN "restockLevel" INTEGER NOT NULL DEFAULT 0;

-- docs/database-rules.md: Sku amounts and levels are never negative.
ALTER TABLE "Sku" DROP CONSTRAINT "Sku_amounts_nonneg";
ALTER TABLE "Sku"
  ADD CONSTRAINT "Sku_amounts_nonneg" CHECK ("price" >= 0 AND "avgCost" >= 0 AND "lowStockLevel" >= 0 AND "restockLevel" >= 0);
