import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests of the main flows. Run with "pnpm test:e2e".
 * Starts "pnpm dev" automatically (or reuses one that is already running).
 * The database must be running first: "pnpm db:up".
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
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
