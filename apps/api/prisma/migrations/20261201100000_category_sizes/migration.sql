-- A category's pieces have width × depth × height (default), or a size from its own list instead
-- (owner, 2026-12-01: Beds use Single, Double, Queen, King/Master).
ALTER TABLE "Category" ADD COLUMN "usesDimensions" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Category" ADD COLUMN "sizeOptions" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Beds (if the category exists already): sizes instead of W × D × H; the size moves from the
-- category detail "Size" to each piece, so that detail is no longer asked for.
UPDATE "Category"
SET "usesDimensions" = false, "sizeOptions" = ARRAY['Single', 'Double', 'Queen', 'King/Master']
WHERE name = 'Beds';
DELETE FROM "CategoryAttribute"
WHERE name = 'Size' AND "categoryId" IN (SELECT id FROM "Category" WHERE name = 'Beds');
