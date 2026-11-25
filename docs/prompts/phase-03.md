# Phase 03 — Sign-in, users, permissions, settings, activity log

Follow `CLAUDE.md`. Do only this phase; ask if anything is unclear.

Read `docs/srs.md` section 2 and 22; screens `Main`, `LockScreen`, `ServerDown`, `Dashboard`, `OwnerDashboard`, `Users`, `Settings`, `BusinessSettings`, `Backup`, `AuditLog`.

## Build
- Auth: username + password (Argon2id), secure http-only session cookie, idle auto-lock after 10 min (Lock screen), lockout after 5 failed attempts, forced password change on first sign-in, sign-out. Sign-in screen with user tiles like the mock-up.
- Permissions: role templates + per-user overrides; a `@RequirePermission()` guard on every endpoint; `GET /api/me` returns the effective permissions; the web hides what the user cannot do **and** the API refuses it.
- Approval PIN: endpoint that verifies a Manager/Owner PIN and returns a short-lived approval token tied to one action.
- Users screen (Owner): add, edit, deactivate, reset password, set PIN, discount limit, remote-access flag.
- Settings screens: Business & invoice (name, address, GST number, logo upload, policy text, next document numbers shown read-only), Tax rates (effective-dated, add new rate), Discounts & profit (min profit %, below-floor action), Delivery people list (name, phone, in-house/company, usual pay, active).
- Activity log: written for every sign-in, failed sign-in, settings change, permission change; Activity log screen with search and user filter; read-only.
- "Server not reachable" screen shown by the web app when the API is down, with retry.
- Dashboard placeholders wired to real counts where data already exists.

## Owner's test checklist
1. Sign in as each seeded user; Owner sees Settings, Cashier does not.
2. Wrong password 5 times locks the account; Owner unlocks it.
3. Leave the app 10 minutes → lock screen; password unlocks.
4. Change the GST number in Settings → Activity log shows who changed it.
5. As Cashier, open `http://localhost:5173/settings` by typing it → access refused.
6. Stop the API → web shows "Cannot reach the shop server"; start it → Try again works.

## Before you finish
- `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass. Paste the test summary.
- Seed data updated so this phase can be tried by clicking.
- `README.md` and `docs/CHANGELOG.md` updated. Commit and push to GitHub.
- End with **"How to test this phase"**: exact commands, the login to use, and the numbered checklist below with what the owner should see. Use plain English; the owner is not a developer.
