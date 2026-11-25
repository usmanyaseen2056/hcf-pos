import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

describe('loadConfig', () => {
  it('reads valid settings and applies defaults', () => {
    const config = loadConfig({ DATABASE_URL: 'postgresql://u:p@localhost:5433/db' });
    expect(config.DATABASE_URL).toBe('postgresql://u:p@localhost:5433/db');
    expect(config.API_PORT).toBe(3000);
    expect(config.LOG_LEVEL).toBe('info');
  });

  it('explains a missing DATABASE_URL in plain words', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });
});
