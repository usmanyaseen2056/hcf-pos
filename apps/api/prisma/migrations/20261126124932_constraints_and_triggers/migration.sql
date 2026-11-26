-- Database rules that Prisma cannot express (docs/database-rules.md).
-- The database itself refuses bad data, even if the API is bypassed.
-- Rule errors raised by triggers start with a code (e.g. "NO_DELETE:") so the API can map them.

-- ───────────────────────────── EXTENSIONS ─────────────────────────────
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ───────────────────────────── SEARCH INDEXES (declared in schema.prisma) ─────────────────────────────
-- CreateIndex
CREATE INDEX "Customer_search_trgm_idx" ON "Customer" USING GIN ("firstName" gin_trgm_ops, "lastName" gin_trgm_ops, "phone" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Product_name_trgm_idx" ON "Product" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Sku_code_trgm_idx" ON "Sku" USING GIN ("code" gin_trgm_ops);

-- ───────────────────────────── INDEXES PRISMA CANNOT DECLARE ─────────────────────────────
CREATE INDEX "Customer_email_lower_idx" ON "Customer" (lower("email"));
CREATE INDEX "StockReservation_active_sku_idx" ON "StockReservation" ("skuId") WHERE "status" = 'ACTIVE';
CREATE INDEX "OutboxEvent_unsent_idx" ON "OutboxEvent" ("id") WHERE "sentAt" IS NULL;

-- ───────────────────────────── CHECK CONSTRAINTS ─────────────────────────────
ALTER TABLE "StockLevel"
  ADD CONSTRAINT "StockLevel_quantities_nonneg" CHECK ("onHand" >= 0 AND "damaged" >= 0);

ALTER TABLE "SetSizeComponent"
  ADD CONSTRAINT "SetSizeComponent_quantity_pos" CHECK ("quantity" > 0);

ALTER TABLE "Sku"
  ADD CONSTRAINT "Sku_amounts_nonneg" CHECK ("price" >= 0 AND "avgCost" >= 0 AND "lowStockLevel" >= 0);

ALTER TABLE "InvoiceLine"
  ADD CONSTRAINT "InvoiceLine_quantity_pos" CHECK ("quantity" > 0),
  ADD CONSTRAINT "InvoiceLine_discount_nonneg" CHECK ("discountAmount" >= 0),
  ADD CONSTRAINT "InvoiceLine_total_nonneg" CHECK ("lineTotal" >= 0),
  ADD CONSTRAINT "InvoiceLine_total_formula" CHECK ("lineTotal" = round("quantity" * "unitPrice", 2) - "discountAmount");

-- A delivered piece can later be returned, so delivered and returned are not added together.
ALTER TABLE "InvoiceLineComponent"
  ADD CONSTRAINT "InvoiceLineComponent_quantity_pos" CHECK ("quantity" > 0),
  ADD CONSTRAINT "InvoiceLineComponent_delivered_range" CHECK ("deliveredQty" BETWEEN 0 AND "quantity"),
  ADD CONSTRAINT "InvoiceLineComponent_returned_range" CHECK ("returnedQty" BETWEEN 0 AND "quantity");

-- Overpayment goes to store credit, never onto the invoice.
ALTER TABLE "Invoice"
  ADD CONSTRAINT "Invoice_subtotal_formula" CHECK ("subtotal" = "itemsTotal" - "discountTotal" + "deliveryCharge"),
  ADD CONSTRAINT "Invoice_total_formula" CHECK ("total" = "subtotal" + "taxTotal"),
  ADD CONSTRAINT "Invoice_paid_nonneg" CHECK ("amountPaid" >= 0),
  ADD CONSTRAINT "Invoice_credited_nonneg" CHECK ("amountCredited" >= 0),
  ADD CONSTRAINT "Invoice_not_overpaid" CHECK ("amountPaid" + "amountCredited" <= "total");

ALTER TABLE "CreditNote"
  ADD CONSTRAINT "CreditNote_total_formula" CHECK ("total" = "subtotal" + "taxTotal"),
  ADD CONSTRAINT "CreditNote_total_pos" CHECK ("total" > 0);

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_amount_pos" CHECK ("amount" > 0),
  ADD CONSTRAINT "Payment_rounding_cash_only" CHECK ("cashRounding" = 0 OR "method" = 'CASH'),
  ADD CONSTRAINT "Payment_rounding_max_2c" CHECK (abs("cashRounding") <= 0.02);

ALTER TABLE "PaymentAllocation"
  ADD CONSTRAINT "PaymentAllocation_amount_pos" CHECK ("amount" > 0);

ALTER TABLE "SupplierPaymentAllocation"
  ADD CONSTRAINT "SupplierPaymentAllocation_amount_pos" CHECK ("amount" > 0);

ALTER TABLE "Expense"
  ADD CONSTRAINT "Expense_amount_pos" CHECK ("amountTotal" > 0),
  ADD CONSTRAINT "Expense_gst_range" CHECK ("gstAmount" >= 0 AND "gstAmount" <= "amountTotal");

ALTER TABLE "Delivery"
  ADD CONSTRAINT "Delivery_driver_pay_nonneg" CHECK ("driverPay" IS NULL OR "driverPay" >= 0),
  ADD CONSTRAINT "Delivery_done_has_time" CHECK ("status" <> 'DONE' OR "doneAt" IS NOT NULL);

ALTER TABLE "User"
  ADD CONSTRAINT "User_discount_limit_range" CHECK ("discountLimitPct" BETWEEN 0 AND 100);

ALTER TABLE "BusinessSettings"
  ADD CONSTRAINT "BusinessSettings_single_row" CHECK ("id" = 1),
  ADD CONSTRAINT "BusinessSettings_min_profit_range" CHECK ("minProfitPct" BETWEEN 0 AND 100),
  ADD CONSTRAINT "BusinessSettings_return_window_nonneg" CHECK ("returnWindowDays" >= 0);

ALTER TABLE "DocumentCounter"
  ADD CONSTRAINT "DocumentCounter_next_pos" CHECK ("nextNumber" >= 1);

ALTER TABLE "StockTransfer"
  ADD CONSTRAINT "StockTransfer_different_locations" CHECK ("fromLocationId" <> "toLocationId");

-- ───────────────────────────── TRIGGERS ─────────────────────────────

-- 1. Append-only tables: no UPDATE, DELETE or TRUNCATE.
CREATE FUNCTION hcf_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'APPEND_ONLY: % rows can never be changed or deleted (% refused).', TG_TABLE_NAME, TG_OP;
END;
$$;

-- 2. Money and stock documents: no DELETE or TRUNCATE (reverse, void or credit instead).
CREATE FUNCTION hcf_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'NO_DELETE: % records are never deleted; reverse, void or credit instead (% refused).', TG_TABLE_NAME, TG_OP;
END;
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ActivityLog', 'StockMovement'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION hcf_append_only()', t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION hcf_append_only()', t || '_no_truncate', t);
  END LOOP;

  FOREACH t IN ARRAY ARRAY[
    'Invoice', 'InvoiceLine', 'InvoiceLineComponent', 'CreditNote', 'CreditNoteLine',
    'Payment', 'PaymentAllocation', 'Refund', 'StoreCreditTransaction', 'Expense',
    'GoodsReceipt', 'GoodsReceiptLine', 'SupplierBill', 'SupplierPayment'
  ] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION hcf_no_delete()', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION hcf_no_delete()', t || '_no_truncate', t);
  END LOOP;
