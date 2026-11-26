# Phase 10 — Cloud copy for remote reports, and backups

Follow `CLAUDE.md`. Do only this phase; ask if anything is unclear.

Read `docs/srs.md` sections 14, 18; screen `Backup`.

## Build
- Outbox publisher job: pushes `OutboxEvent` rows in order to the cloud API over HTTPS, idempotent by (entity, id, version), retries with backoff, never blocks the shop.
- Small cloud service (same repo, `apps/cloud`): receives events into a read-only PostgreSQL copy and serves the Owner's remote report pages (sign-in + optional TOTP 2FA). "Data as of" time shown.
- Backups (on the main PC): nightly `pg_dump` run by the app's own background job (pg-boss) to a backup folder on the main PC (a USB drive is optional) + encrypted upload (age or GPG) to Canadian-region object storage; 30 daily + monthly for 7 years; status on Owner dashboard; alert on the Owner dashboard when a nightly backup is missed or PostgreSQL stops. Do not change the client's Windows settings (no new scheduled tasks under their account, no power-setting changes).
- Restore script (PowerShell, Windows) and written restore procedure; an automated test restores a backup into a fresh database.
- Ask the owner which cloud provider before writing provider-specific code; keep it behind an interface.

## Owner's test checklist
1. Unplug internet, make sales → shop works; plug in → remote reports catch up, no duplicates.
2. Run "Back up now" → file in the backup folder on the main PC and in the cloud.
3. Follow the restore guide on a spare machine/VM → data is back.

## Before you finish
- `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass. Paste the test summary.
- Seed data updated so this phase can be tried by clicking.
- `README.md` and `docs/CHANGELOG.md` updated. Commit and push to GitHub.
- End with **"How to test this phase"**: exact commands, the login to use, and the numbered checklist below with what the owner should see. Use plain English; the owner is not a developer.
