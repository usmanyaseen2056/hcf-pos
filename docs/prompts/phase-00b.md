# Phase 00-B — Windows readiness (small, do before Phase 01)

Follow `CLAUDE.md` (read the new rule 16 and the Production line). Do only this task.

The development machine is a Mac, but the shop server and the three PCs run **Windows (10 or 11)**.

## Build
1. Add `.gitattributes` (LF for source files, CRLF for `.ps1`, `.bat`, `.cmd`).
2. Check every `package.json` script works on Windows (no `rm -rf`, `&&` chains that need bash, `export`, single-quoted env vars). Use Node scripts or cross-platform packages where needed.
3. GitHub Actions: run lint, typecheck and unit tests on a matrix of `ubuntu-latest` and `windows-latest` (database/integration tests may stay on Ubuntu with the PostgreSQL service).
4. README: a short "Windows notes" section (production runs as Windows services, Docker only for development).
5. Commit and push.

## Owner's test checklist
1. On github.com → Actions, the latest run shows green ticks for **both** Ubuntu and Windows.
2. `pnpm test` still passes on the Mac.
