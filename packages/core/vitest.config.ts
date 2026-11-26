import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // List every test by name (1.1 … 14.1) so the owner can see each vector.
    reporters: ['verbose'],
    // Property tests try thousands of random cases; give a slow or busy machine room.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/index.ts'],
      reporter: [['text', { skipFull: false }], 'html'],
      // Every line, branch and function of the money rules must be tested.
      thresholds: { lines: 100, statements: 100, functions: 100, branches: 100 },
    },
  },
});
