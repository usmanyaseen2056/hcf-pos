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
pnpm dev            # starts Docker + the database, applies database changes, starts the app
                    # then open http://localhost:5173
```

`pnpm dev` opens Docker Desktop by itself if it is closed (allow up to a minute), so the screen no
longer shows "Database not connected" just because Docker was not running. Run `pnpm db:seed` once
if you want the sample data.

If the app is already running and you see **"Database not connected"** (for example Docker Desktop
was quit): open Docker Desktop, or run `pnpm db:up`. The app reconnects by itself within a few
seconds; no restart needed.

Stop the app with **Ctrl + C**. Stop the database with `pnpm db:down` (your data is kept).

> The database uses port **5433** on the Mac (not 5432), so it does not clash with a PostgreSQL that
> may already be installed on the Mac. Change `POSTGRES_PORT` and `DATABASE_URL` in `.env` together
> if you ever need another port.

## All commands

| Command                            | What it does                                                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `pnpm install`                     | Install everything (once, and after pulling new code)                                                         |
| `pnpm db:up`                       | Start PostgreSQL in Docker                                                                                    |
| `pnpm db:down`                     | Stop PostgreSQL (data is kept)                                                                                |
| `pnpm db:migrate`                  | Apply database changes                                                                                        |
| `pnpm db:seed`                     | Load sample data (base + demo; safe to run again)                                                             |
| `pnpm db:seed:base`                | Load only the base data (no test users) — what a real install uses                                            |
| `pnpm db:reset`                    | **Erase the local database** and rebuild it with sample data                                                  |
| `pnpm dev`                         | Start Docker + database (and apply changes), then the API (port 3000) and the screens (http://localhost:5173) |
| `pnpm dev:app`                     | Start only the API and the screens (database must already be running)                                         |
| `pnpm build`                       | Build everything for production                                                                               |
| `pnpm test`                        | All tests; API tests use their own test database (Docker must run)                                            |
| `pnpm test:unit`                   | Only the tests that need no database                                                                          |
| `pnpm test:e2e`                    | Browser tests (first time: `pnpm exec playwright install chromium`) — see below                               |
| `pnpm lint`                        | Check code style                                                                                              |
| `pnpm typecheck`                   | Check TypeScript types                                                                                        |
| `pnpm --filter @hcf/api templates` | Rebuild `docs/templates/*.xlsx` after the import columns change                                               |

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

## Phase 09 — expenses, dashboards and reports

To try Phase 09 with the sample data, start the database and app using the commands under
[Start it on a Mac](#start-it-on-a-mac), then sign in as the Owner (`owner` / `owner123`). The demo
seed adds three sample expenses and sample tasks for today's date.

1. Open **Expenses**. Confirm the sample expenses appear with a month total.
2. Add a **Store purchase** for **$27.35**. At the 5% GST rate, the form should show **$1.30 GST**
   and **$26.05 before GST**; save it and confirm it appears in the list.
3. Open **Reports → Profit** for today. Expenses should increase by **$26.05** and net profit should
   decrease by **$26.05** after saving that purchase.
4. Open **Reports → Weekly sales**. The seven daily totals should add up to the week total.
5. Open **Reports → Monthly** and check its weeks, categories and employee totals.
6. Open **Reports → GST**. Net GST should equal GST collected minus GST refunded minus GST paid.
7. Open **Reports → Customer balances** and **Reports → Stock value & low stock**.
8. Use the report export buttons to save a PDF and an Excel file.
9. Sign out, sign in as Ayesha (`ayesha` / `ayesha123`), and confirm her dashboard shows her task.
   Mark it done, then try **Reports → Profit**; access should be refused.

For automated Phase 09 checks, run `pnpm test` with Docker Desktop running. To run the browser
check only, run `pnpm test:e2e -- e2e/sales4-reports.spec.ts` with Docker Desktop running; it starts
its own isolated browser-test app and database.

## Phase 10 — backups and the Owner's Google Drive

Sign in as the Owner and open **Settings → Backup** and **Settings → Google Drive**.

- **Backups** hold the database **and** the data folder (product photos, logos), are made at the
  closing time set on the Backup tab (or as soon as the main PC is on again if it was off), and on
  **Back up now**. They are locked with the Owner's **backup password**. Kept: 30 daily + one per
  month for 7 years, in `apps/api/backups` (Mac) / the backup folder on the main PC, an optional USB
  folder, and Google Drive.
- **Google Drive**: set up once with [docs/GOOGLE-DRIVE.md](docs/GOOGLE-DRIVE.md). To try it on the
  Mac without Google, put `DRIVE_MODE=folder` and `DRIVE_FOLDER=/Users/<you>/Desktop/fake-drive`
  in `.env`; "Connect" then needs no code and the files land in that folder.
- **Restore**: [docs/RESTORE.md](docs/RESTORE.md) (`scripts/windows/restore.ps1` on Windows,
  `pnpm --filter @hcf/api restore <file> --replace` on the Mac).
- On the Mac, `pg_dump` runs inside the Docker database (`hcf-pos-db`), so Docker Desktop must be on.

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
- **`Secure`** is decided by one setting, `COOKIE_SECURE` in `.env`. It is `https-only` by default,
  also in production, because the shop uses plain `http://` on its own network (client decision,
  27 Nov 2026: no certificate on the PCs, no domain, no cost).

### The shop network (plain HTTP)

Plain HTTP is not encrypted, so the shop network itself must be kept private:

1. **Staff PCs** (and staff phones/tablets) are on the shop's own network only.
2. **Customers** only ever get a **separate guest Wi-Fi**, which cannot reach the main PC. Most
   routers have a "Guest network" switch that does exactly this.
3. Never give customers the shop network's Wi-Fi password.

On the main PC itself, `http://localhost` is treated by browsers as a secure address.

## Windows go-live (Phase 11)

The owner guide is [docs/WINDOWS-INSTALL.md](docs/WINDOWS-INSTALL.md). **The package for the shop
is built on a Windows PC** with [docs/BUILD-ON-WINDOWS.md](docs/BUILD-ON-WINDOWS.md) (Download ZIP
of the branch, `corepack enable`, `pnpm install`, `pnpm deploy:windows`): it needs Windows' own
libraries, such as the sign-in password library, so a package built on the Mac does not work on
Windows. The account has no GitHub billing for Windows minutes, so pushes run CI on Ubuntu only;
the Windows jobs (checks, database tests, the full install test that also keeps the tested package
as a download) run only with **Actions → CI → Run workflow**.

The package is written to `dist/windows/HCF-POS`. Unzip or copy it to `C:\HCF-Install` on the main
PC; the installer is `C:\HCF-Install\HCF-POS\scripts\windows\install.ps1`; it uses the base
seed and asks for the starting invoice number, never the demo seed.

The shop network is plain HTTP by design. In production the API refuses addresses outside the exact
`SHOP_LAN_CIDRS` subnet supplied during installation, and Windows Firewall uses the same range.
Staff use the shop Wi-Fi; customers use guest Wi-Fi that cannot reach the main PC.

Production service checks:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\windows\health.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\windows\rotate-logs.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\windows\upgrade.ps1 -PackageDir "C:\HCF-Upgrade\HCF-POS"
```

Run the optional 10,000-SKU / 50,000-customer performance check with Docker running:

```bash
pnpm performance:check
```

## Browser tests (`pnpm test:e2e`)

They run their **own copy of the shop**, so they never touch your sample data or your containers:
database `hcf_pos_e2e` (dropped, recreated and loaded with the sample data on every run), API on port
3100 and screens on port 5174. Your `pnpm dev` (database `hcf_pos`, ports 3000 / 5173) can keep
running. Docker's PostgreSQL must be running (`pnpm db:up`). The "database down" test does not stop
anything: a switch between the test API and PostgreSQL cuts and refuses connections, the way a
stopped database does.

## Inventory (Phase 04)

- **Inventory** (everyone signed in): every product colour with Showroom, Warehouse, Reserved and
  Available; sets show complete sets ("4 sets"), counted from their pieces. Search by product, SKU or
  colour; filters All / Low stock / Out of stock / Damaged / Inactive. **Purchase cost and stock
  value only for people with "See purchase cost and profit"** — the server leaves them out for
  everyone else.
- **Add / edit products** (permission "Add and edit products, and import them from Excel": Owner;
  a Manager if granted): single item or set, supplier (or a new one), photo (PNG/JPG ≤ 5 MB, kept in
  the data folder), tax, the category's own details, colours, "allow piece removal" and its price
  rule, low-stock alert, SKU codes (staff type their own, or press **Generate** next to the box for
  the usual code, e.g. `MDR-SOF-GRY`, which can still be edited; required and unique — a code
  another product has is refused; client 2026-12-31), opening stock per location. A set's pieces are products
  the shop already sells (same stock) or new ones made with the set; each colour of a set has its own
  set price; the whole set is saved in one go. On Edit set, a piece's name, price and cost are only
  shown ("Edit item" changes them). The Owner sees set cost, profit and "customer saves".
- **Pieces of a set** (owner 2026-12-22): a set is one row with an arrow (▸) that opens its pieces
  underneath, each with its own stock, status and Edit button. A product has **"Also sell on its
  own"**: off for pieces made in Add set, on for everything else. With it off, the piece has no row
  of its own in Inventory and no tile on the sale screen (the set's tile is there); typing its exact
  SKU or name on the sale screen still finds it. Adjustments, counts and re-stock work per piece as
  before.
- **Stock changes** (permission "Stock adjustments, transfers and counts"): moves Warehouse ↔
  Showroom (no PIN; numbered TR-1, TR-2 …), adjustments with a reason **and a Manager/Owner PIN**,
  damaged stock with the Owner's decision (back to sellable, sell as clearance, return to supplier —
  waits for the supplier return — or write off), and stock counts per location approved with a PIN.
  While a count is open, its items are locked in that location (no sales from it, moves or
  adjustments), so the approval only corrects what was really miscounted.
  Every change goes through one stock service that writes the movement and the new level together;
  stock can never go below zero, and stock reserved for customers cannot be taken away. Each SKU has a
  history page.
- **Import from Excel**: Inventory → Import from Excel. The template is
  [docs/templates/products-import.xlsx](docs/templates/products-import.xlsx) (Instructions sheet,
  Products sheet with two examples, Set sizes sheet); the app's "Download Excel template" button gives
  the same file with the shop's current categories. Every bad row is listed with its row number and
  the reason, and **nothing is imported until the file is clean** — or the Owner chooses "Import the
  good rows only". Items that already exist are skipped and listed as "already exists - price and
  stock NOT changed". Files are treated as untrusted: .xlsx or .csv only, at most 5 MB and 5,000
  rows; formulas are never run. Each import is written in the Activity log.
- **Inventory → Re-stock** (permission "Stock adjustments, transfers and counts"): every SKU that
  is out, at or below its low-stock alert, or keeping a set from being sold ("Set blocked: Chair
  (Beige) out of stock"), grouped by supplier, with the quantity to order (Re-stock to − available −
  on order; you may change it on screen), Print / PDF and Excel. Last purchase cost only with "See
  purchase cost and profit". Each SKU's "Re-stock to" is set in the product form or the import
  template. The Owner dashboard shows "Re-stock needed: N items".
- **Long lists** (Inventory, Re-stock, Users, Activity log, and every later list): the search,
  filters and buttons stay in place, only the rows scroll, the column headings stay on top and the
  number of rows is shown under the list. Print / PDF / Excel always contain the whole list.
- **Reports → Stock value & low stock** (permission "All reports"): per category and location, the
  reorder list, Print / PDF (US Letter, with the printing logo) and Export Excel.
- **Settings → Categories**: categories and the details each one asks for (text, number, pick-list).
  Six default categories are part of the base data (added once, only while there are none).
- **Logo**: the client's logo is in the demo data — the SVG on the sign-in screen, the menu and
  Business settings; the PNG ("Logo for printing") on printed pages.

## Selling (Phase 05)

- **POS (New Sale)** (permission "Sell, make estimates, take payments"): product grid with
  search and category tabs; tap a set to remove pieces (price by the product's rule); quantities;
  discounts per line or for the whole bill (% or $). Above a person's own limit, or below the minimum
  profit, a Manager/Owner enters their PIN on this computer. Delivery charge, one Fulfilment
  choice (Delivery or Pickup) for the whole sale. Totals: Items → Discount → Delivery → Subtotal → GST → Total — all worked out on the server
  with the tested money rules, so the screen and the invoice always agree.
- **Current sale panel** (design 2026-12-22, compact rows 2026-12-27): the lines are a table of
  one-line rows, about 35 px each (Description · Qty · Price · Amount · red ✕); a long name ends in
  "…" with the whole text on hover, and a red "!" marks a line that needs attention. At least 12
  lines show at 1366 × 768 and 18 at 1920 × 1080 without scrolling the page. Tap a line's name to
  select it (a line just added is selected): only the selected line grows to show its details, big
  − / +, **Discount**, **Note** and, for a set, **Pieces** (closed until tapped). A set stays one
  line with its pieces in small text. A line's **Note** ("Legs in black", up to 200 characters) is
  saved with the line and printed under it on the invoice, receipt and estimate; it changes no price.
  One row of small buttons: Pickup · **Delivery…** (a pop-up: charge, date, delivered by, time window;
  then a summary bar in the cart) · Bill discount · **Due** · **Invoice note**. Buttons: Clear ·
  Estimate · Confirm & take payment. The sale screen uses the whole window width, with the cart on
  the left, the products in the middle and the main menu on the right (also on Edit invoice; the
  menu is on the right on every screen; client 2026-12-31); the lines keep at
  least ~45% of the cart's height and scroll, and the totals and buttons always stay in view
  (checked at 1366 × 720 and 1920 × 1080).
- **Owner view**: cost, profit and the lowest allowed price on the selected line, profit on the sale
  in one short line, and a **Hide profit** button that hides it completely while the customer is
  looking. Under 820 px tall the profit line and the "Items" row are left out.
- **Confirm sale** is one step: the next invoice number, the prices/tax/costs/set shares are saved
  on the invoice, the stock is reserved (Available goes down), the Activity log is written. Not
  enough stock → nothing is saved and no number is used.
- **Payments**: Card, e-Transfer (can be "pending" until confirmed — permission "Confirm that an
  e-Transfer arrived"), Cash (rounded to 5¢ only when cash pays the rest; change shown) and Store
  credit; advance, partial or full; receipt numbers R-312, R-313 …; money paid above the balance by
  card or e-Transfer becomes store credit. Every sale has a named customer (see 2026-12-11 below).
- **Printed documents** (PDF, US Letter, with the printing logo): invoice and estimate in the
  client's layout (2026-12-27: logo + tagline, INVOICE / ESTIMATE with the shop's details from
  Settings, Bill to / Deliver to box, Special Note box, the numbers and a grey Amount Due box, a
  gridded Item# · Qty · Description · Unit Price · Total table with set pieces under their set,
  Sub Total → Discount → GST → Delivery → Total → payments → Amount Due, then Signature, the Terms
  & Conditions and the thank-you line), payment receipt, and an 80 mm receipt for an optional
  receipt printer. Settings → Business & invoice has an optional **Tagline** printed under the logo.
- **Sales & Invoices**: one list of invoices and estimates (an "Estimates" button opens the estimates list; older quotations under "Older documents") with filters (waiting for
  delivery, balance due …) and the invoice page with items, payments, deliveries and history.
- **Customers**: search (name, phone, email, close spellings), add from the sale screen, "already
  exists" warning on the same phone or email, Canadian postal codes (A1A 1A1), balance, store credit
  and history. The Customers list shows each customer's main address ("+1" when there are more) and
  can be searched by street, city or postal code. There is no customer type or credit limit on
  screen (they changed nothing; saved values are kept in the database).

## Client changes (2026-12-11)

- **Customer search**: typing "M" lists everyone whose first **or** last name starts with M, A→Z;
  name matches come before phone / email matches. Fast with thousands of customers.
- **No walk-in**: Confirm sale and Estimate stay off until a customer is chosen; quick add = name +
  phone. The server refuses a sale without a customer.
- **Split payment** on Take payment: two or more methods in one confirm (e.g. $100 cash + $110 card),
  "+ Add another", what is left shown live; one receipt listing each method. Cash counts last and is
  rounded to 5¢ only when it pays the rest.
- **Finance**: payment method "Finance" (company, amount, optional reference) — the invoice counts as
  paid. Companies in **Settings → Finance companies**. **Sales & Invoices → Finance to collect**
  lists what the companies still owe the shop ("Mark received" with a date); the Owner dashboard
  shows the total. A finance sale cannot be returned — only the Owner (PIN) can allow it, as store
  credit only. Cancelling the order is the same: Owner only, everything paid becomes store credit.

## Estimates, deliveries, email (Phase 06; estimates changed 2026-12-11)

- **Estimate** (E-…): one document — a fixed price guaranteed until a date (30 days unless you change
  it), printed "ESTIMATE — price guaranteed until …" with a customer signature line. Steps as in
  the client's Wave flow (2026-12-12): Approve draft → Send estimate / Mark as sent (Resend) →
  Mark as accepted / rejected → Convert to invoice, each only at its turn; "Edit estimate" keeps
  the number and goes back to Draft ("Revised" on the PDF). Converting re-checks the stock at the
  estimate's prices; the invoice is due "On receipt" and says "From estimate E-…". Estimates list
  under Sales & Invoices → Estimates. Expired estimates are closed every night. Old quotations
  stay readable.
- **Deliveries**: schedule per invoice (date, time window, address, items, delivered by, driver pay),
  the day view with drivers, delivery notes (no prices). **Mark delivered** does everything at once:
  stock leaves the chosen location, the reservation ends, the balance collected becomes a payment, and
  the driver pay becomes a "Delivery payment" expense linked to the invoice (Expenses page).
  Customer pickups use the same steps. The **Dashboard** has a Deliveries box (for those who may
  manage deliveries): today's deliveries and pickups, late ones first in red, the counts for today,
  tomorrow and "not scheduled yet", and an "Open Deliveries →" button.
- **Cancel order** (permission "Returns…", Manager/Owner PIN, reason): before anything is delivered;
  a credit note cancels the invoice, the reserved stock goes back to Available, and the advance
  goes back the way it was paid (card to card, cash to cash …; a Finance sale all to store credit). The split is
  shown first; the Owner may choose all to store credit. Nothing is deleted.
- **Cancel some pieces** (since 2026-12-31 no longer a button on the invoice page — use **Edit
  invoice** to take pieces off; earlier cancellations still show; same permission and PIN, reason;
  client 2026-12-28, calculations §22):
  pieces not delivered or picked up yet are cancelled on a credit note; the rest of the order stays
  with the same invoice number. The credit lowers the balance first; the rest goes back (store
  credit, e-Transfer, card, cash last) or all to store credit (Owner). Delivery stays unless no piece
  is left to deliver and the Owner credits it.
- **Edit invoice** (called "Edit order" until 2026-12-31; on the invoice page next to **Cancel
  order**; permission "Edit order", default Owner + Manager; a Cashier can start it and a
  Manager/Owner PIN saves it; client 2026-12-29, calculations §23): the sale screen with the order's
  pieces not delivered yet — fewer, more, a new discount or new items. A credit note per invoice
  pieces come off and one new invoice with only what is new or changed; the credit lowers the old
  balance first, then pays the new invoice. Every invoice of an edited order shows "Order history";
  the sales list shows "edited ×N". **Since 2026-12-30 (calculations §25)** Edit order revises the
  SAME invoice — same number, "Revised <date> (revision N)", GST worked out once on the whole
  invoice. More to pay is a balance due; money back goes off the payments (store credit / e-Transfer
  / card / cash last; Finance → store credit). The invoice page lists every version under
  "Revisions" (earlier ones print as SUPERSEDED); the sales list shows "revised ×N"; reports book
  the difference on the revision day. Orders edited the old way keep their chain. Money back opens
  a **Give refund** screen (like Take payment; another method than paid, or store credit, needs the
  Owner's PIN) and prints a refund receipt.
- **Email** (optional): set `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` and `SMTP_FROM` in `.env` (see
  `.env.example`). Emails wait in a queue and go out by themselves when the internet works; without
  the settings they stay "Queued — email is not set up". Never blocks a sale.
- **Address suggestions** (on by default): `ADDRESS_SUGGEST_URL=https://photon.komoot.io` in `.env`
  (set by `.env.example` and the Windows installer). Canada only, Calgary first, then the rest of
  Alberta. Without internet, addresses are simply typed by hand. Remove the line to turn it off.

## Returns, exchanges, store credit (Phase 07)

- **Returns** (menu Returns, or "Return or exchange items" on an invoice): a Cashier starts it, a
  Manager or the Owner approves it with a PIN. Only **delivered or picked-up** pieces can be
  returned; pieces not handed over yet go through **Cancel order** or **Edit invoice**.
- **Money** (calculations §7): each piece gives back its own share of the sale + GST; the last
  return takes exactly what is left. The delivery charge is refunded only when "Refund the delivery
  charge too" is ticked. The credit first lowers what the customer still owes on the invoice; the
  rest goes back by a method used on the invoice (at most what was paid with it; cash rounded to
  5¢) or as **store credit** (always offered, never below 0, no expiry).
- **Return window**: Settings → Business → "Return window" (default 14 days after delivery or
  pickup). After it only the Owner can allow a return, with a reason (in the Activity log and on
  the return record).
- **Condition**: good → back to Showroom or Warehouse stock; damaged → Damaged stock, waiting for
  the Owner's decision (Inventory → Damaged stock). Free (0.00) pieces: the stock comes back, no
  credit note.
- **Exchange**: choose "Exchange for another item", add the new items; the credit pays the new
  invoice and the customer pays the difference (or gets it back / as store credit).
- **Credit note** CN-12 … (PDF, US Letter) for every return; listed with a PDF button on the
  invoice. The invoice itself never changes. The customer profile shows the store credit history.

## Purchases and suppliers (Phase 08)

Menu **Purchases** and **Suppliers** (permission "Purchase orders, goods receipts and supplier
payments" — the Owner, or a Manager it is given to; whoever has it sees purchase costs).

- **Purchase orders** PO-31 …: Draft → Sent → Partly received → Received; a Draft or Sent order can
  be changed or cancelled until goods arrive, a partly received one closed ("the rest will not
  come"). Print / email to the supplier (PDF, US Letter). **Add low-stock items** fills in this
  supplier's Re-stock suggestions; a line can be a **special order** for a customer's invoice piece
  that is not delivered yet. Inventory → Re-stock → **Create purchase orders** makes one draft per
  supplier with the quantities on screen; the list's **On order** = ordered − received on open
  orders (drafts too).
- **Receive goods** (GR-1 …) into the Warehouse (default) or Showroom: good units become stock,
  damaged ones go to Damaged stock ("Goods receipt GR-…"). The average cost is updated from the
  good units (calculations §10).
- **Suppliers**: balance (we owe), unpaid bills, paid this month, open POs; the ledger (bills,
  payments, returns with the running balance). **Enter bill** (pre-filled from the goods received;
  GST pre-filled at 5% and can be changed to match the paper); **Record payment** (e-Transfer,
  card, cash, cheque — shared over the ticked bills oldest first, never more than owed); **Return
  items** (damaged or good stock): credit = cost + GST, put on the chosen bill first, anything left
  is used by the next bill (calculations §16).

## Client change requests (2026-12-08)

- **Products → Category → "+ Add new category"**: a small window creates the category (name and
  how sizes are given) and selects it, without leaving the product form. Needs "Products".
- **New sale — one delivery per sale**: one **Fulfilment** choice (Delivery or Pickup) for the whole
  sale instead of one per line, so the cart never shows two delivery lines. Pickup clears the
  delivery charge. The same single choice is used when an estimate is converted to an invoice.
- **New sale — pieces of a set in the cart**: under a set line, "One less …" / "Remove …" and
  "One more …" / "Put back …" change the pieces (e.g. 3 of 4 chairs); the price follows
  calculations §5. The last piece cannot be removed (remove the line instead).
- **New sale — layout**: on a wide screen the products and the cart scroll separately; the
  customer, the total and the payment buttons always stay in view.
- **New sale — Delivered by**: with Delivery chosen, a "Delivered by" card picks the delivery
  company (phone and address shown). **+ Add delivery company** adds a new one without leaving the
  sale (Managers / Owner with the Settings permission; others only pick). A company chosen without a
  date still makes the delivery, "no date yet".
- **New sale — Delivery time**: next to the delivery date, "Time window": Any time, Morning 9–12,
  Afternoon 12–4, Evening 4–8 or Custom… (From / To). Choose the date first. "To" must be later
  than "From".
- **Sign-in limit**: 10 tries a minute per computer, always on in production. Only the browser
  tests turn it off (`SIGN_IN_LIMIT=off`, refused in production).
- **New sale — button** "Estimate" (it replaced "Quotation" on 2026-12-11); **bigger product photos** (about twice the
  size); click a photo to see it full size, click the name/price part to add it.
- **Suppliers**: the form says **Company name**; lists show the company first and the contact person
  under it. Each supplier has a **Payments** list (date, amount, method, reference, recorded by)
  with **Total paid**, and **Files**: "Add file" (PDF, Word, Excel, JPG/PNG, up to 20 MB; the real file type is checked)
  with an optional note. Files are kept in the data folder (so they are in the backups), can be
  opened or downloaded any time, and are **deactivated, never deleted** ("Show deactivated").
  Permission "Purchase orders, goods receipts and supplier payments".
- **Delivery companies** (Settings → Delivery people, kind Company): email, address and notes. Pick
  the company ("Delivered by") on the sale screen, when scheduling a delivery, or on the Deliveries
  page. The invoice shows "Delivered by: Company · phone" in the DELIVER TO box; the delivery note
  shows the phone after the name.

## Sample data

- **Base** (every installation): roles and permissions, GST 5% from 2026-01-01, tax categories,
  expense categories, the 6 default product categories (only if there are none), Showroom and
  Warehouse, document counters (**all start at 1**; a real
  installation can set the first invoice number with `pnpm db:seed:base -- --invoice-start=N`).
  Running it again never changes
  anything that already exists — it never resets a document number.
- **Demo** (local testing only): business details with `[placeholders]`, the client's logo (copied
  into the data folder), PC-1 to PC-3, the users above, suppliers `[Supplier A/B/C]`, delivery
  people, 7 products from the mock-ups (Modern Sofa Set in 3 colours, Ria Dining Collection, Milano,
  Oslo, Aria, Nordic, Luna — 21 SKUs with Showroom/Warehouse stock; 2 damaged items waiting for a
  decision). The Gold Pedestal Side Table is **not** in the demo data: you add it yourself in the
  Phase 04 test. Customers Sarah Thompson, Priya Sharma, Daniel
  Okafor and Mark Lee (Sarah and Daniel have an address); two sample finance companies. An Accent Cushion Set
  ($45.99) for the cash-sale test. Two finished sample sales for trying returns (only with
  `pnpm db:seed`, Phase 07): **#182** Daniel — Oslo Coffee Table Walnut, picked up 20 days ago
  (past the return window); **#183** Sarah — Milano Sofa + Oslo Coffee Table 10% off + $79
  delivery = $1,776.71, delivered 2 days ago, paid by card. Sample purchasing (Phase 08, only
  with `pnpm db:seed`): **PO-29** `[Supplier B]` 2 × Nordic Bed Queen, received (GR-1), bill
  PI-2201 $1,344.00 with $500.00 paid → owes $844.00; **PO-30** `[Supplier C]` 4 × Oslo Coffee
  Table Walnut, sent, not received. `[Supplier A]` is left empty for the Phase 08 test. Document
  numbers then continue at invoice **184**, E-17, Q-41, CN-12, R-312, DN-71, PO-31, GR-2, SR-1.

To look at the data: `pnpm --filter api prisma studio`, then open the address it prints
(e.g. http://localhost:51212).

## Database rules

The database refuses bad data on its own, even if the app is bypassed (see
[docs/database-rules.md](docs/database-rules.md)): stock can never go negative, issued invoices
cannot be changed, money and stock records cannot be deleted, payments cannot be allocated beyond
their amount, store credit never goes below zero, supplier bills and credits add up and are never
paid or credited beyond their total, and invoice numbers are taken with a lock so two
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
- **Backups:** a folder on the main PC plus an encrypted copy in the Owner's own Google Drive (USB
  drive optional); they include the data folder (product photos, logos), not only the database. The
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
