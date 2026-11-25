# Phase 06 — Estimates, quotations, deliveries, email

Follow `CLAUDE.md`. Do only this phase; ask if anything is unclear.

Read `docs/srs.md` sections 5.1, 5.2, 5.5, 5.6, 21; screens `EstimatePrint`, `QuotationPrint`, `Deliveries`, `MarkDelivered`, `DeliveryNote`, `OrderDetail`, `CancelOrder`.

## Build
- Estimates (E-numbers, approximate, "not a fixed price" print) and Quotations (Q-numbers, fixed price until valid-until, acceptance line). Convert estimate → quotation → invoice; quotation expiry job.
- Deliveries: schedule per invoice (date, window, address, items, delivery person, driver pay), day view, assign drivers, delivery note PDF, statuses with history. Customer pickup uses the same flow.
- Mark delivered (one transaction): choose items, received-by name, balance collected (payment), stock out of the chosen location, reservations fulfilled, **Delivery payment expense created and linked** for the driver pay.
- Order cancellation before delivery: PIN, reason, credit note, reservations released, advance → refund / store credit / kept.
- Email (optional, internet only): queue in pg-boss, send invoice/quotation/estimate PDFs via SMTP settings; never blocks a sale; shows "queued" when offline.
- Address suggestions (optional): pluggable provider, hidden when offline; manual entry always works.

## Owner's test checklist
1. Make an estimate, then convert it to a quotation, then to an invoice.
2. Schedule delivery of invoice 184 with Ali R., driver pay $60.
3. Mark it delivered collecting 1,276.71 by Card → invoice paid, stock reduced from the chosen location, Expenses shows a $60 Delivery payment linked to 184.
4. Cancel an undelivered order → credit note created, stock back to Available.
5. Turn Wi-Fi off and email an invoice → shows "queued"; Wi-Fi on → sent.

## Before you finish
- `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass. Paste the test summary.
- Seed data updated so this phase can be tried by clicking.
- `README.md` and `docs/CHANGELOG.md` updated. Commit and push to GitHub.
- End with **"How to test this phase"**: exact commands, the login to use, and the numbered checklist below with what the owner should see. Use plain English; the owner is not a developer.
