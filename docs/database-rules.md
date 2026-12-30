# Database rules Prisma cannot express

Put these in a raw SQL migration named `..._constraints_and_triggers` right after the first Prisma
migration. Each rule needs an integration test that proves the database refuses bad data even when
the API is bypassed (run SQL directly in the test).

## CHECK constraints

| Table | Rule |
|---|---|
| StockLevel | `"onHand" >= 0 AND "damaged" >= 0` |
| SetItem *(2026-12-07)* | `quantity > 0`; piece discount: none, or a value `>= 0` (`<= 100` for PERCENT) |
| SetItemSku *(2026-12-07)* | `"priceInSet" >= 0` |
| Variant *(2026-12-07)* | `"setPrice" IS NULL OR "setPrice" >= 0` |
| Product *(2026-12-07)* | set discount: none, or a value `>= 0` (`<= 100` for PERCENT) |
| DamagedItem | `quantity > 0` |
| ReturnRecordLine | `quantity > 0 AND amount >= 0` |
| ReturnRecord | `"appliedToBalance" >= 0 AND refunded >= 0` |
| Refund | `"cashRounding" = 0 OR method = 'CASH'`; `abs("cashRounding") <= 0.02` |
| Sku | `price >= 0 AND "avgCost" >= 0 AND "lowStockLevel" >= 0 AND "restockLevel" >= 0` |
| InvoiceLine | `quantity > 0`, `"discountAmount" >= 0`, `"lineTotal" >= 0` (except a SERVICE line: price taken off, 2026-12-13), `serviceId` set only and always on a SERVICE line, `"lineTotal" = round(quantity * "unitPrice", 2) - "discountAmount"` |
| InvoiceLineComponent | `quantity > 0`, `"deliveredQty" BETWEEN 0 AND quantity`, `"returnedQty" BETWEEN 0 AND quantity` (a delivered piece can later be returned, so the two are not added together), `"cancelledQty" BETWEEN 0 AND quantity`, `"deliveredQty" + "cancelledQty" <= quantity` (2026-12-28) |
| Invoice | `subtotal = "itemsTotal" - "discountTotal" + "deliveryCharge"`, `total = subtotal + "taxTotal"`, `"amountPaid" >= 0`, `"amountCredited" >= 0`, `"amountPaid" + "amountCredited" <= total` (overpayment goes to store credit, never onto the invoice) |
| CreditNote | `total = subtotal + "taxTotal"`, `total > 0` |
| Payment | `amount > 0`; `"cashRounding" = 0 OR method = 'CASH'`; `abs("cashRounding") <= 0.02` |
| Payment *(2026-12-11)* | `"financeCompanyId" IS NOT NULL` exactly when `method = 'FINANCE'`; a FINANCE payment is never `PENDING_VERIFICATION` (no cash rounding: rule above); `"financeReceivedAt"` only on FINANCE payments |
| PaymentAllocation, SupplierPaymentAllocation | `amount > 0` (PaymentAllocation *2026-12-30*: a new row `amount > 0`, same error name `PaymentAllocation_amount_pos`; the column `>= 0`, because an Edit order revision may lower an allocation — rule 3b) |
| Expense | `"amountTotal" > 0`, `"gstAmount" >= 0 AND "gstAmount" <= "amountTotal"` |
| Delivery | `"driverPay" IS NULL OR "driverPay" >= 0`; `status <> 'DONE' OR "doneAt" IS NOT NULL` |
| User | `"discountLimitPct" BETWEEN 0 AND 100` |
| BusinessSettings | `id = 1`, `"minProfitPct" BETWEEN 0 AND 100`, `"returnWindowDays" >= 0` |
| DocumentCounter | `"nextNumber" >= 1` |
| StockTransfer | `"fromLocationId" <> "toLocationId"` |
| PurchaseOrderLine *(Phase 08)* | `quantity > 0 AND "receivedQty" BETWEEN 0 AND quantity`, `"unitCost" >= 0` |
| GoodsReceiptLine *(Phase 08)* | `quantity >= 0 AND "damagedQty" >= 0 AND quantity + "damagedQty" > 0`, `"unitCost" >= 0` |
| SupplierBill *(Phase 08)* | `subtotal > 0`, `0 <= "taxTotal" <= subtotal`, `total = subtotal + "taxTotal"`, `"amountPaid" >= 0`, `"amountCredited" >= 0`, `"amountPaid" + "amountCredited" <= total` |
| SupplierPayment *(Phase 08)* | `amount > 0` |
| SupplierReturn *(Phase 08)* | `subtotal > 0`, `"taxTotal" >= 0`, `"creditAmount" = subtotal + "taxTotal"` (credit = cost + GST, owner 2026-12-02) |
| SupplierReturnLine *(Phase 08)* | `quantity > 0 AND "unitCost" >= 0` |
| SupplierCreditAllocation *(Phase 08)* | `amount > 0` |

