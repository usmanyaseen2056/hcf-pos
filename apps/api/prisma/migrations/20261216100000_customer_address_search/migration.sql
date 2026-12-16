-- Customers page: search by street, city or postal code (owner 2026-12-16). An index only: no data
-- is changed. The expressions must stay exactly as CustomersService.search writes them.
CREATE INDEX "CustomerAddress_search_idx" ON "CustomerAddress" USING GIN (
  lower(line1 || ' ' || coalesce(line2, '') || ' ' || city || ' ' || "postalCode") gin_trgm_ops,
  replace(lower("postalCode"), ' ', '') gin_trgm_ops
) WITH (fastupdate = off);
