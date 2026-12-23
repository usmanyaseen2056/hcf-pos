# Online demo (your Mac + Cloudflare tunnel)

An online copy of the POS with **sample data only**, so the client can try it from anywhere.
It lives on the branch **`demo`** and never changes the shop's Windows install.

- The demo runs in Docker **on your Mac**: the app plus **its own PostgreSQL** (container
  `hcf-pos-demo-db`, data in the Docker volume `hcf-pos-demo-db-data`). It is never your
  development database; your `owner123` sample data stays on localhost only. The demo database opens
  no port on the Mac: only the demo app can reach it.
- A free **Cloudflare quick tunnel** gives it a public `https://….trycloudflare.com` address. No
  account, no card.
- The demo is online only while your Mac is on and the `pnpm demo:share` window is open. Each start
  gives a **new address**: send the client the new link each time.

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

## Start and stop the demo (3 steps)

1. Start **Docker Desktop** and wait until it says it is running.
2. In the project folder run `pnpm demo:share`. It starts the demo database, then the app, then the
   tunnel, and prints: `Demo is online:  https://something.trycloudflare.com`. Send that link and the
   logins below. (The very first time it also builds the image: 5–10 minutes.)
3. To stop: press **Ctrl+C** in that window. The tunnel and the app stop; the demo database keeps
   its data (and keeps running, so the next start is quick). `pnpm demo:share --stop` stops the demo
   database too (the data is still kept).

While it runs the Mac stays awake by itself (`caffeinate`). Keep the lid open and the charger in.
After updating the demo branch, start it with `pnpm demo:share --build` once.
`pnpm demo:share --local` starts it without the tunnel, on this Mac only (http://localhost:10000), to
try it first.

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
- **Reset demo data** (in the red bar, the Owner only): throws away everything made in the demo and
  loads the sample data again. Everyone is signed out.
- Turned off: Google Drive, backups (screens only), email, nightly jobs, keep-the-PC-awake, and the
  shop-LAN-only rule. Sign-in is still required and limited to 10 tries a minute; the sign-in
  cookie is HTTPS-only through the tunnel (on http://localhost, this Mac only, it is a plain cookie,
  so signing in works there too).
- PDFs are made one at a time (the container gets 512 MB of memory).
- The demo port is opened for this Mac only (`127.0.0.1`): other PCs reach it only through the
  tunnel address.

## Limits

- Online only while the Mac and the `pnpm demo:share` window are on. A new address on each start.
- Uploaded photos are lost when the demo is stopped (the app container keeps no disk). The sample
  logo comes back by itself; the data in the demo database stays.
- **Reset demo data** takes a few seconds.
- To throw the demo database away completely: `pnpm demo:share --stop`, then
  `docker rm hcf-pos-demo-db`, `docker volume rm hcf-pos-demo-db-data` and delete
  `apps/demo-db.password`. The next start makes a new one with fresh sample data.
- The Owner dashboard may show a "backup missed" alert: backups are off in the demo.
- Cloudflare's quick tunnels are meant for testing (no uptime promise).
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
  the environment, never on a command line), the app container `hcf-pos-demo` on `127.0.0.1:<port>`
  with 512 MB, then `cloudflared tunnel --url`.
- A far-away database also works (seed transactions get 10 minutes, `[demo]` progress lines), but
  every screen then waits for hundreds of round trips: keep the database next to the app.
- Tests: `apps/api/src/demo/demo-config.test.ts` and `apps/api/test/demo-mode.test.ts` (demo on and off).