## Triggers

1. **Append-only tables** — `ActivityLog`, `StockMovement`: `BEFORE UPDATE OR DELETE` → raise exception.
2. **No deletes on money/stock documents** — `Invoice`, `InvoiceLine`, `InvoiceLineComponent`, `CreditNote`, `CreditNoteLine`, `Payment`, `PaymentAllocation`, `Refund`, `ReturnRecord`, `ReturnRecordLine`, `StoreCreditTransaction`, `Expense`, `GoodsReceipt`, `GoodsReceiptLine`, `SupplierBill`, `SupplierPayment`: `BEFORE DELETE` → raise exception.
3. **Issued invoices are frozen** — `BEFORE UPDATE` on `Invoice`: only `status`, `amountPaid`, `amountCredited`, `notes` may change. Same idea for `InvoiceLine` (nothing may change) and `InvoiceLineComponent` (only `deliveredQty`, `returnedQty`, `cancelledQty`).
3a. **Exception: an Edit order revision** *(client decision 2026-12-30, calculations §25)* — inside a transaction that first inserts an `InvoiceRevision` for the invoice and sets `set_config('hcf.revision', <revision id>, true)` (`hcf_revising(invoice id)`), the invoice's totals, `revisionNo`, `revisedAt` and its lines and pieces may change, and new lines may be added. Still never: the number, customer, `issuedAt`, `taxRatePct`, `deliveryCharge`; a line's invoice, `lineNo` or `lineType`; a piece's line, SKU or `unitCost`; a piece below its delivered + returned + cancelled units; anything on a row already removed. Rows taken off are never deleted: `removedInRevisionId` is set (readers use only rows where it is null).
3b. **Payments are lowered only by a revision** *(2026-12-30)* — `BEFORE UPDATE` on `PaymentAllocation`: lowering an amount (money back on a revision) outside 3a → `ALLOCATION_FROZEN`; the allocation limits (4) are not re-checked when an amount goes down.
3c. **Invoice revisions are append-only** *(2026-12-30)* — `InvoiceRevision`: `BEFORE UPDATE OR DELETE` and `BEFORE TRUNCATE` → raise exception. One row per revision (unique invoice + revision number) with the version it replaced and the version it made (JSON), the totals and the money back per payment.
4. **Allocation limits** — after insert on `PaymentAllocation`: Σ allocations of the payment ≤ payment.amount; Σ allocations of the invoice ≤ invoice.total − invoice.amountCredited.
4b. **Supplier allocation limits** *(Phase 08)* — after insert/update on `SupplierPaymentAllocation`: Σ allocations of the payment ≤ payment.amount; on `SupplierCreditAllocation`: Σ allocations of the supplier return ≤ its `creditAmount`.
4c. **Supplier bills are entered once** *(Phase 08)* — `BEFORE UPDATE` on `SupplierBill`: only `status`, `amountPaid`, `amountCredited`, `dueDate` may change (void and enter again). `GoodsReceipt` and `GoodsReceiptLine` never change (append-only).
4d. **No deletes** *(Phase 08)* — also `SupplierPaymentAllocation`, `SupplierReturn`, `SupplierReturnLine`, `SupplierCreditAllocation`.
4e. **Supplier files are never deleted** *(client request 2026-12-08)* — `SupplierFile`: `BEFORE DELETE` and `BEFORE TRUNCATE` → raise exception. A file is deactivated (`isActive`, `deactivatedAt`, `deactivatedById`) and can be shown again; the file itself stays in `DATA_DIR` (in backups).
4g. **Services are never deleted** *(2026-12-13)* — `Service`: `BEFORE DELETE` and `BEFORE TRUNCATE` → raise exception (set inactive instead); `"defaultPrice" >= 0`.
4f. **Finance companies are never deleted** *(2026-12-11)* — `FinanceCompany`: `BEFORE DELETE` and `BEFORE TRUNCATE` → raise exception (set inactive instead).
4h. **Order edits are never deleted** *(client 2026-12-29, calculations §23)* — `OrderEdit`: `BEFORE DELETE` and `BEFORE TRUNCATE` → raise exception. One row per "Edit order": the order's first invoice, the invoice it was started from, the new invoice (if any), the store-credit payment of the credit used, and its credit notes (`CreditNote.orderEditId`, reason `ORDER_EDITED`).
5. **Store credit never negative** — after insert on `StoreCreditTransaction`: Σ amount for the customer ≥ 0.
6. **Set availability is never stored** — no trigger needed; document only.
7. **A set is built from single items** *(2026-12-07, calculations §18)* — on `SetItem`: the set is a
   `SET` product and the item a `SINGLE` one; on `SetItemSku`: the SKU belongs to that item and the
   colour version (Variant) to that set. Errors start with `SET_SHAPE:`.

