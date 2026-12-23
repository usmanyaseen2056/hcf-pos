-- Owner 2026-12-22: pieces made in Add set are shown only inside their set.
-- "Also sell on its own" is on for every product that exists ...
ALTER TABLE "Product" ADD COLUMN "sellOnItsOwn" BOOLEAN NOT NULL DEFAULT true;

-- ... except the pieces Add set made: a single item of a set, named "<set name> — <piece>".
UPDATE "Product" p
SET "sellOnItsOwn" = false
WHERE p."sellAs" = 'SINGLE'
  AND EXISTS (
    SELECT 1
    FROM "SetItem" si
    JOIN "Product" s ON s.id = si."setId"
    WHERE si."itemId" = p.id
      AND left(p.name, length(s.name) + 3) = s.name || ' — '
  );
