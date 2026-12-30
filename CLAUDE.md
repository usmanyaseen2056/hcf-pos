# Home Comfort Furniture POS — instructions for Claude Code

You are building a production point-of-sale and business system for **Home Comfort Furniture**,
a furniture showroom in Calgary, Alberta, Canada. The owner of this project is **not a developer**:
he tests the app by using it. You write all the code, all the tests and all the setup steps.
Explain anything he must do himself in short, numbered, plain-English steps.

## Source of truth (read before every phase)

| File | What it is |
|---|---|
| `docs/srs.md` | Requirements & system design, Draft 1.4. **The spec wins** over anything else. |
| `docs/schema.prisma` | Approved database design (79 tables; `Session` added in Phase 03, `DamagedItem` in Phase 04, `ReturnRecord` + `ReturnRecordLine` in Phase 07, `SupplierCreditAllocation` in Phase 08, `BackupSettings` + `DriveConnection` + `DriveFile` in Phase 10; `SetItem` + `SetItemSku` replaced `SetSize` + `SetSizeComponent` on 2026-12-07; `SupplierFile` added for a client request on 2026-12-08; `FinanceCompany` added on 2026-12-11; `Service` added on 2026-12-13; `OrderEdit` added on 2026-12-29; `InvoiceRevision` added on 2026-12-30). Copy into `apps/api/prisma/schema.prisma`. Change it only when a phase needs it, and say why in the commit message. |
| `docs/calculations.md` | Every money / stock formula with test vectors. Implement exactly; all vectors must be unit tests. |
| `docs/database-rules.md` | Constraints and triggers that Prisma cannot express — must exist as raw SQL migrations. |
| `docs/design.md` | Black & gold design tokens and UI rules. |
| `docs/screens/*.dc.html` | Approved screen mock-ups (HTML). Match layout, wording and flow. Ignore the `<x-dc>`, `<helmet>`, `<sc-if>`, `<sc-for>` wrapper tags and the `DCLogic` script; they belong to the design tool. |
| `docs/prompts/phase-XX.md` | The task for each phase. Do one phase per session. |

If the spec is unclear or two documents disagree: **stop and ask** — write the question in plain
English, give a recommended answer, and wait. Never guess on money, tax, stock or numbering.

## Stack (fixed — do not change without asking)

