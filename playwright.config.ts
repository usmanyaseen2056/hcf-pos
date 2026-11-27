import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests of the main flows. Run with "pnpm test:e2e" (Docker's PostgreSQL must be running).
 * They use their OWN shop — database hcf_pos_e2e (recreated every run), API on 3100, screens on
 * 5174 — started by apps/api/test/support/e2e-stack.ts. Your "pnpm dev" (hcf_pos, 3000 / 5173)
 * and the Docker containers are never touched, even by the "database down" test.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  // One test at a time: they share the development database, and one of them stops it.
  workers: 1,
  reporter: 'list',
  // The first page after "pnpm dev" starts can take a few seconds (Vite prepares the screens).
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://localhost:5174',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm --filter @hcf/api exec tsx test/support/e2e-stack.ts',
    // Through the screens' address to the API and the database: everything is ready.
    url: 'http://localhost:5174/api/health',
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
