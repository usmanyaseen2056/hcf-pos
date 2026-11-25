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
| `pnpm test:unit`  | Only the tests that need no database                                |
| `pnpm test:e2e`   | Browser tests (first time: `pnpm exec playwright install chromium`) |
| `pnpm lint`       | Check code style                                                    |
| `pnpm typecheck`  | Check TypeScript types                                              |

## Money rules (`packages/core`)

Every price, discount, GST, cash-rounding, set, return, profit, cost and stock calculation lives in
`packages/core` and nowhere else. It follows [docs/calculations.md](docs/calculations.md) exactly:
each numbered example there is a test with the same numbers, and the package must keep **100% test
coverage**.

```bash
pnpm --filter core test     # lists every vector (1.1 … 14.1) and prints the coverage table
```

The full coverage report is also saved as a web page: `packages/core/coverage/index.html`.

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

## Windows notes

Development happens on a Mac; the shop runs on **Windows**.

- **Shop server:** a dedicated Windows 10 or 11 mini PC on a UPS. PostgreSQL 16 is installed
  natively as a Windows service. The API — which also serves the built screens — runs as a Windows
  service that starts when the PC boots. **No Docker in production.** Installation steps come in
  Phase 11.
- **Shop PCs:** the three Windows PCs just open the app in Chrome or Edge on the shop network.
  Nothing is installed on them and no data is stored on them.
- **Docker** (`docker-compose.yml`) is only for the development Mac.
- **Rules for code and scripts** (CLAUDE.md rule 16):
  - `package.json` scripts must run in both the Mac terminal and Windows: no `rm -rf`, `export`,
    `VAR=value cmd` or single-quoted arguments. Use a Node script or a cross-platform package
    instead. Plain `&&` chains are fine.
  - Build file paths with `path.join` / `new URL(..., import.meta.url)`, never with `/` strings.
  - File names: never rely on upper/lower case (Windows ignores it).
  - Line endings are fixed by [.gitattributes](.gitattributes): LF for source, CRLF for `.ps1`,
    `.bat` and `.cmd`.
  - Time zone and locale come from the shop's settings, never from the computer's settings.

## GitHub

Every push runs the checks in [.github/workflows/ci.yml](.github/workflows/ci.yml):

- **Checks (ubuntu-latest)** and **Checks (windows-latest)**: Prisma validate and generate, lint,
  typecheck, unit tests and a production build.
- **Database tests (ubuntu-latest)**: PostgreSQL 16, migrations, then all unit and API tests.
