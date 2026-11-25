# Phase 01 — Money rules package (packages/core)

Follow `CLAUDE.md`. Do only this phase; ask if anything is unclear.

Read `docs/calculations.md` (all of it) and `CLAUDE.md` rules 1–3, 9.

## Goal
One fully tested library for every money and stock calculation. Nothing else in the project may do
these calculations its own way.

## Build in `packages/core`
- `money.ts`: Decimal helpers, `round2`, `round4`, `ceilCents`, formatting `$1,776.71` (en-CA).
- `lines.ts`: line gross, % / $ discount, validation (section 1).
- `billDiscount.ts`: spread a bill discount over lines (section 2).
- `totals.ts`: invoice totals and GST with effective-dated rates (section 3).
- `cash.ts`: cash rounding and change (section 4).
- `sets.ts`: set price with removed pieces for both rules, allocation to pieces (sections 5–6).
- `returns.ts`: refund amount, refund GST, last-return rule, exchange difference (sections 7–8).
- `profit.ts`: margin, lowest allowed price, profit-floor check result `{ ok | needsPin | blocked }` (section 9).
- `cost.ts`: weighted average cost (section 10).
- `stock.ts`: available, set availability (section 11).
- `balance.ts`: invoice balance, pending payments, overpayment → store credit (section 13).
- `profitReport.ts`: gross and net profit (section 14).
- Every vector in `docs/calculations.md` is a Vitest test with the **exact** numbers (name tests after the vector number, e.g. `5.2 keep set discount: loveseat + chair = 1,989.46`). Add property-based tests (fast-check) proving allocations always sum exactly to the line total and totals always satisfy subtotal + GST = total.
- 100% line coverage for this package; fail CI below that.

## Owner's test checklist
1. `pnpm --filter core test` — every test passes; the list shows the vector numbers 1.1 … 14.
2. Coverage report says 100% for `packages/core`.

## Before you finish
- `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass. Paste the test summary.
- Seed data updated so this phase can be tried by clicking.
- `README.md` and `docs/CHANGELOG.md` updated. Commit and push to GitHub.
- End with **"How to test this phase"**: exact commands, the login to use, and the numbered checklist below with what the owner should see. Use plain English; the owner is not a developer.
