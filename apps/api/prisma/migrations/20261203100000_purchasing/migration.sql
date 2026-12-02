-- AlterTable
ALTER TABLE "SupplierBill" ADD COLUMN     "amountCredited" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "SupplierReturn" ADD COLUMN     "subtotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxTotal" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "SupplierCreditAllocation" (
    "returnId" UUID NOT NULL,
    "billId" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierCreditAllocation_pkey" PRIMARY KEY ("returnId","billId")
);

-- AddForeignKey
ALTER TABLE "SupplierCreditAllocation" ADD CONSTRAINT "SupplierCreditAllocation_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "SupplierReturn"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierCreditAllocation" ADD CONSTRAINT "SupplierCreditAllocation_billId_fkey" FOREIGN KEY ("billId") REFERENCES "SupplierBill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ───── docs/database-rules.md (Phase 08: purchases and suppliers) ─────

ALTER TABLE "PurchaseOrderLine"
  ADD CONSTRAINT "PurchaseOrderLine_quantities" CHECK (quantity > 0 AND "receivedQty" BETWEEN 0 AND quantity),
  ADD CONSTRAINT "PurchaseOrderLine_cost_nonneg" CHECK ("unitCost" >= 0);

ALTER TABLE "GoodsReceiptLine"
  ADD CONSTRAINT "GoodsReceiptLine_quantities" CHECK (quantity >= 0 AND "damagedQty" >= 0 AND quantity + "damagedQty" > 0),
  ADD CONSTRAINT "GoodsReceiptLine_cost_nonneg" CHECK ("unitCost" >= 0);

ALTER TABLE "SupplierBill"
  ADD CONSTRAINT "SupplierBill_totals" CHECK (subtotal > 0 AND "taxTotal" >= 0 AND "taxTotal" <= subtotal AND total = subtotal + "taxTotal"),
  ADD CONSTRAINT "SupplierBill_paid_range" CHECK ("amountPaid" >= 0 AND "amountCredited" >= 0 AND "amountPaid" + "amountCredited" <= total);

ALTER TABLE "SupplierPayment"
  ADD CONSTRAINT "SupplierPayment_amount_pos" CHECK (amount > 0);

ALTER TABLE "SupplierReturn"
  ADD CONSTRAINT "SupplierReturn_totals" CHECK (subtotal > 0 AND "taxTotal" >= 0 AND "creditAmount" = subtotal + "taxTotal");

ALTER TABLE "SupplierReturnLine"
  ADD CONSTRAINT "SupplierReturnLine_quantity_pos" CHECK (quantity > 0 AND "unitCost" >= 0);

ALTER TABLE "SupplierCreditAllocation"
  ADD CONSTRAINT "SupplierCreditAllocation_amount_pos" CHECK (amount > 0);

-- Never deleted: reverse, void or credit instead.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['SupplierPaymentAllocation', 'SupplierReturn', 'SupplierReturnLine', 'SupplierCreditAllocation'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION hcf_no_delete()', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION hcf_no_delete()', t || '_no_truncate', t);
  END LOOP;
END;
$$;

-- A bill is entered once: only what paying, crediting or voiding it changes may change afterwards.
CREATE FUNCTION hcf_supplier_bill_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['status', 'amountPaid', 'amountCredited', 'dueDate'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'amountPaid', 'amountCredited', 'dueDate']) THEN
    RAISE EXCEPTION 'BILL_FROZEN: supplier bill % cannot be changed; void it and enter it again.', OLD."supplierBillNo";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "SupplierBill_frozen" BEFORE UPDATE ON "SupplierBill" FOR EACH ROW EXECUTE FUNCTION hcf_supplier_bill_frozen();

-- Goods receipts and their lines never change once saved.
CREATE TRIGGER "GoodsReceipt_append_only" BEFORE UPDATE ON "GoodsReceipt" FOR EACH ROW EXECUTE FUNCTION hcf_append_only();
CREATE TRIGGER "GoodsReceiptLine_append_only" BEFORE UPDATE ON "GoodsReceiptLine" FOR EACH ROW EXECUTE FUNCTION hcf_append_only();

-- A payment is never shared out for more than its amount; a supplier credit never for more than it is.
CREATE FUNCTION hcf_supplier_allocation_limits() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  limit_amount numeric;
BEGIN
  IF TG_TABLE_NAME = 'SupplierPaymentAllocation' THEN
    SELECT amount INTO limit_amount FROM "SupplierPayment" WHERE id = NEW."paymentId" FOR UPDATE;
    IF (SELECT sum(amount) FROM "SupplierPaymentAllocation" WHERE "paymentId" = NEW."paymentId") > limit_amount THEN
      RAISE EXCEPTION 'ALLOCATION_LIMIT: allocations exceed the supplier payment (%).', limit_amount;
    END IF;
  ELSE
    SELECT "creditAmount" INTO limit_amount FROM "SupplierReturn" WHERE id = NEW."returnId" FOR UPDATE;
    IF (SELECT sum(amount) FROM "SupplierCreditAllocation" WHERE "returnId" = NEW."returnId") > limit_amount THEN
      RAISE EXCEPTION 'ALLOCATION_LIMIT: more than the supplier credit (%) applied to bills.', limit_amount;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER "SupplierPaymentAllocation_limits" AFTER INSERT OR UPDATE ON "SupplierPaymentAllocation"
  FOR EACH ROW EXECUTE FUNCTION hcf_supplier_allocation_limits();
CREATE TRIGGER "SupplierCreditAllocation_limits" AFTER INSERT OR UPDATE ON "SupplierCreditAllocation"
  FOR EACH ROW EXECUTE FUNCTION hcf_supplier_allocation_limits();
