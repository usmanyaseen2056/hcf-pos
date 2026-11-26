import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Unit tests only ("pnpm test:unit"): no database needed (used by the Windows check in CI).
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  oxc: false,
  test: {
    include: ['src/**/*.test.ts'],
    setupFiles: ['reflect-metadata'],
  },
});
