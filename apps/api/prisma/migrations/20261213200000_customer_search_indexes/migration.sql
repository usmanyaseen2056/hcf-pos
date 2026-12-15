-- Faster customer search (2026-12-13). Indexes only: no data is changed.
-- The expressions must stay exactly as CustomersService.search writes them, or they are not used.

-- "contains", "spelled closely" (pg_trgm), email and phone digits. fastupdate = off: a new customer
-- goes straight into the index, so searching never has to read a waiting list first.
CREATE INDEX "Customer_search_text_idx" ON "Customer" USING GIN (
  lower("firstName" || ' ' || coalesce("lastName", '')) gin_trgm_ops,
  lower("firstName") gin_trgm_ops,
  lower(coalesce("lastName", '')) gin_trgm_ops,
  lower(coalesce(email, '')) gin_trgm_ops,
  regexp_replace(coalesce(phone, ''), '\D', '', 'g') gin_trgm_ops
) WITH (fastupdate = off);

-- The order of the list (A→Z), so a search that matches thousands can stop after the first 100.
CREATE INDEX "Customer_name_order_idx" ON "Customer" (lower("firstName"), lower(coalesce("lastName", '')), id);
