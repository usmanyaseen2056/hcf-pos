# Online demo (Render + Neon)

An online copy of the POS with **sample data only**, so the client can try it from anywhere.
It lives on the branch **`demo`** and never changes the shop's Windows install.

- Free hosting: **Render.com** Web Service (Docker, 512 MB) + **Neon** PostgreSQL (free).
- The GitHub repository stays private.
- Every push to `demo` deploys again automatically.

## 1. Create the database (Neon), about 3 minutes

1. Go to <https://neon.tech> and sign in (GitHub sign-in is fine).
2. **New project** → name `hcf-pos-demo`, PostgreSQL **16**, region **AWS US West (Oregon)**.
3. On the project page click **Connect**. Turn **Connection pooling OFF** (the "direct" string).
4. Copy the connection string. It looks like
   `postgresql://user:password@ep-xxxx.us-west-2.aws.neon.tech/neondb?sslmode=require`.
   Keep it private: it is the database password.

## 2. Create the web service (Render), about 5 minutes

1. Go to <https://render.com> and sign in **with GitHub**. Allow Render to see the private repository
   `hcf-pos` (only that one is enough).
2. **New** → **Blueprint** → pick the `hcf-pos` repository, branch **`demo`**. Render reads
   `render.yaml` and shows one service: `hcf-pos-demo` (free).
3. It asks for 4 values. Paste:

   | Name | What to paste |
   |---|---|
   | `DATABASE_URL` | the Neon string from step 1.4 |
   | `DEMO_OWNER_PASSWORD` | a password you make up for **owner** (10+ characters) |
   | `DEMO_MANAGER_PASSWORD` | a password for **maria** (Manager) |
   | `DEMO_CASHIER_PASSWORD` | a password for **ayesha** (Cashier) |

   `DEMO_MODE=true` and `TRUST_PROXY_HOPS=1` are filled in already. Do **not** add Google, email
   (SMTP) or `SHOP_LAN_CIDRS` values: the demo turns those off anyway.
4. Click **Apply**. The first build takes about 8–10 minutes. When the log says `Live`, open the
   address Render shows (`https://hcf-pos-demo….onrender.com`).
5. The first start creates the tables and loads the sample data (about 30 seconds).

## 3. Give the client the address and the logins

| Sign-in | Role | Password | Approval PIN |
|---|---|---|---|
| `owner` | Owner | your `DEMO_OWNER_PASSWORD` | 1234 |
| `maria` | Manager | your `DEMO_MANAGER_PASSWORD` | 2468 |
| `ayesha` | Cashier | your `DEMO_CASHIER_PASSWORD` | — |

The test passwords from the README (`owner123` …) never work in the demo. To change a password:
Render → the service → **Environment** → edit the value → **Save**. The demo restarts and the new
password works (nothing else changes).

## What is different in the demo

- A red bar on top: **DEMO — test data only**.
- **Reset demo data** (in the red bar, the Owner only): throws away everything made in the demo and
  loads the sample data again. Everyone is signed out.
- Turned off: Google Drive, backups (screens only), email, nightly jobs, keep-the-PC-awake, and the
  shop-LAN-only rule. Sign-in is still required and limited to 10 tries a minute; cookies are
  HTTPS-only.
- PDFs are made one at a time (512 MB of memory).

## Limits of the free plan

- After about 15 minutes with no visitor, Render puts the demo to sleep: the next visit takes about
  a minute to open. That is normal.
- Uploaded photos and logos are lost when Render restarts the demo (no disk on the free plan). The
  sample logo comes back by itself; the data in the database stays.
- The Owner dashboard may show a "backup missed" alert: backups are off in the demo.
- Never type real customer data into the demo.

## Updating the demo

After a change is merged into `main`:

```
git checkout demo
git merge main
git push
```

Render deploys again by itself (about 8 minutes). The demo-only code is in its own files
(`apps/api/src/demo/`, `apps/web/src/demo/`, `Dockerfile`, `render.yaml`, this file), so these merges
do not conflict.

## For the developer: what the demo code does

- `DEMO_MODE=true` (set in the `Dockerfile`): `apps/api/src/demo/demo-config.ts` checks the three
  passwords and turns off jobs, email, Google Drive and the LAN rule; cookies become `Secure`.
- On start (`main.ts` → `demo-boot.ts`): migrations are applied (tracked in `demo.migrations`), the
  sample data is loaded once when there are no users (other sample users are deactivated), the three
  passwords are set on every start, and the sample logo files are written back.
- `POST /api/demo/reset` (Owner only, demo only): drops and recreates the `public` schema, then the
  same start steps. `/api/backup` and `/api/drive` accept only GET in the demo.
- PDFs: `PDF_LOW_MEMORY=true` starts Chromium with low-memory flags and renders one PDF at a time.
- Try it on a Mac: `docker build -t hcf-demo .` then run it with `-m 512m -p 10000:10000 -e PORT=10000
  -e TRUST_PROXY_HOPS=0 -e DATABASE_URL=… -e DEMO_OWNER_PASSWORD=…` (and the other two passwords).
- Tests: `apps/api/src/demo/demo-config.test.ts` and `apps/api/test/demo-mode.test.ts` (demo on and off).
