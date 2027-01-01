# Online demo (your Mac + Tailscale Funnel)

An online copy of the POS with **sample data only**, so the client can try it from anywhere.
It lives on the branch **`demo`** and never changes the shop's Windows install.

- The demo runs in Docker **on your Mac**: the app plus **its own PostgreSQL** (container
  `hcf-pos-demo-db`, data in the Docker volume `hcf-pos-demo-db-data`). The app's data folder
  (uploaded logo, product photos, receipts) is in its own volume `hcf-pos-demo-app-data`. It is never your
  development database; your `owner123` sample data stays on localhost only. The demo database opens
  no port on the Mac: only the demo app can reach it.
- **Tailscale Funnel** (free Personal plan) gives it a public address that **never changes**:
  `https://<your-mac>.<your-tailnet>.ts.net`. Send the client the link once.
- Once started, the demo stays on: it **comes back by itself after the Mac restarts** (Docker
  restarts both containers, Tailscale keeps Funnel on, and a login item checks both and keeps the
  Mac awake). It is off only when you stop it.

## Once: install Tailscale and allow Funnel

1. Download **Tailscale for Mac** from https://tailscale.com/download/mac (or the Mac App Store) and
   install it. The installer asks for your Mac password once.
2. Open **Tailscale** (Applications). It asks to add a VPN configuration: click **Allow**.
3. Click **Log in** and sign in with Google, Microsoft, GitHub or Apple. Pick the free **Personal**
   plan if asked.
4. In the Tailscale menu (icon at the top right of the screen) → **Settings**: turn on
   **Launch Tailscale at login**.
5. *(Optional, do it before you send the link: it changes the address.)* At
   https://login.tailscale.com/admin/machines → your Mac → **⋯ → Edit machine name**, e.g.
   `hcf-demo`. The address becomes `https://hcf-demo.<your-tailnet>.ts.net`.
6. The first `pnpm demo:share` (below) shows a link **"Funnel is not enabled… visit
   https://login.tailscale.com/…"**. Open it, click **Enable**, and go back to the window: it carries
   on by itself.

## Once: the three passwords in `apps/demo.env`

Open `apps/demo.env` (git-ignored, never committed) and fill in the three passwords (10+ characters
each, no quotes, no spaces around `=`):

| Name | Sign-in |
|---|---|
| `DEMO_OWNER_PASSWORD` | **owner** |
| `DEMO_MANAGER_PASSWORD` | **maria** (Manager) |
| `DEMO_CASHIER_PASSWORD` | **ayesha** (Cashier) |

Leave `DEMO_MODE=true` and `TRUST_PROXY_HOPS=1` as they are. There is no database address to fill
in: `pnpm demo:share` makes the demo database itself, with a password it makes once and keeps in
`apps/demo-db.password` (git-ignored, readable only by you). Do not add Google, email (SMTP) or
`SHOP_LAN_CIDRS` values: the demo turns those off anyway.

Optional: `DEMO_START=empty` makes the **very first** start an empty shop instead of the sample
shop (client 2027-01-01). It changes nothing once the demo has data.

### Empty shop or sample data (client 2027-01-01)

The demo keeps the client's data on every start, restart and `pnpm demo:share --build`: the sample
data is loaded only on the very first start. To switch on purpose:

| Command | What it does |
|---|---|
| `pnpm demo:share --empty-shop` | Backs the demo database up, then removes products, sets, SKUs, stock, customers, suppliers, sales, invoices, estimates, payments, purchases, deliveries, expenses, tasks and the activity log. Keeps business settings + logo, users, passwords, PINs, categories, tax, delivery companies / drivers, services, finance companies and terms. Invoices start at **786**; other documents at 1. |
| `pnpm demo:share --sample-data` | Backs the demo database up, then loads the sample shop again (settings back to the sample ones). |

Both keep the demo running; everyone signs in again. Backups are in `apps/demo-backups/`
(git-ignored, never in the Docker image). To put a backup back:
`docker exec -i hcf-pos-demo-db psql -U hcf_demo -d hcf_demo < apps/demo-backups/<file>.sql`.
In the demo itself, **Reset demo data** asks "Empty shop or sample data?" and warns that
everything added will be removed.

## Once: Mac settings so it stays online

1. **Docker Desktop** → Settings (gear) → General → turn on **Start Docker Desktop when you sign in
   to your computer**.
