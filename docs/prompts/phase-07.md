# Phase 07 — Returns, exchanges, credit notes, store credit

Follow `CLAUDE.md`. Do only this phase; ask if anything is unclear.

Read `docs/srs.md` section 10; `docs/calculations.md` 7–8; screens `Returns`, `Exchange`, `CreditNote`.

## Build
- Find invoice → choose components to return → return window check (setting: from delivery date for delivered items; Owner override with reason) → reason and condition → back to stock location or Damaged → refund method (original method, store credit) → credit note PDF. PIN required per permission.
- Refund amounts from the saved allocations; GST reversed with the last-return rule.
- Exchange: credit + new invoice in one flow; difference collected or refunded / store credit.
- Store credit ledger; use as payment method.

## Owner's test checklist
1. Return the Chair from a full Modern Sofa Set → credit note 757.89 + 37.89 = 795.78.
2. Return the Oslo table from invoice 184 → 329.81; then return the rest → total credited equals the invoice exactly.
3. Exchange Oslo Walnut for Oslo Oak → customer pays 68.14.
4. Try a return after the window → blocked; Owner override works and is logged.
5. Refund to store credit, then use it on a new sale.

## Before you finish
- `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass. Paste the test summary.
- Seed data updated so this phase can be tried by clicking.
- `README.md` and `docs/CHANGELOG.md` updated. Commit and push to GitHub.
- End with **"How to test this phase"**: exact commands, the login to use, and the numbered checklist below with what the owner should see. Use plain English; the owner is not a developer.