- TypeScript everywhere, Node.js 22 LTS, **pnpm** workspaces.
- `apps/api`: NestJS, Prisma 7 (`prisma.config.ts`, `prisma-client` generator), PostgreSQL 16, pg-boss for jobs.
- `apps/web`: React + TypeScript + Vite, served by the API in production. TanStack Query, React Router, React Hook Form + Zod.
- `packages/core`: pure TypeScript money/stock rules (no I/O). Used by `api` and `web`. Uses `decimal.js` — **never JavaScript numbers for money**.
- Tests: Vitest (unit, core + api services), Supertest (API), Playwright (main flows in the browser).
- PDFs: HTML templates rendered by headless Chromium (Playwright) on the server. US Letter.
- Local dev: Docker Desktop (PostgreSQL in `docker-compose.yml`). The developer machine is a **Mac**.
- Production: the client's **existing Windows 11 PCs (Home or Pro)** — 1, 2 or 3, as they choose. **No dedicated server, no UPS, no external drive.** One is the **main PC**: the front-counter PC staff switch on first (not necessarily the Owner's). PostgreSQL 16 and the API (which also serves the built web app) are installed on it as background Windows services that start at boot. **No Docker in production.** The other PCs (including the Owner's) only use Chrome/Edge and can sell and see whatever their permissions allow. With one PC, everything runs on it.
- Never change the client's Windows user accounts or settings: no new Windows users, no password or power-setting changes. One Windows administrator prompt during install on the main PC is approved. While the app runs during business hours it keeps the main PC awake through the Windows API only.
- Fresh start: no data migration except the products Excel import.
- Backups go to a folder on the main PC plus an encrypted copy in the Owner's own Google Drive (USB drive optional), and include `DATA_DIR` (photos, logos). No paid cloud, no domain, no live remote dashboard: the Owner reads report files (PDF + Excel) that the main PC uploads to his Google Drive. The shop LAN uses plain HTTP. The database password and data folder must not be readable by a normal Windows user. If PostgreSQL stops or a nightly backup is missed, the Owner dashboard shows an alert (Phase 09/10).
- Docker is only for local development on the Mac.

## Non-negotiable rules

1. **Money**: `Decimal(12,2)` in the DB, `decimal.js` in code, rounding **half-up** to cents. Average cost uses 4 decimals.
2. **GST**: 5% of the taxable subtotal *after discounts, including delivery*, calculated **once per invoice**, rounded to the cent, shown at the end (Subtotal → GST → Total). Rate is effective-dated and snapshotted on every document.
3. **Cash rounding** to the nearest $0.05 only for cash, only when cash settles the remaining balance; record the rounding amount separately. Card / e-Transfer / store credit are never rounded.
4. **Payment methods**: CARD, ETRANSFER, CASH, STORE_CREDIT, FINANCE. No bank transfer. No cash-drawer sessions. FINANCE (a finance company pays for the customer) is never cash-rounded, counts the invoice as paid and opens a "to collect from finance" record; a sale with any Finance payment cannot be returned or refunded — only the Owner (PIN) may allow store credit. A cancelled order (not delivered) gives each method back what it paid; on a Finance sale everything becomes store credit, Owner PIN only (calculations §21). Several methods may pay at once (split payment, calculations §19).
5. **Invoice numbers** are one plain sequence (…184, 185, 186) from the `DocumentCounter` row, taken with a row lock **inside the same transaction** that creates the invoice. Never reuse, never skip.
6. **Issued invoices are immutable.** Corrections, returns and cancellations are credit notes. One exception (client decision 2026-12-30, calculations §25): **Edit order** revises the same invoice in place — same number — only inside an `InvoiceRevision` that keeps the earlier version; the database enforces it (database-rules §3a–3c).
7. **Never delete financial or stock records.** Reverse, void or credit instead. Master data is deactivated, not deleted.
8. **Stock** lives per SKU per location (Showroom, Warehouse). Every change writes a `StockMovement` and updates `StockLevel` in the same transaction. Stock may never go negative.
9. **Sets** have no stock of their own; availability is computed from pieces. A sold set stores each piece's allocated share (`InvoiceLineComponent.allocatedAmount`). Returns refund the allocated share + GST.
10. **Permissions are enforced on the server.** Hiding a button is never enough. Purchase cost and profit are visible only with `SEE_COST_PROFIT`.
11. **Every write that matters** (sale, payment, refund, discount approval, stock change, settings change, sign-in) writes an `ActivityLog` row.
12. **Times** stored in UTC, displayed in `America/Edmonton`. Paper: US Letter.
13. **The shop must work without internet.** Only Google Drive uploads (reports, backup), email and address suggestions may need it; they must queue and retry, never block a sale.
14. Every rule in `docs/calculations.md` has a unit test with the exact numbers given there.
15. No secrets in git. Use `.env` (git-ignored) and commit `.env.example`.
16. **Cross-platform (macOS for development, Windows for production).** Every script and file must work on both: no bash-only commands in `package.json` scripts (use Node scripts or cross-platform packages), build paths with `path.join`, keep a `.gitattributes` (LF for source, CRLF for `.ps1`/`.bat`/`.cmd`), never rely on case-sensitive file names, and take time zone and locale from settings, not from the operating system. GitHub Actions runs lint, typecheck and unit tests on `ubuntu-latest` on every push, and on `windows-latest` only with **Run workflow** (owner 2026-12-19: no GitHub billing for Windows minutes). The Windows package is built and tested on the Windows test laptop (`docs/BUILD-ON-WINDOWS.md`).

## How to work in each phase

1. Read the phase prompt and the docs it lists. Make a short plan (bullet list) and show it.
2. Build in small steps; run `pnpm lint`, `pnpm typecheck` and `pnpm test` before you say a step is done.
3. Add or update seed data so the owner can test with realistic sample data (Modern Sofa Set, Ria Dining Collection, Gold Pedestal Side Table, Milano Sofa, Oslo Coffee Table, sample customers Sarah Thompson etc. — see the screens).
4. At the end: update `README.md` and `docs/CHANGELOG.md`, commit with a clear message, push to GitHub.
5. Finish with a **"How to test this phase"** section in plain English: exact commands to start the app, the login to use, and 5–10 numbered things to click and the expected result.

### Speed rules (owner, 2026-11-28)

1. Make small decisions yourself and list them under **"Decisions I made"** in the report. Stop and
   ask only about money, stored data, security, permissions, or what the client sees on printed
   documents.
2. Plans: wait for the owner's OK only for **Phases 05 and 07**. For other phases, put the plan in the
   report and start.
3. When a phase is green (tests + CI), start the next one. Fixes from the owner's testing go in small
   separate `fix:` commits.
4. While building, run only the tests for what you changed; run the full suite once at the end.
5. No new features before go-live unless the owner approves; ideas go in `docs/AFTER-GO-LIVE.md`.

Quality rules are unchanged: every money/stock rule tested, 100% `packages/core` coverage, CI green on
Ubuntu and Windows.

## List screens

Every list screen (Inventory, Re-stock, Users, Activity log, and later Customers, Invoices, Expenses
and the rest) uses the shared `ListTable` component (`apps/web/src/components/ListTable.tsx`): the
page header, search, filters and buttons stay in place and only the rows scroll, inside a box that
fills the rest of the screen, with sticky column headings and the row count under it ("48 items").
Very long lists (Activity log) come in pages from the API, never thousands of rows at once.
Print / PDF / Excel always contain the whole list, not only the rows on screen. Numbers are
right-aligned (heading too); buttons never look like links.

## Commands the owner will use (keep these working)

```
pnpm install          # once
pnpm db:up            # start PostgreSQL in Docker
pnpm db:migrate       # apply migrations
pnpm db:seed          # load sample data
pnpm dev              # start api + web; open http://localhost:5173
pnpm test             # all tests
```

## Repository layout

```
apps/api        NestJS API, Prisma, jobs, PDF templates
apps/web        React app (screens from docs/screens)
packages/core   money, tax, set pricing, stock rules (pure, fully tested)
docs/           spec, schema, calculations, design, prompts
```
