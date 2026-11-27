# Home Comfort Furniture — POS

Point-of-sale and business system for **Home Comfort Furniture**, a furniture showroom in Calgary,
Alberta. It handles sales and invoices (with 5% GST), payments, customers, inventory in the Showroom
and Warehouse, furniture sets, purchases, deliveries, returns, expenses and reports.

It runs on the shop's own Windows 11 PCs: one of them (the "main PC") runs the app and database in
the background; the others open it in Chrome or Edge. Daily work never needs the internet.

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

| Command             | What it does                                                                    |
| ------------------- | ------------------------------------------------------------------------------- |
| `pnpm install`      | Install everything (once, and after pulling new code)                           |
| `pnpm db:up`        | Start PostgreSQL in Docker                                                      |
| `pnpm db:down`      | Stop PostgreSQL (data is kept)                                                  |
| `pnpm db:migrate`   | Apply database changes                                                          |
| `pnpm db:seed`      | Load sample data (base + demo; safe to run again)                               |
| `pnpm db:seed:base` | Load only the base data (no test users) — what a real install uses              |
| `pnpm db:reset`     | **Erase the local database** and rebuild it with sample data                    |
| `pnpm dev`          | Start the API (port 3000) and the screens (http://localhost:5173)               |
| `pnpm build`        | Build everything for production                                                 |
| `pnpm test`         | All tests; API tests use their own test database (Docker must run)              |
| `pnpm test:unit`    | Only the tests that need no database                                            |
| `pnpm test:e2e`     | Browser tests (first time: `pnpm exec playwright install chromium`) — see below |
| `pnpm lint`         | Check code style                                                                |
| `pnpm typecheck`    | Check TypeScript types                                                          |

## Test logins (sample data, local testing only)

`pnpm db:seed` creates these users. **They exist only in the demo data**: the demo seed refuses to
run on a real installation (`NODE_ENV=production`).

| Who                 | Username | Password    | Approval PIN | Discount limit |
| ------------------- | -------- | ----------- | ------------ | -------------- |
| Owner               | `owner`  | `owner123`  | 1234         | 100%           |
| Maria S. (Manager)  | `maria`  | `maria123`  | 2468         | 100%           |
| Ayesha K. (Cashier) | `ayesha` | `ayesha123` | —            | 10%            |
| Bilal R. (Cashier)  | `bilal`  | `bilal123`  | —            | 10%            |

These sample users are not asked to change their password at first sign-in; real users created in
the app are.

## Signing in

- Tap your name, enter your password. Each computer is asked once "Which computer is this?" (PC-1,
  PC-2, PC-3); the answer is shown on screen and in the activity log.
- **5 wrong passwords lock the account.** The Owner unlocks it in Settings → Users. The Owner's own
  account unlocks itself after 15 minutes (logged).
- **10 minutes without use locks the screen**; the password unlocks it. The server enforces this, so
  refreshing the page does not skip it.
- **Every session ends at 04:00** (shop time, from Business settings), so nobody is signed out in the
  middle of a shift.
- New users, and users whose password the Owner reset, must choose their own password first (at least
  8 characters, different from the old one). Changing or resetting a password signs that person out
  on every other PC.
- Passwords and PINs are stored only as Argon2id hashes and never written to any log.
- **After every sign-in you start on your own Dashboard.** Only when your own session ended by itself
  (04:00, password reset) and you sign in again on the same browser tab are you taken back to the
  page you were on — if you may still open it. "Sign out" forgets it.
- **If the database stops** (or the main PC's database restarts) nobody is signed out: the pill turns
  red ("Database not connected") and, when it is back, it turns green and every screen fills in again
  by itself within a few seconds. No reload, no restart.

## Using it from the other shop PCs (during development)

1. On the Mac, run `pnpm dev`. When it is ready it prints the address to use, for example:
   `Other PCs / phones on this Wi-Fi: http://192.168.1.13:5173`.
2. On the other PC or phone (on the **same Wi-Fi**, not mobile data or a guest network), type that
   address exactly, starting with `http://` (not `https://`). If the Mac asks whether to allow
   incoming connections for "node", click **Allow**.
3. If the page says the app could not start, update the browser (Chrome, Edge or Safari).

How the sign-in stays safe on the shop network:

- The cookie holds only a random 256-bit key; the database stores only its fingerprint (SHA-256).
- `HttpOnly` (page scripts cannot read it) and `SameSite=Strict` (other websites cannot use it).
- Every change must carry the app's own `X-HCF-Request` header, which other websites cannot send.
- **`Secure`** is decided by one setting, `COOKIE_SECURE` in `.env`: `always` in production (HTTPS
  only), `https-only` during development so sign-in can be tried over plain `http://` on the shop
  network. Plain HTTP is not encrypted — fine for testing, not for the shop.

### HTTPS on the shop network (to decide in Phase 11 — nothing built yet)

The goal is that the other PCs need **nothing installed**:

1. **Recommended: a real certificate for a shop name** (e.g. `pos.<shop-domain>.ca`). The name points
   to the main PC's address on the shop network, and a free Let's Encrypt certificate is obtained
   with the domain's DNS (the "DNS challenge" — the main PC never has to be reachable from the
   internet). Every browser trusts it with nothing installed on the PCs. Needs a domain (about $15 a
   year) and internet every few weeks for automatic renewal; the shop keeps working offline in
   between.
2. **A private shop certificate** (own certificate authority). No domain or internet needed, but a
   one-time "trust this certificate" step on each PC.
3. **Plain HTTP** on the shop network. Nothing to install, but passwords would travel unencrypted on
   the shop Wi-Fi. Not recommended.

On the main PC itself, `http://localhost` is treated by browsers as a secure address.

## Browser tests (`pnpm test:e2e`)

They run their **own copy of the shop**, so they never touch your sample data or your containers:
database `hcf_pos_e2e` (dropped, recreated and loaded with the sample data on every run), API on port
3100 and screens on port 5174. Your `pnpm dev` (database `hcf_pos`, ports 3000 / 5173) can keep
running. Docker's PostgreSQL must be running (`pnpm db:up`). The "database down" test does not stop
anything: a switch between the test API and PostgreSQL cuts and refuses connections, the way a
stopped database does.

## Sample data

- **Base** (every installation): roles and permissions, GST 5% from 2026-01-01, tax categories,
  expense categories, Showroom and Warehouse, document counters (**all start at 1**; a real
  installation can set the first invoice number with `pnpm db:seed:base -- --invoice-start=N`).
  Running it again never changes
  anything that already exists — it never resets a document number.
- **Demo** (local testing only): business details with `[placeholders]`, PC-1 to PC-3, the users
  above, suppliers `[Supplier A/B/C]`, delivery people, categories, 8 products from the mock-ups
  (Modern Sofa Set in 3 colours, Ria Dining Collection, Milano, Oslo, Gold Pedestal, Aria, Nordic,
  Luna — 22 SKUs with Showroom/Warehouse stock), and customers Sarah Thompson, Priya Sharma, Daniel
  Okafor, Mark Lee and Walk-in customer. Document numbers start at invoice **184**, E-17, Q-41,
  CN-12, R-312, DN-71, PO-31.

To look at the data: `pnpm --filter api prisma studio`, then open the address it prints
(e.g. http://localhost:51212).

## Database rules

The database refuses bad data on its own, even if the app is bypassed (see
[docs/database-rules.md](docs/database-rules.md)): stock can never go negative, issued invoices
cannot be changed, money and stock records cannot be deleted, payments cannot be allocated beyond
their amount, store credit never goes below zero, and invoice numbers are taken with a lock so two
PCs never get the same number. Every rule has a test.

**Tests use their own database.** `pnpm test` creates `hcf_pos_test` from scratch every time, so your
sample data in `hcf_pos` is never touched by tests.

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

- **The shop's PCs:** the client's existing **Windows 11 (Home or Pro)** PCs — 1, 2 or 3, as they
  choose. **No dedicated server, no UPS, no external drive.**
- **Main PC:** the front-counter PC that staff switch on first (not necessarily the Owner's).
  PostgreSQL 16 and the app (which also serves the screens) are installed on it as background
  Windows services that start at boot. **No Docker in production.** With one PC, everything runs on
  it. Installation steps come in Phase 11.
- **Other PCs** (including the Owner's): only Chrome or Edge — nothing installed, no data stored.
  They can sell and see whatever their permissions allow.
- **The client's Windows is left alone:** no new Windows users, no password or power-setting changes.
  While the app runs during business hours it keeps the main PC awake through the Windows API only.
- **Backups:** a folder on the main PC plus the encrypted cloud copy (USB drive optional). The
  database password and data folder are not readable by a normal Windows user. If PostgreSQL stops
  or a nightly backup is missed, the Owner dashboard shows an alert (Phases 09/10).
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
- **Database tests (ubuntu-latest)** and **Database tests (windows-latest)**: PostgreSQL 16
  installed natively (no Docker), migrations, the seed run twice, then all tests including the
  database rules and document numbers.
