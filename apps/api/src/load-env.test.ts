/**
 * .env is read before any library loads (Windows install test, 2026-12-17: invoice PDFs failed on
 * the shop PC because Playwright had already decided where Chromium is before .env was read).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const imports = (text: string) =>
  [...text.matchAll(/^import\s(?:[^'"]*from\s)?['"]([^'"]+)['"]/gm)].map((m) => m[1]!);

describe('reading .env first', () => {
  it('main.ts imports load-env before anything else', () => {
    expect(imports(source('./main.ts'))[0]).toBe('./load-env.js');
  });

  it('load-env reads the .env file and loads no library itself', () => {
    const text = source('./load-env.ts');
    expect(imports(text)).toEqual(['./config.js']);
    expect(text).toMatch(/^loadEnvFile\(\);$/m);
  });

  it('config.ts, which load-env loads, does not load Playwright', () => {
    expect(imports(source('./config.ts')).filter((m) => m.includes('playwright'))).toEqual([]);
  });
});
