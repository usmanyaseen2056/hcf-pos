# Phase 00 — Project foundation

Follow `CLAUDE.md`. Do only this phase; ask if anything is unclear.

Read `CLAUDE.md` fully, then `docs/srs.md` sections 16–17 and `docs/design.md`.

## Goal
Create the empty but working project so every later phase only adds features.

## Build
1. pnpm monorepo: `apps/api` (NestJS), `apps/web` (React + Vite + TS), `packages/core` (pure TS, decimal.js).
2. `docker-compose.yml` with PostgreSQL 16 (named volume, port 5432) and root scripts: `db:up`, `db:down`, `db:migrate`, `db:seed`, `db:reset`, `dev`, `build`, `test`, `lint`, `typecheck`.
3. Prisma 7 in `apps/api`: `prisma.config.ts`, copy `docs/schema.prisma` to `apps/api/prisma/schema.prisma` **unchanged**, create the first migration, generate the client. Confirm it applies to the Docker database.
4. API: health endpoint `GET /api/health` (returns db status, version). Global validation (Zod or class-validator), structured logging, error format `{ code, message }`.
5. Web: app shell exactly like the mock-ups — black sidebar with gold "HCF" logo, all menu items (Dashboard, POS (New Sale), Sales & Invoices, Customers, Inventory, Purchases, Suppliers, Deliveries, Returns, Expenses, Tasks, Reports, Settings), top bar, cream background, fonts and colour tokens from `docs/design.md`. Each menu item opens a placeholder page with its title. A page shows the API health.
6. Tooling: ESLint + Prettier, strict TypeScript, Vitest in all packages, Playwright set up with one smoke test (app loads, sidebar visible).
7. GitHub: `.gitignore`, `.env.example`, GitHub Actions running lint, typecheck, unit tests on every push. Ask the owner for the GitHub repo URL if it is not set as `origin` yet.
8. `README.md`: what the project is, how to start it on a Mac (Docker Desktop must be running), and the commands from `CLAUDE.md`.

## Owner's test checklist
1. `pnpm db:up` then `pnpm db:migrate` finish without errors.
2. `pnpm dev`, open http://localhost:5173 — black & gold shell with all menu items.
3. Clicking each menu item opens its page.
4. The health box says "Database: connected".
5. `pnpm test` shows all tests passing.

## Before you finish
- `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass. Paste the test summary.
- Seed data updated so this phase can be tried by clicking.
- `README.md` and `docs/CHANGELOG.md` updated. Commit and push to GitHub.
- End with **"How to test this phase"**: exact commands, the login to use, and the numbered checklist below with what the owner should see. Use plain English; the owner is not a developer.
