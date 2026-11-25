# Changelog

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
