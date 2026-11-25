# Changelog

## Phase 00-B — Windows readiness (2026-11-24)

- `.gitattributes`: LF for source files, CRLF for `.ps1` / `.bat` / `.cmd`, binaries marked.
- All `package.json` scripts checked for Windows: none use bash-only syntax; no changes needed.
- New `pnpm test:unit` (tests that need no database). `pnpm test` still runs everything.
- GitHub Actions: lint, typecheck, unit tests and build on **ubuntu-latest and windows-latest**;
  database/API tests on Ubuntu with a PostgreSQL 16 service.
- README: "Windows notes" (Windows services in production, Docker for development only, rule 16).

## Phase 00 — Project foundation (2026-11-24)

- pnpm monorepo: `apps/api` (NestJS 12), `apps/web` (React 19 + Vite 8), `packages/core` (pure
  TypeScript + `decimal.js`). Node 22 and pnpm 12.23.0 pinned (`engines`, `packageManager`,
  `.nvmrc`, `engine-strict`).
- PostgreSQL 16 in Docker (`docker-compose.yml`, named volume). Mac port 5433 because a native
  PostgreSQL already uses 5432 on the development Mac.
- Prisma 7.10.1 with `prisma.config.ts` and the `@prisma/adapter-pg` driver adapter.
  `docs/schema.prisma` copied unchanged; first migration `init` creates all 66 tables.
- API: `GET /api/health` (database status + version; 503 when the database is down), Zod validation
  pipe, structured logging (pino), every error as `{ code, message }`.
- Web: black & gold app shell matching the mock-ups — sidebar with all 13 menu items, top bar with
  Calgary date and server-status pill, placeholder page per menu item, System health box. Fonts
  bundled (works without internet).
- Tooling: ESLint (type-checked) + Prettier, strict TypeScript 6.0, Vitest in every package,
  Playwright smoke tests, GitHub Actions (Prisma validate/generate, lint, typecheck, migrations,
  tests).
- Seed script set up; no sample records yet (products and customers arrive in Phase 02, users in
  Phase 03).

## Handoff

- Project handoff package (spec Draft 1.2, schema, calculations, design, prompts).
- Production target changed to a Windows mini PC (native services, no Docker in production); rule 16 cross-platform; Phase 00-B added.
- docs/PLAN.md added (day-by-day plan and testing).
