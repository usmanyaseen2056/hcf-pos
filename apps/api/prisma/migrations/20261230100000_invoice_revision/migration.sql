-- Edit order revises the invoice in place (client decision 2026-12-30, calculations §25): the
-- invoice keeps its number; each revision stores the previous version (never changed, never
-- deleted); reports book the difference on the revision day. Orders edited the old way (§23: credit
-- note + new invoice) stay as they are.

-- AlterEnum
ALTER TYPE "StoreCreditSource" ADD VALUE 'INVOICE_REVISED';

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN "revisionNo" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "revisedAt" TIMESTAMPTZ(3);
ALTER TABLE "InvoiceLine" ADD COLUMN "addedInRevisionId" UUID,
ADD COLUMN "removedInRevisionId" UUID;
ALTER TABLE "InvoiceLineComponent" ADD COLUMN "removedInRevisionId" UUID;
ALTER TABLE "Refund" ADD COLUMN "invoiceRevisionId" UUID;

-- CreateTable
CREATE TABLE "InvoiceRevision" (
    "id" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "revisionNo" INTEGER NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "changes" JSONB NOT NULL,
    "previous" JSONB NOT NULL,
    "next" JSONB NOT NULL,
    "previousTotal" DECIMAL(12,2) NOT NULL,
    "newTotal" DECIMAL(12,2) NOT NULL,
    "subtotalDelta" DECIMAL(12,2) NOT NULL,
    "taxDelta" DECIMAL(12,2) NOT NULL,
    "costDelta" DECIMAL(12,4) NOT NULL,
    "toPay" DECIMAL(12,2) NOT NULL,
    "back" DECIMAL(12,2) NOT NULL,
    "unallocated" JSONB NOT NULL,
    "createdById" UUID NOT NULL,
    "approvedById" UUID NOT NULL,

    CONSTRAINT "InvoiceRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceRevision_invoiceId_revisionNo_key" ON "InvoiceRevision"("invoiceId", "revisionNo");
CREATE INDEX "InvoiceRevision_at_idx" ON "InvoiceRevision"("at");

-- AddForeignKey
ALTER TABLE "InvoiceRevision" ADD CONSTRAINT "InvoiceRevision_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InvoiceRevision" ADD CONSTRAINT "InvoiceRevision_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InvoiceRevision" ADD CONSTRAINT "InvoiceRevision_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_addedInRevisionId_fkey" FOREIGN KEY ("addedInRevisionId") REFERENCES "InvoiceRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_removedInRevisionId_fkey" FOREIGN KEY ("removedInRevisionId") REFERENCES "InvoiceRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InvoiceLineComponent" ADD CONSTRAINT "InvoiceLineComponent_removedInRevisionId_fkey" FOREIGN KEY ("removedInRevisionId") REFERENCES "InvoiceRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_invoiceRevisionId_fkey" FOREIGN KEY ("invoiceRevisionId") REFERENCES "InvoiceRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A revision is a snapshot of the money trail: never changed, never deleted.
CREATE TRIGGER "InvoiceRevision_append_only" BEFORE UPDATE OR DELETE ON "InvoiceRevision"
  FOR EACH ROW EXECUTE FUNCTION hcf_append_only();
CREATE TRIGGER "InvoiceRevision_no_truncate" BEFORE TRUNCATE ON "InvoiceRevision"
  FOR EACH STATEMENT EXECUTE FUNCTION hcf_no_delete();

-- The revision being saved in this transaction, for this invoice (set with
-- set_config('hcf.revision', '<id>', true) by "Edit order" only). Anything else stays frozen.
CREATE FUNCTION hcf_revising(invoice_id uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  rid text := current_setting('hcf.revision', true);
BEGIN
  IF rid IS NULL OR rid = '' THEN
    RETURN false;
  END IF;
  RETURN EXISTS (SELECT 1 FROM "InvoiceRevision" WHERE "id" = rid::uuid AND "invoiceId" = invoice_id);
END;
$$;

-- 3. Issued invoices are frozen — except inside the save of a revision of that same invoice.
CREATE OR REPLACE FUNCTION hcf_invoice_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['status', 'amountPaid', 'amountCredited', 'notes'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'amountPaid', 'amountCredited', 'notes']) THEN
    IF NEW."number" = OLD."number" AND NEW."customerId" = OLD."customerId"
       AND NEW."issuedAt" = OLD."issuedAt" AND NEW."taxRatePct" = OLD."taxRatePct"
       AND NEW."deliveryCharge" = OLD."deliveryCharge" AND hcf_revising(OLD."id") THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'INVOICE_FROZEN: invoice % is issued; only status, amountPaid, amountCredited and notes may change. Use a credit note.', OLD."number";
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION hcf_invoice_line_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD) THEN
    IF NEW."invoiceId" = OLD."invoiceId" AND NEW."lineNo" = OLD."lineNo"
       AND NEW."lineType" = OLD."lineType" AND OLD."removedInRevisionId" IS NULL
       AND hcf_revising(OLD."invoiceId") THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'INVOICE_FROZEN: invoice lines can never change. Use a credit note.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION hcf_invoice_component_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['deliveredQty', 'returnedQty', 'cancelledQty'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['deliveredQty', 'returnedQty', 'cancelledQty']) THEN
    IF NEW."lineId" = OLD."lineId" AND NEW."skuId" = OLD."skuId"
       AND NEW."unitCost" = OLD."unitCost" AND OLD."removedInRevisionId" IS NULL
       AND NEW."quantity" >= NEW."deliveredQty" + NEW."returnedQty" + NEW."cancelledQty"
       AND hcf_revising((SELECT "invoiceId" FROM "InvoiceLine" WHERE "id" = OLD."lineId")) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'INVOICE_FROZEN: only deliveredQty, returnedQty and cancelledQty of a sold piece may change.';
  END IF;
  RETURN NEW;