## Indexes beyond the schema

- `CREATE INDEX ON "Customer" (lower(email))`, and a trigram index on `"Customer"` name + phone and on `"Product".name` / `"Sku".code` for fast POS search (`pg_trgm`).
- Customer search (2026-12-13): a trigram index on the lower-case full, first and last name, email and phone digits, and an index in the list's A→Z order (migration `customer_search_indexes`). The expressions must match `CustomersService.search` exactly.
- Partial index: `"StockReservation" ("skuId") WHERE status = 'ACTIVE'`.
- *(2026-12-11)* `"Customer" (lower("firstName") text_pattern_ops)` and the same on `lower("lastName")`: customer search by the first letters of a name stays fast with thousands of customers.
- Partial index: `"OutboxEvent" (id) WHERE "sentAt" IS NULL`.

## Transactions (application rule)

Use `SERIALIZABLE` or explicit `SELECT … FOR UPDATE` on `StockLevel` rows and the `DocumentCounter` row
for: creating invoices, deliveries, goods receipts, transfers, adjustments, returns. Retry the whole
transaction up to 3 times on serialization failure.

## Sessions (added in Phase 03)

`Session` keeps one row per signed-in browser. The cookie holds a random 256-bit key; the table
stores only its SHA-256 (`tokenHash`), never the key itself. A session ends at `expiresAt` — the next
04:00 in the business time zone — or earlier on sign-out, password change or reset, or when the user is
deactivated (`endedAt` + `endReason`). Ended sessions are kept, not deleted. After 10 minutes without
activity (`lastActivityAt`) the API treats the session as locked until the password is entered again.


## Backups and Google Drive (added in Phase 10)

- `BackupSettings` and `DriveConnection` have one row each: `CHECK (id = 1)`.
- `BackupSettings."closingTime"` must look like `HH:MM` (00:00–23:59): the scheduler reads it.
- `DriveConnection."refreshTokenEnc"` and `BackupSettings."keyEnc"` are AES-256-GCM sealed with the
  main PC's own key (`SECRETS_DIR/app.key`, not in git, not in backups). The backup password itself
  is never stored; only a scrypt key made from it (salt in `keySalt` and in every backup file).
- `OutboxEvent."nextAttemptAt"`: a failed Drive upload waits 1, 2, 4 … up to 30 minutes.
- `DriveFile` maps a place in Drive ("Home Comfort POS/Reports/Daily/… .pdf", "folder:…") to Drive's
  file id, so uploading the same report again replaces the file. It is bookkeeping, not a financial
  record: it is emptied on disconnect and when an old backup is pruned from Drive.
- `BackupJob` rows are never deleted (history); the backup FILES follow the retention rule
  (30 daily + one per month for 7 years).