END;
$$;

-- 3. Issued invoices are frozen. Only the listed columns may change.
CREATE FUNCTION hcf_invoice_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['status', 'amountPaid', 'amountCredited', 'notes'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'amountPaid', 'amountCredited', 'notes']) THEN
    RAISE EXCEPTION 'INVOICE_FROZEN: invoice % is issued; only status, amountPaid, amountCredited and notes may change. Use a credit note.', OLD."number";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Invoice_frozen" BEFORE UPDATE ON "Invoice" FOR EACH ROW EXECUTE FUNCTION hcf_invoice_frozen();

CREATE FUNCTION hcf_invoice_line_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD) THEN
    RAISE EXCEPTION 'INVOICE_FROZEN: invoice lines can never change. Use a credit note.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "InvoiceLine_frozen" BEFORE UPDATE ON "InvoiceLine" FOR EACH ROW EXECUTE FUNCTION hcf_invoice_line_frozen();

CREATE FUNCTION hcf_invoice_component_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['deliveredQty', 'returnedQty'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['deliveredQty', 'returnedQty']) THEN
    RAISE EXCEPTION 'INVOICE_FROZEN: only deliveredQty and returnedQty of a sold piece may change.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "InvoiceLineComponent_frozen" BEFORE UPDATE ON "InvoiceLineComponent" FOR EACH ROW EXECUTE FUNCTION hcf_invoice_component_frozen();

-- 4. Allocation limits. The payment and invoice rows are locked first (always in that order),
--    so two cashiers allocating at the same moment cannot both slip past the limit.
CREATE FUNCTION hcf_payment_allocation_limits() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pay_amount numeric;
  inv_total numeric;
  inv_credited numeric;
  inv_number int;
BEGIN
  SELECT "amount" INTO pay_amount FROM "Payment" WHERE "id" = NEW."paymentId" FOR UPDATE;
  SELECT "total", "amountCredited", "number" INTO inv_total, inv_credited, inv_number
    FROM "Invoice" WHERE "id" = NEW."invoiceId" FOR UPDATE;

  IF (SELECT sum("amount") FROM "PaymentAllocation" WHERE "paymentId" = NEW."paymentId") > pay_amount THEN
    RAISE EXCEPTION 'ALLOCATION_LIMIT: allocations exceed the payment amount (%).', pay_amount;
  END IF;
  IF (SELECT sum("amount") FROM "PaymentAllocation" WHERE "invoiceId" = NEW."invoiceId") > inv_total - inv_credited THEN
    RAISE EXCEPTION 'ALLOCATION_LIMIT: payments on invoice % exceed its total less credit notes (%).', inv_number, inv_total - inv_credited;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER "PaymentAllocation_limits" AFTER INSERT OR UPDATE ON "PaymentAllocation"
  FOR EACH ROW EXECUTE FUNCTION hcf_payment_allocation_limits();

-- 5. A customer's store credit never goes below 0. The customer row is locked first.
CREATE FUNCTION hcf_store_credit_nonneg() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "Customer" WHERE "id" = NEW."customerId" FOR UPDATE;
  IF (SELECT coalesce(sum("amount"), 0) FROM "StoreCreditTransaction" WHERE "customerId" = NEW."customerId") < 0 THEN
    RAISE EXCEPTION 'STORE_CREDIT_NEGATIVE: store credit for this customer would go below 0.00.';
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER "StoreCreditTransaction_nonneg" AFTER INSERT OR UPDATE ON "StoreCreditTransaction"
  FOR EACH ROW EXECUTE FUNCTION hcf_store_credit_nonneg();

-- 6. Set availability is never stored: it is always calculated from the pieces' stock
--    (packages/core setAvailableQuantity). No table or trigger by design.
