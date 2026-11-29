# Phase 11 — Hardening, deployment and go-live

Follow `CLAUDE.md`. Do only this phase; ask if anything is unclear.

Read `docs/srs.md` sections 13, 15, 22, 24.

## Build
- Target: the client's **existing Windows 11 PCs (Home or Pro)**, 1, 2 or 3 as they choose. **No dedicated server, no UPS, no external drive.** One PC is the **main PC** (the front-counter PC staff switch on first, not necessarily the Owner's); with one PC, everything runs on it.
- Windows installer for the **main PC** (PowerShell script; one Windows administrator prompt at install is approved): installs PostgreSQL 16 as a background Windows service and the app (API + built web) as a background Windows service; both start at boot and restart on failure. Opens the LAN port in Windows Firewall (shop network only), log rotation, health check. **Plain HTTP on the shop LAN** (client decision 27 Nov 2026: no certificate on the PCs, no domain), so `COOKIE_SECURE` is off (`https-only` mode: cookies are Secure only on HTTPS requests). Runs the **base** seed only (roles, permissions, tax, locations, counters) and asks for the client's starting invoice number; never the demo seed. Installs **Chromium for the printed documents** (`playwright-core install chromium`, added in Phase 05: invoices, receipts, quotations, estimates and delivery notes are PDFs rendered on the main PC) and, if the shop wants email, writes the `SMTP_*` settings into the main PC's `.env` (Phase 06; the password never goes in the database or git). An upgrade script that backs up first, then updates the app.
- **Do not change the client's Windows user accounts or settings**: no new Windows users, no password changes, no power-setting changes. While the app runs during business hours it keeps the main PC awake through the Windows API only (e.g. `SetThreadExecutionState`), never by changing power plans.
- **Security on the main PC**: the database password and the PostgreSQL data folder are not readable by a normal Windows user (service accounts + folder permissions).
- **Other PCs** (including the Owner's): nothing installed except a desktop shortcut; they use Chrome/Edge and can sell and see whatever their permissions allow.
- **Network advice in the guide**: staff PCs (and staff phones/tablets) on the shop's own network only; customers use a **separate guest Wi-Fi** that cannot reach the main PC. Explain how to check this on a typical router.
- No paid cloud, no domain, no remote live dashboard: the Owner reads reports from the files in his Google Drive (Phase 10).
- Step-by-step install guide for the owner (with screenshot placeholders): choose the main PC, run Windows Update, give it a fixed IP on the router, run the installer, add the other PCs (shortcut on desktop), check staff vs guest Wi-Fi, set up printers, first-run wizard (business details, starting invoice number, users, GST number).
- Performance test with 10,000 SKUs and 50,000 customers meets section 15.
- Playwright end-to-end suite covering every acceptance criterion in section 24.
- Security review: permissions on every endpoint, rate limits on sign-in, dependency audit, no secrets in the repo.
- Products import from the owner's Excel file only. Fresh start: customers, balances and past invoices are not migrated.

## Owner's test checklist
1. Fresh install on the main PC (Windows 11) following the guide; restart the PC and the app comes back by itself.
2. All the shop's PCs sell at the same time; invoice numbers stay in order.
3. Printer prints Letter invoices from every PC.
4. A normal Windows user on the main PC cannot open the database password file or the data folder.
5. All acceptance tests pass in the final report.

## Before you finish
- `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass. Paste the test summary.
- Seed data updated so this phase can be tried by clicking.
- `README.md` and `docs/CHANGELOG.md` updated. Commit and push to GitHub.
- End with **"How to test this phase"**: exact commands, the login to use, and the numbered checklist below with what the owner should see. Use plain English; the owner is not a developer.
