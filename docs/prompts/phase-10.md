# Phase 10 — Backups, and report + backup uploads to the Owner's Google Drive

Follow `CLAUDE.md`. Do only this phase; ask if anything is unclear.

Read `docs/srs.md` sections 12, 14, 18; screen `Backup`.

**Client decision (27 Nov 2026): no cost to the client.** No domain, no paid cloud, no live remote
dashboard, no separate cloud service. The Owner's remote access is **Google Drive only**.

## Before building — tell the owner first
- Check Google's OAuth limits for this exact setup: one shop, the Owner's own (free) Google account,
  Drive **"file"** scope only (`drive.file`: the app sees only files it created). In particular:
  refresh tokens of apps left in **"testing"** publishing status expire after 7 days; what
  "in production" needs for this scope (verification or not, the "unverified app" screen, user cap);
  token expiry after long disuse or a password change.
- Choose a setup that keeps working **without the Owner reconnecting every week**, and explain it
  in plain English (what the Owner clicks once, what can still make him reconnect, how the app tells
  him). **Wait for the owner's OK before writing Google-specific code.**

## Build
- **Settings → Google Drive** (Owner only): "Connect Google Drive" once (OAuth, `drive.file` scope),
  shows the connected account, last upload, queue length and "Disconnect". The refresh token is
  stored encrypted on the main PC, never in git, never shown.
- **Report uploads**: the main PC makes the daily, weekly and monthly reports (PDF + Excel) and
  uploads them to a "Home Comfort POS" folder in the Owner's Drive **every hour while online** and
  **once at closing**. Each file shows the time it was made. Re-uploading replaces the same file
  (no duplicates).
- **Re-stock list upload**: once a day the main PC also uploads the Re-stock list (Inventory →
  Re-stock, PDF + Excel, grouped by supplier, with the suggested quantities) to the same Drive folder.
- **Backups (on the main PC)**: nightly `pg_dump` run by the app's own background job (pg-boss) to a
  backup folder on the main PC (a USB drive is optional), then encrypted (age or GPG) and uploaded to
  the Owner's Drive. 30 daily + monthly for 7 years (locally; in Drive as space allows). Status on
  the Owner dashboard; alert when a nightly backup is missed or PostgreSQL stops. Do not change the
  client's Windows settings (no new scheduled tasks under their account, no power-setting changes).
- **Backups must include `DATA_DIR`** (product photos, logos and any other uploaded files), not only
  the database. A restore puts both back; the restore test checks a product photo and the logo too.
- **Offline**: every upload goes through a queue (outbox). Offline it waits; failed uploads retry
  with backoff; nothing ever blocks a sale.
- Restore script (PowerShell, Windows) and written restore procedure (from the main-PC folder or
  from a file downloaded from Drive); an automated test restores a backup (database + data folder)
  into a fresh database and folder.
- Keep the Drive code behind a small interface so tests run without Google.

## Owner's test checklist
1. Connect Google Drive in Settings → the account shows as connected.
2. Unplug internet, make sales → shop works; uploads queue. Plug in → reports and backup appear in
   the Drive folder, no duplicates.
3. Run "Back up now" → file in the backup folder on the main PC and in Drive.
4. Follow the restore guide on a spare machine/VM → data, product photos and logo are back.

## Before you finish
- `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass. Paste the test summary.
- Seed data updated so this phase can be tried by clicking.
- `README.md` and `docs/CHANGELOG.md` updated. Commit and push to GitHub.
- End with **"How to test this phase"**: exact commands, the login to use, and the numbered checklist below with what the owner should see. Use plain English; the owner is not a developer.
