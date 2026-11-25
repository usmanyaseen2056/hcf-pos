# Phase 04 — Inventory: products, sets, stock

Follow `CLAUDE.md`. Do only this phase; ask if anything is unclear.

Read `docs/srs.md` section 3, `docs/calculations.md` sections 10–11; screens `Products`, `ProductEdit`, `AddProductSet`, `AddProductDining`, `StockAdjust`, `DamagedStock`, `StockCount`, `ImportProducts`, `StockReport`.

## Build
- Categories with category-specific attributes (Settings → Categories).
- Add / edit product: Sell as Single item or Set; supplier; photo; tax; category attributes; colour/finish variants; pieces (dimensions, sell separately, individual price, purchase cost per SKU); set sizes with prices and components; "allow piece removal" + price rule; low-stock level; SKU auto-generation (editable, unique); opening stock per location. Show set purchase cost, profit and "customer saves" (Owner only).
- Inventory list: search, filters (low, out, damaged, inactive), columns from the mock-up incl. Showroom / Warehouse / Reserved / Available and sets available. Purchase cost only with `SEE_COST_PROFIT`.
- Stock transfer Warehouse ↔ Showroom, stock adjustment with reason + PIN, damaged stock with Owner decision, stock count per location with approval → adjustments. Every change through one `StockService` that writes `StockMovement` + `StockLevel` in one transaction (uses `packages/core`).
- Excel/CSV import with a downloadable template, preview, row errors, and import of valid rows only.
- Stock value & low-stock report.

## Owner's test checklist
1. Add the "Gold Pedestal Side Table" as a single item with 2 finishes and stock in both locations.
2. Add a 3-piece sofa set; check "sets available" = the lowest piece stock.
3. Transfer 1 chair Warehouse → Showroom; both numbers change; history shows it.
4. Adjust stock without a PIN → refused; with Maria's PIN → done.
5. Try to make stock negative → refused.
6. Log in as Cashier → purchase cost column is not visible.
7. Import the sample Excel file with one bad row → good rows imported, bad row explained.

## Before you finish
- `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass. Paste the test summary.
- Seed data updated so this phase can be tried by clicking.
- `README.md` and `docs/CHANGELOG.md` updated. Commit and push to GitHub.
- End with **"How to test this phase"**: exact commands, the login to use, and the numbered checklist below with what the owner should see. Use plain English; the owner is not a developer.
