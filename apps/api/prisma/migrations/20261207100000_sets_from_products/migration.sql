-- Owner decision 2026-12-07: a set is built from single products that already exist (SetItem),
-- with a piece discount per item and one set discount; each colour version of the set (Variant)
-- has its price fixed when saved (Variant.setPrice) and names the SKU of every item (SetItemSku).
-- Set sizes (SetSize, SetSizeComponent) and "sell separately" go away: every piece is a product.
-- Existing sets are converted below (no real data yet; this keeps a developer database working).

-- ───────────────────────────── NEW COLUMNS AND TABLES ─────────────────────────────
ALTER TABLE "Product" ADD COLUMN     "setDiscountType" "DiscountType",
ADD COLUMN     "setDiscountValue" DECIMAL(12,2),
ALTER COLUMN "allowPieceRemoval" SET DEFAULT true,
ALTER COLUMN "pieceRemovalRule" SET DEFAULT 'INDIVIDUAL_PRICES';

ALTER TABLE "Variant" ADD COLUMN     "setPrice" DECIMAL(12,2);

ALTER TABLE "QuotationLine" ADD COLUMN     "removedItemIds" UUID[];

CREATE TABLE "SetItem" (
    "id" UUID NOT NULL,
    "setId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "discountType" "DiscountType",
    "discountValue" DECIMAL(12,2),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "SetItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SetItemSku" (
    "setItemId" UUID NOT NULL,
    "variantId" UUID NOT NULL,
    "skuId" UUID NOT NULL,
    "priceInSet" DECIMAL(12,2) NOT NULL,
    CONSTRAINT "SetItemSku_pkey" PRIMARY KEY ("setItemId","variantId")
);

CREATE INDEX "SetItem_itemId_idx" ON "SetItem"("itemId");
CREATE UNIQUE INDEX "SetItem_setId_itemId_key" ON "SetItem"("setId", "itemId");
CREATE INDEX "SetItemSku_skuId_idx" ON "SetItemSku"("skuId");

ALTER TABLE "SetItem" ADD CONSTRAINT "SetItem_setId_fkey" FOREIGN KEY ("setId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SetItem" ADD CONSTRAINT "SetItem_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SetItemSku" ADD CONSTRAINT "SetItemSku_setItemId_fkey" FOREIGN KEY ("setItemId") REFERENCES "SetItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SetItemSku" ADD CONSTRAINT "SetItemSku_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "Variant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SetItemSku" ADD CONSTRAINT "SetItemSku_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "Sku"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───────────────────────────── CONVERT EXISTING SETS ─────────────────────────────
-- Each piece of an old set becomes a single product "<Set> — <Piece>" that keeps its SKUs (same
-- ids, codes, stock and history). The first set size stays on the set; every other size becomes
-- its own set "<Set> (<size>)". Old sale lines are pointed at the new colour versions; issued
-- invoice lines are otherwise unchanged (the freeze trigger is paused only for this).
ALTER TABLE "InvoiceLine" DISABLE TRIGGER "InvoiceLine_frozen";

DO $$
DECLARE
  p RECORD; x RECORD; v RECORD; z RECORD; c RECORD;
  v_item UUID; v_new_variant UUID; v_set UUID; v_set_item UUID; v_set_variant UUID;
  size_no INT; pieces_total NUMERIC;
BEGIN
  CREATE TEMP TABLE piece_item (piece_id UUID, item_id UUID, old_variant UUID, new_variant UUID) ON COMMIT DROP;
  CREATE TEMP TABLE size_set (size_id UUID, set_id UUID, old_variant UUID, set_variant UUID) ON COMMIT DROP;

  FOR p IN SELECT * FROM "Product" WHERE "sellAs" = 'SET' LOOP
    -- Pieces → single products.
    FOR x IN SELECT * FROM "Piece" WHERE "productId" = p.id ORDER BY "sortOrder" LOOP
      v_item := gen_random_uuid();
      INSERT INTO "Product" (id, name, "categoryId", "supplierId", "taxCategoryId", "sellAs",
                             attributes, "mainImageId", "allowPieceRemoval", "isActive", "createdAt", "updatedAt")
      VALUES (v_item, p.name || ' — ' || x.name, p."categoryId", p."supplierId", p."taxCategoryId",
              'SINGLE', '{}', p."mainImageId", false, p."isActive", now(), now());
      UPDATE "Piece" SET "productId" = v_item, name = p.name || ' — ' || x.name, "sortOrder" = 0 WHERE id = x.id;
      FOR v IN SELECT DISTINCT va.* FROM "Variant" va JOIN "Sku" s ON s."variantId" = va.id
               WHERE s."pieceId" = x.id LOOP
        v_new_variant := gen_random_uuid();
        INSERT INTO "Variant" (id, "productId", name, "colorHex", "isActive")
        VALUES (v_new_variant, v_item, v.name, v."colorHex", v."isActive");
        UPDATE "Sku" SET "productId" = v_item, "variantId" = v_new_variant
        WHERE "pieceId" = x.id AND "variantId" = v.id;
        INSERT INTO piece_item VALUES (x.id, v_item, v.id, v_new_variant);
        -- Pieces sold alone ("Test Bistro Set — Chair"): the line's colour is now the item's.
        UPDATE "InvoiceLine" l SET "variantId" = v_new_variant
        WHERE l."lineType" = 'ITEM' AND l."variantId" = v.id
          AND EXISTS (SELECT 1 FROM "InvoiceLineComponent" ic JOIN "Sku" s ON s.id = ic."skuId"
                      WHERE ic."lineId" = l.id AND s."pieceId" = x.id);
        UPDATE "QuotationLine" q SET "variantId" = NULL
        WHERE q."lineType" = 'ITEM' AND q."variantId" = v.id;
      END LOOP;
    END LOOP;

    -- Set sizes → sets.
    size_no := 0;
    FOR z IN SELECT * FROM "SetSize" WHERE "productId" = p.id ORDER BY "sortOrder", name LOOP
      size_no := size_no + 1;
      IF size_no = 1 THEN
        v_set := p.id;
        UPDATE "Product" SET "isActive" = p."isActive" AND z."isActive" WHERE id = p.id;
      ELSE
        v_set := gen_random_uuid();
        INSERT INTO "Product" (id, name, "categoryId", "supplierId", "taxCategoryId", description, "sellAs",
                               attributes, "mainImageId", "allowPieceRemoval", "pieceRemovalRule",
                               "isActive", "createdAt", "updatedAt")
        VALUES (v_set, p.name || ' (' || z.name || ')', p."categoryId", p."supplierId", p."taxCategoryId",
                p.description, 'SET', p.attributes, p."mainImageId", p."allowPieceRemoval",
                p."pieceRemovalRule", p."isActive" AND z."isActive", now(), now());
      END IF;
      FOR v IN SELECT * FROM "Variant" WHERE "productId" = p.id LOOP
        IF size_no = 1 THEN
          v_set_variant := v.id;
        ELSE
          v_set_variant := gen_random_uuid();
          INSERT INTO "Variant" (id, "productId", name, "colorHex", "isActive")
          VALUES (v_set_variant, v_set, v.name, v."colorHex", v."isActive");
        END IF;
        UPDATE "Variant" SET "setPrice" = z.price WHERE id = v_set_variant;
        INSERT INTO size_set VALUES (z.id, v_set, v.id, v_set_variant);
      END LOOP;
      FOR c IN SELECT sc.*, pi.item_id FROM "SetSizeComponent" sc
               JOIN (SELECT DISTINCT piece_id, item_id FROM piece_item) pi ON pi.piece_id = sc."pieceId"
               JOIN "Piece" x2 ON x2.id = sc."pieceId"
               WHERE sc."setSizeId" = z.id ORDER BY x2."sortOrder" LOOP
        v_set_item := gen_random_uuid();
        INSERT INTO "SetItem" (id, "setId", "itemId", quantity, "sortOrder")
        VALUES (v_set_item, v_set, c.item_id, c.quantity,
                (SELECT count(*) FROM "SetItem" WHERE "setId" = v_set));
        INSERT INTO "SetItemSku" ("setItemId", "variantId", "skuId", "priceInSet")
        SELECT v_set_item, ss.set_variant, s.id, s.price
        FROM size_set ss
        JOIN piece_item pi ON pi.piece_id = c."pieceId" AND pi.old_variant = ss.old_variant
        JOIN "Sku" s ON s."pieceId" = c."pieceId" AND s."variantId" = pi.new_variant
        WHERE ss.size_id = z.id;
      END LOOP;
      -- The set discount = pieces' total − set price (first colour), when the set is cheaper.
      SELECT coalesce(sum(sis."priceInSet" * si.quantity), 0) INTO pieces_total
      FROM "SetItem" si JOIN "SetItemSku" sis ON sis."setItemId" = si.id
      WHERE si."setId" = v_set
        AND sis."variantId" = (SELECT set_variant FROM size_set WHERE size_id = z.id ORDER BY set_variant LIMIT 1);
      IF pieces_total > z.price THEN
        UPDATE "Product" SET "setDiscountType" = 'AMOUNT', "setDiscountValue" = pieces_total - z.price
        WHERE id = v_set;
      END IF;
      -- Old sales and quotations of this size: the line's colour version of the new set.
      UPDATE "InvoiceLine" l SET "variantId" = ss.set_variant
      FROM size_set ss WHERE l."setSizeId" = z.id AND ss.size_id = z.id AND ss.old_variant = l."variantId";
      UPDATE "QuotationLine" q SET "variantId" = ss.set_variant,
        "removedItemIds" = ARRAY(
          SELECT DISTINCT si.id FROM "SetItem" si JOIN piece_item pi ON pi.item_id = si."itemId"
          WHERE si."setId" = v_set AND pi.piece_id = ANY(q."removedPieceIds"))
      FROM size_set ss WHERE q."setSizeId" = z.id AND ss.size_id = z.id AND ss.old_variant = q."variantId";
    END LOOP;
  END LOOP;

  -- Owner, 2026-12-07: pieces may be left out of every set by default ("sold complete only" is
  -- the exception, set by hand).
  UPDATE "Product" SET "allowPieceRemoval" = true WHERE "sellAs" = 'SET';

  -- Sale-screen carts saved on estimates used set sizes: they are listed to add again instead.
  UPDATE "Estimate" SET cart = NULL WHERE cart::text LIKE '%setSizeId%';
END $$;

ALTER TABLE "InvoiceLine" ENABLE TRIGGER "InvoiceLine_frozen";

-- ───────────────────────────── DROP THE OLD SET SHAPE ─────────────────────────────
ALTER TABLE "QuotationLine" DROP CONSTRAINT "QuotationLine_setSizeId_fkey";
ALTER TABLE "InvoiceLine" DROP CONSTRAINT "InvoiceLine_setSizeId_fkey";
ALTER TABLE "QuotationLine" DROP COLUMN "removedPieceIds", DROP COLUMN "setSizeId";
ALTER TABLE "InvoiceLine" DROP COLUMN "setSizeId";
ALTER TABLE "Piece" DROP COLUMN "sellSeparately";
DROP TABLE "SetSizeComponent";
DROP TABLE "SetSize";

-- ───────────────────────────── RULES (docs/database-rules.md) ─────────────────────────────
ALTER TABLE "SetItem"
  ADD CONSTRAINT "SetItem_quantity_pos" CHECK ("quantity" > 0),
  ADD CONSTRAINT "SetItem_discount_valid" CHECK (
    ("discountType" IS NULL AND "discountValue" IS NULL) OR
    ("discountType" IS NOT NULL AND "discountValue" >= 0 AND ("discountType" = 'AMOUNT' OR "discountValue" <= 100)));
ALTER TABLE "SetItemSku"
  ADD CONSTRAINT "SetItemSku_price_nonneg" CHECK ("priceInSet" >= 0);
ALTER TABLE "Variant"
  ADD CONSTRAINT "Variant_setPrice_nonneg" CHECK ("setPrice" IS NULL OR "setPrice" >= 0);
ALTER TABLE "Product"
  ADD CONSTRAINT "Product_setDiscount_valid" CHECK (
    ("setDiscountType" IS NULL AND "setDiscountValue" IS NULL) OR
    ("setDiscountType" IS NOT NULL AND "setDiscountValue" >= 0 AND ("setDiscountType" = 'AMOUNT' OR "setDiscountValue" <= 100)));

-- A set is made of single items; each colour version names a SKU of that item.
CREATE FUNCTION hcf_set_item_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT "sellAs" FROM "Product" WHERE id = NEW."setId") <> 'SET' THEN
    RAISE EXCEPTION 'SET_SHAPE: set items belong to a set product.';
  END IF;
  IF (SELECT "sellAs" FROM "Product" WHERE id = NEW."itemId") <> 'SINGLE' THEN
    RAISE EXCEPTION 'SET_SHAPE: a set is built from single items, not from another set.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SetItem_shape" BEFORE INSERT OR UPDATE ON "SetItem"
  FOR EACH ROW EXECUTE FUNCTION hcf_set_item_check();

CREATE FUNCTION hcf_set_item_sku_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE si RECORD;
BEGIN
  SELECT * INTO si FROM "SetItem" WHERE id = NEW."setItemId";
  IF (SELECT "productId" FROM "Sku" WHERE id = NEW."skuId") <> si."itemId" THEN
    RAISE EXCEPTION 'SET_SHAPE: the SKU must be a colour of the set item.';
  END IF;
  IF (SELECT "productId" FROM "Variant" WHERE id = NEW."variantId") <> si."setId" THEN
    RAISE EXCEPTION 'SET_SHAPE: the colour version must belong to the set.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SetItemSku_shape" BEFORE INSERT OR UPDATE ON "SetItemSku"
  FOR EACH ROW EXECUTE FUNCTION hcf_set_item_sku_check();
