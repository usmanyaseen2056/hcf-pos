-- Client 2026-12-28: "Cancel some pieces" of an invoice before they are delivered or picked up.
-- A credit note (reason PIECES_CANCELLED) credits them; the sold piece remembers how many units
-- were cancelled. The invoice itself never changes.
ALTER TYPE "CreditReason" ADD VALUE 'PIECES_CANCELLED';

ALTER TABLE "InvoiceLineComponent" ADD COLUMN "cancelledQty" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "InvoiceLineComponent"
  ADD CONSTRAINT "InvoiceLineComponent_cancelled_range" CHECK ("cancelledQty" BETWEEN 0 AND "quantity"),
  -- A unit is either delivered or cancelled, never both.
  ADD CONSTRAINT "InvoiceLineComponent_delivered_cancelled" CHECK ("deliveredQty" + "cancelledQty" <= "quantity");

CREATE OR REPLACE FUNCTION hcf_invoice_component_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['deliveredQty', 'returnedQty', 'cancelledQty'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['deliveredQty', 'returnedQty', 'cancelledQty']) THEN
    RAISE EXCEPTION 'INVOICE_FROZEN: only deliveredQty, returnedQty and cancelledQty of a sold piece may change.';
  END IF;
  RETURN NEW;
END;
$$;