2. **System Settings → Battery → Options…**: turn on **Prevent automatic sleeping on power adapter
   when the display is off**, and set **Wake for network access** to **Always** (or "Only on Power
   Adapter").
3. **System Settings → Users & Groups → Automatically log in as**: choose your user. Docker Desktop
   and Tailscale start only after someone signs in, so without this the demo waits at the sign-in
   screen after a restart. (Your choice: anyone who restarts the Mac then reaches your desktop.)
4. Keep the **charger in** and the **lid open**: a closed MacBook lid always sleeps.
5. Restart after power failure: a MacBook has no such setting (its battery keeps it on during a short
   power cut). After a macOS update restart, the demo comes back by itself.

## Start and stop the demo

1. Start **Docker Desktop** and make sure **Tailscale** is connected.
2. In the project folder run `pnpm demo:share`. It starts the demo database, then the app, then
   Funnel, and prints: `Demo is online:  https://….ts.net`. Send that link and the logins below.
   (The very first time it also builds the image: 5–10 minutes.)
3. You may close the window: the demo keeps running, and after a restart of the Mac it comes back
   by itself, at the same address.
4. To stop:
   - **Ctrl+C** in that window: stops the app; it will not come back after a restart. Funnel stays
     switched on (visitors see an error page) and the demo database keeps running with its data.
   - `pnpm demo:share --stop` (any time, any window): stops the app and the demo database (data
     kept), switches Funnel off and removes the start after a restart.

After updating the demo branch, start it with `pnpm demo:share --build` once.
`pnpm demo:share --local` starts it on this Mac only (http://localhost:10000), without Funnel and
without the start after a restart, to try it first. What the login item did after a restart is
written to `~/Library/Logs/hcf-pos-demo.log`.

## Give the client the address and the logins

| Sign-in | Role | Password | Approval PIN |
|---|---|---|---|
| `owner` | Owner | your `DEMO_OWNER_PASSWORD` | 1234 |
| `maria` | Manager | your `DEMO_MANAGER_PASSWORD` | 2468 |
| `ayesha` | Cashier | your `DEMO_CASHIER_PASSWORD` | — |

The test passwords from the README (`owner123` …) never work in the demo. To change a password:
edit `apps/demo.env`, stop the demo and start it again. Nothing else changes.

## What is different in the demo

- A red bar on top: **DEMO — test data only**.
- **Reset demo data** (in the red bar, the Owner only): asks **Empty shop or sample data?**, warns
  that everything added in the demo is removed, then starts again with the choice. Everyone is
  signed out. The bar says "· empty shop" while the demo is an empty shop.
- Turned off: Google Drive, backups (screens only), email, nightly jobs, keep-the-PC-awake, and the
  shop-LAN-only rule. Sign-in is still required and limited to 10 tries a minute; the sign-in
  cookie is HTTPS-only when the visit came over HTTPS (on http://localhost, this Mac only, it is a
  plain cookie, so signing in works there too).
- PDFs are made one at a time (the container gets 512 MB of memory).
- The demo port is opened for this Mac only (`127.0.0.1`): other PCs reach it only through the
  Funnel address.

## Limits

- Online only while the Mac is on, awake, signed in and connected to the internet.
- Uploaded logos and photos are kept when the demo is stopped or rebuilt (`--stop`, `--build`):
  they are in the volume `hcf-pos-demo-app-data` (since 2026-12-31; before, they were lost and the
  logo answered with an error). If a logo file is ever missing, the sample logo takes its place by
  itself on the next start.
- **Reset demo data** takes a few seconds.
- To throw the demo database away completely: `pnpm demo:share --stop`, then
  `docker rm hcf-pos-demo hcf-pos-demo-db`,
  `docker volume rm hcf-pos-demo-db-data hcf-pos-demo-app-data` and delete
  `apps/demo-db.password`. The next start makes a new one with fresh sample data.
- The Owner dashboard may show a "backup missed" alert: backups are off in the demo.
- The Funnel address shows your Mac's name and tailnet name (rename them as in step 5 above).
  Funnel carries only the demo; nothing else on your Mac is shared.
- Never type real customer data into the demo.

## Updating the demo

After a change is merged into `main`:

```
git checkout demo
git merge main
git push
pnpm demo:share --build
```

The demo-only code is in its own files (`apps/api/src/demo/`, `apps/web/src/demo/`, `Dockerfile`,
`scripts/demo-share.mjs`, `render.yaml`, this file), so these merges do not conflict.

## Other option: Render.com (needs a card)

`render.yaml` is still here: Render → **New → Blueprint** → repo `hcf-pos`, branch `demo`, paste
a PostgreSQL address (e.g. a free Neon database in the same region as Render, "direct" string with
pooling off) and the three passwords. It deploys on every push to `demo`, sleeps after 15 minutes without visitors,
and keeps no uploaded photos.

## For the developer: what the demo code does

- `DEMO_MODE=true` (set in the `Dockerfile`): `apps/api/src/demo/demo-config.ts` checks the three
  passwords and turns off jobs, email, Google Drive and the LAN rule; the cookie is `Secure` whenever the visit
  came over HTTPS (`X-Forwarded-Proto` from the one trusted proxy, `TRUST_PROXY_HOPS`).
- On start (`main.ts` → `demo-boot.ts`): migrations are applied (tracked in `demo.migrations`), the
  sample data is loaded once when there are no users (other sample users are deactivated), the three
  passwords are set on every start, and the sample logo files are written back.
- `POST /api/demo/reset` (Owner only, demo only): drops and recreates the `public` schema, then the
  same start steps. `/api/backup` and `/api/drive` accept only GET in the demo.
- PDFs: `PDF_LOW_MEMORY=true` starts Chromium with low-memory flags and renders one PDF at a time.
- `scripts/demo-share.mjs`: Docker network `hcf-pos-demo-net`, `postgres:16` container
  `hcf-pos-demo-db` (user/database `hcf_demo`, password from `apps/demo-db.password`, passed through
  the environment, never on a command line), the app container `hcf-pos-demo` on `127.0.0.1:10000`
  with 512 MB (both with restart policy `unless-stopped`), then `tailscale funnel --bg 10000`
  (the CLI is `tailscale` on the PATH or `/Applications/Tailscale.app/Contents/MacOS/Tailscale`).
- Start after a restart: `~/Library/LaunchAgents/com.hcf-pos.demo.plist` runs a copy of the script
  (`~/Library/Application Support/hcf-pos-demo/demo-share.mjs --resume`; macOS does not let login
  jobs read `~/Documents`) when the file `…/hcf-pos-demo/on` exists. It waits for Docker Desktop and
  Tailscale, starts what is stopped, turns Funnel on if needed and keeps `caffeinate -i` running until
  the demo is turned off. `--print-agent` prints that file (developer check).
- A far-away database also works (seed transactions get 10 minutes, `[demo]` progress lines), but
  every screen then waits for hundreds of round trips: keep the database next to the app.
- Tests: `apps/api/src/demo/demo-config.test.ts` and `apps/api/test/demo-mode.test.ts` (demo on and off).
