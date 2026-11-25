# Home Comfort Furniture — POS

Point-of-sale and business system for **Home Comfort Furniture**, a furniture showroom in Calgary,
Alberta. It handles sales and invoices (with 5% GST), payments, customers, inventory in the Showroom
and Warehouse, furniture sets, purchases, deliveries, returns, expenses and reports.

It runs on one server in the shop (a mini PC). The three shop computers open it in Chrome or Edge.
Daily work never needs the internet.

The full requirements are in [docs/srs.md](docs/srs.md). The build is done in phases; see
[docs/prompts/](docs/prompts/) and [docs/CHANGELOG.md](docs/CHANGELOG.md).

## What is inside

| Folder          | What it is                                                                 |
| --------------- | -------------------------------------------------------------------------- |
| `apps/api`      | The server: NestJS, Prisma 7 (PostgreSQL driver adapter), PostgreSQL 16    |
| `apps/web`      | The screens: React + Vite, black & gold design                             |
| `packages/core` | Money, GST, set-pricing and stock rules (pure TypeScript, `decimal.js`)    |
| `e2e`           | Browser tests (Playwright)                                                 |
| `docs`          | Requirements, database design, calculations, design rules, screen mock-ups |

## Start it on a Mac

You need: **Docker Desktop** (running — whale icon in the menu bar), **Node.js 22**, **pnpm** and
**git**.

First time only:

```bash
cd ~/Documents/POS/Furniture/hcf-pos
cp .env.example .env      # local settings (never put .env on GitHub)
pnpm install
```

Every time:

```bash
pnpm db:up          # start the database in Docker
pnpm db:migrate     # bring the database up to date
pnpm db:seed        # load sample data
pnpm dev            # start the app, then open http://localhost:5173
```

Stop the app with **Ctrl + C**. Stop the database with `pnpm db:down` (your data is kept).

> The database uses port **5433** on the Mac (not 5432), so it does not clash with a PostgreSQL that
> may already be installed on the Mac. Change `POSTGRES_PORT` and `DATABASE_URL` in `.env` together
> if you ever need another port.

## All commands

| Command           | What it does                                                        |
| ----------------- | ------------------------------------------------------------------- |
| `pnpm install`    | Install everything (once, and after pulling new code)               |
| `pnpm db:up`      | Start PostgreSQL in Docker                                          |
| `pnpm db:down`    | Stop PostgreSQL (data is kept)                                      |
| `pnpm db:migrate` | Apply database changes                                              |
| `pnpm db:seed`    | Load sample data                                                    |
| `pnpm db:reset`   | **Erase the local database** and rebuild it with sample data        |
| `pnpm dev`        | Start the API (port 3000) and the screens (http://localhost:5173)   |
| `pnpm build`      | Build everything for production                                     |
| `pnpm test`       | All unit and API tests (the database must be running)               |
| `pnpm test:e2e`   | Browser tests (first time: `pnpm exec playwright install chromium`) |
| `pnpm lint`       | Check code style                                                    |
| `pnpm typecheck`  | Check TypeScript types                                              |

## Checking that it works

- Open http://localhost:5173 — the **System health** box on the Dashboard should say
  **Database: connected**.
- Or open http://localhost:3000/api/health — it answers
  `{"status":"ok","database":"connected","version":"0.0.0",...}`.

## Rules every change follows

See [CLAUDE.md](CLAUDE.md). In short: money is `decimal.js` and `Decimal(12,2)` with half-up
rounding; GST once per invoice at the end; issued invoices never change; financial and stock records
are never deleted; permissions are checked on the server; times are stored in UTC and shown in
Calgary time.

## GitHub

Every push runs the checks in [.github/workflows/ci.yml](.github/workflows/ci.yml): Prisma validate
and generate, lint, typecheck, database migrations and all unit/API tests.
