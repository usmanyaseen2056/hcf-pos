import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// All API tests ("pnpm test"): unit tests + API and database tests against a fresh test database.
// NestJS needs decorator metadata, which SWC emits (the default transformer does not).
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  oxc: false,
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    globalSetup: ['./test/support/global-setup.ts'],
    setupFiles: ['reflect-metadata', './test/support/use-test-database.ts'],
    // Database tests share one PostgreSQL; run files one at a time.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
