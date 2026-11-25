# Phase 09 — Expenses, dashboards and reports

Follow `CLAUDE.md`. Do only this phase; ask if anything is unclear.

Read `docs/srs.md` sections 8, 12; `docs/calculations.md` 14; screens `Expenses`, `AddExpense`, `Dashboard`, `OwnerDashboard`, `Reports`, `WeeklyReport`, `MonthlyReport`, `MonthlyPrint`, `ProfitReport`, `GSTReport`, `Receivables`, `StockReport`, `Tasks`.

## Build
- Expenses: add/void (never delete), categories, receipt photo, link to invoice/delivery; list with month totals.
- Owner dashboard and staff dashboard with live numbers.
- Reports with date filters, PDF and Excel export: weekly, monthly (+ Letter print), expenses & net profit (Owner only), GST report, customer balances, stock value & low stock.
- Tasks: create, assign, status, comments, dashboard widget.
- Reports must reconcile: a test builds a month of seed sales/returns/expenses and checks every report total against `packages/core` calculations.

## Owner's test checklist
1. Add a $27.35 store purchase expense → appears in Expenses and lowers net profit.
2. Weekly report day totals add up to the week total.
3. Net profit = gross profit − expenses for the month.
4. GST report net = collected − refunded − paid.
5. Cashier cannot open the profit report.

## Before you finish
- `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass. Paste the test summary.
- Seed data updated so this phase can be tried by clicking.
- `README.md` and `docs/CHANGELOG.md` updated. Commit and push to GitHub.
- End with **"How to test this phase"**: exact commands, the login to use, and the numbered checklist below with what the owner should see. Use plain English; the owner is not a developer.
