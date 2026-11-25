# Phase 02 — Database rules and sample data

Follow `CLAUDE.md`. Do only this phase; ask if anything is unclear.

Read `docs/database-rules.md`, `docs/schema.prisma`, `docs/srs.md` sections 3, 19, 20.

## Build
1. Raw SQL migration with every CHECK constraint, trigger and index in `docs/database-rules.md`. Enable `pg_trgm`.
2. Integration tests (real PostgreSQL in Docker) proving each rule: e.g. inserting negative stock fails, updating an issued invoice's total fails, deleting a payment fails, two parallel invoice-number requests get 184 and 185.
3. A small `db` layer in the API: transaction helper with retry on serialization failure; `nextNumber(key)` using the locked counter.
   - **Do not forget:** turn the two `it.todo` tests for vectors **12.1** and **12.2** in `packages/core/src/vectors.test.ts` into real database tests here (two connections at once get 184 and 185; a failed transaction does not use up a number), and remove the todos.
4. Seed (idempotent): business settings (Home Comfort Furniture, 4504 1 St SE, Calgary AB, GST number placeholder), GST 5% from 2026-01-01, tax categories, document counters (invoice next 184, E- 17, Q- 41, CN- 12, R- 312, DN- 71, PO- 31), roles & permissions, users Owner / Maria S. (Manager) / Ayesha K. / Bilal R. (Cashiers) with dev passwords printed in the README, workstations PC-1..3, locations Showroom & Warehouse, categories with attributes, suppliers, expense categories (Delivery payment = system), delivery people (Ali R. in-house, [Delivery company]), products from the mock-ups: Modern Sofa Set (Black/Grey/Beige, 3 pieces, set price 3,599.99), Ria Dining Collection (table + 4 / + 6 chairs), Gold Pedestal Side Table, Milano Sofa 3-Seater, Oslo Coffee Table, Aria Dining Chair, Nordic Bed Queen, Luna Recliner, with stock in both locations; customers Sarah Thompson, Priya Sharma, Daniel Okafor, Mark Lee, Walk-in customer.

## Owner's test checklist
1. `pnpm db:reset` rebuilds the database and seed with no errors.
2. `pnpm test` includes the database-rule tests, all passing.
3. Open Prisma Studio (`pnpm --filter api prisma studio`) and see the sample products and customers.

## Before you finish
- `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass. Paste the test summary.
- Seed data updated so this phase can be tried by clicking.
- `README.md` and `docs/CHANGELOG.md` updated. Commit and push to GitHub.
- End with **"How to test this phase"**: exact commands, the login to use, and the numbered checklist below with what the owner should see. Use plain English; the owner is not a developer.
