# Phase 08 — Purchases and suppliers

Follow `CLAUDE.md`. Do only this phase; ask if anything is unclear.

Read `docs/srs.md` section 7; `docs/calculations.md` 10; screens `Purchasing`, `NewPO`, `Suppliers`.

## Build
- Suppliers; purchase orders (statuses, print/email PDF, special-order lines linked to an invoice component, "add low-stock items").
- **Create purchase order from the Re-stock list** (Inventory → Re-stock, built after Phase 04): one
  draft PO per supplier group, with the order quantities as changed on screen. Fill the list's "On
  order" column from open PO lines (ordered − received) — it is already in the suggested-quantity
  formula (calculations.md §15) — and "Last purchase cost" from the latest goods receipt.
- Goods receipt into Showroom or Warehouse, partial receipts, damaged on arrival, weighted average cost update.
- Supplier bills (GST paid), supplier payments (e-Transfer, card, cash, cheque) with allocations, supplier ledger and balances; supplier returns with credit.

## Owner's test checklist
1. Create a PO for 4 Milano Charcoal, receive 3 good + 1 damaged into Warehouse.
2. Average cost changes as in the calculation document.
3. Enter the supplier bill and pay half → supplier balance shows the rest.
4. Return the damaged one to the supplier → stock and supplier balance update.

## Before you finish
- `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass. Paste the test summary.
- Seed data updated so this phase can be tried by clicking.
- `README.md` and `docs/CHANGELOG.md` updated. Commit and push to GitHub.
- End with **"How to test this phase"**: exact commands, the login to use, and the numbered checklist below with what the owner should see. Use plain English; the owner is not a developer.