END;
$$;

-- Money back on a revision lowers the newest payments on the invoice (owner Q2): an allocation may
-- go down (to 0) only inside a revision of that invoice; it never goes up that way.
ALTER TABLE "PaymentAllocation" DROP CONSTRAINT "PaymentAllocation_amount_pos";
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_amount_nonneg" CHECK ("amount" >= 0);
CREATE FUNCTION hcf_allocation_lowered_by_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."amount" < OLD."amount" AND NOT hcf_revising(OLD."invoiceId") THEN
    RAISE EXCEPTION 'ALLOCATION_FROZEN: a payment on an invoice is only lowered by an invoice revision.';
  END IF;
  IF NEW."amount" <= 0 AND NOT hcf_revising(OLD."invoiceId") THEN
    RAISE EXCEPTION 'ALLOCATION_FROZEN: a payment on an invoice must be more than $0.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "PaymentAllocation_lowered" BEFORE UPDATE ON "PaymentAllocation"
  FOR EACH ROW EXECUTE FUNCTION hcf_allocation_lowered_by_revision();
CREATE FUNCTION hcf_allocation_insert_pos() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."amount" <= 0 THEN
    -- Same words as the check constraint it replaces (a new payment is still never $0).
    RAISE EXCEPTION 'new row for relation "PaymentAllocation" violates check constraint "PaymentAllocation_amount_pos"'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "PaymentAllocation_insert_pos" BEFORE INSERT ON "PaymentAllocation"
  FOR EACH ROW EXECUTE FUNCTION hcf_allocation_insert_pos();

-- 4. Allocation limits: lowering an allocation can never overpay anything, so it is not checked.
CREATE OR REPLACE FUNCTION hcf_payment_allocation_limits() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pay_amount numeric;
  inv_total numeric;
  inv_credited numeric;
  inv_number int;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."amount" <= OLD."amount" THEN
    RETURN NULL;
  END IF;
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
