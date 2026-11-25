# Phase 05 — POS: sale, sets, payments, invoice and receipt

Follow `CLAUDE.md`. Do only this phase; ask if anything is unclear.

Read `docs/srs.md` sections 4, 5.3, 6, 9, 11; `docs/calculations.md` 1–6, 9, 12, 13; screens `NewSale`, `NewSaleOwner`, `SetBuilder`, `QuickCustomer`, `DiscountApproval`, `Payment`, `Invoice`, `Receipt`, `ThermalReceipt`, `Orders`, `OrderDetail`, `Customers`.

## Build
- Customers: search (name/phone/email, fuzzy), add from the sale screen, duplicate warning, addresses with postal-code check, profile with history, balance and store credit.
- New Sale: product grid + search + category tabs; add single items; tap a set → Customize set dialog (remove pieces, live price by the product's rule, profit-floor check); quantities; line and bill discounts with personal limit and PIN approval; delivery charge; fulfilment (delivery/pickup) per line; totals in the order Items → Discount → Delivery → Subtotal → GST → Total.
- Owner view of New Sale with cost, profit, lowest allowed price, and a Hide profit toggle.
- Confirm sale = one transaction: invoice number from the counter, snapshot of prices/tax/costs/allocations, stock reservations, activity log, outbox event.
- Take payment: Card, e-Transfer (can be "pending verification"), Cash (rounding + change), Store credit; advance / partial / full; allocations; overpayment → store credit; receipt numbers.
- Documents (PDF, US Letter, headless Chromium): Invoice, Payment receipt; optional 80 mm receipt template. Print from the browser; email button disabled with a note when offline (email comes in phase 06).
- Sales & Invoices list with filters; invoice detail with payments, history, print, take payment.

## Owner's test checklist
1. Sell Milano Sofa + Oslo Coffee Table with 10% off and $79 delivery → totals 1,692.10 / 84.61 / 1,776.71; invoice number is the next one (184 on fresh seed).
2. Take $500 by Card → balance 1,276.71; receipt prints on Letter.
3. Sell the Modern Sofa Set without the sofa → price 1,989.46; invoice shows one set line with Loveseat and Chair underneath.
4. As Cashier give 20% off → asks for PIN; Maria's PIN approves; activity log shows it.
5. Cash sale of 361.19 → cash due 361.20, tendered 380 → change 18.80.
6. Two people press "Confirm sale" at the same moment on two browsers → two different consecutive invoice numbers.
7. Sold items show as Reserved in Inventory.
8. As Owner open New Sale (Owner view) → see profit; press Hide profit → hidden.

## Before you finish
- `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass. Paste the test summary.
- Seed data updated so this phase can be tried by clicking.
- `README.md` and `docs/CHANGELOG.md` updated. Commit and push to GitHub.
- End with **"How to test this phase"**: exact commands, the login to use, and the numbered checklist below with what the owner should see. Use plain English; the owner is not a developer.
