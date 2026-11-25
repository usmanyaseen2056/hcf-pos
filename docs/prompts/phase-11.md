# Phase 11 — Hardening, deployment and go-live

Follow `CLAUDE.md`. Do only this phase; ask if anything is unclear.

Read `docs/srs.md` sections 13, 15, 22, 24.

## Build
- Production Docker Compose for the Ubuntu mini PC (api+web, PostgreSQL, backups, HTTPS with a local certificate trusted by the Windows PCs), auto-start, log rotation, health checks, UPS-friendly shutdown note.
- Step-by-step install guide for the owner (with screenshots placeholders): install Ubuntu, run the installer script, add the Windows PCs, set up printers, first-run wizard (business details, users, GST number).
- Performance test with 10,000 SKUs and 50,000 customers meets section 15.
- Playwright end-to-end suite covering every acceptance criterion in section 24.
- Security review: permissions on every endpoint, rate limits on sign-in, dependency audit, no secrets in the repo.
- Data migration script from the owner's Excel files.

## Owner's test checklist
1. Fresh install on the mini PC following the guide.
2. Three PCs sell at the same time; invoice numbers stay in order.
3. Printer prints Letter invoices from all three PCs.
4. All acceptance tests pass in the final report.

## Before you finish
- `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass. Paste the test summary.
- Seed data updated so this phase can be tried by clicking.
- `README.md` and `docs/CHANGELOG.md` updated. Commit and push to GitHub.
- End with **"How to test this phase"**: exact commands, the login to use, and the numbered checklist below with what the owner should see. Use plain English; the owner is not a developer.
