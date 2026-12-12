import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

describe('loadConfig', () => {
  it('reads valid settings and applies defaults', () => {
    const config = loadConfig({ DATABASE_URL: 'postgresql://u:p@localhost:5433/db' });
    expect(config.DATABASE_URL).toBe('postgresql://u:p@localhost:5433/db');
    expect(config.API_PORT).toBe(3000);
    expect(config.LOG_LEVEL).toBe('info');
  });

  it('cookies are not forced to Secure, also in production (plain HTTP on the shop LAN)', () => {
    const url = 'postgresql://u:p@localhost:5433/db';
    expect(loadConfig({ DATABASE_URL: url }).COOKIE_SECURE).toBe('https-only');
    expect(
      loadConfig({
        DATABASE_URL: url,
        NODE_ENV: 'production',
        SHOP_LAN_CIDRS: '192.168.1.0/24',
      }).COOKIE_SECURE,
    ).toBe('https-only');
    expect(loadConfig({ DATABASE_URL: url, COOKIE_SECURE: 'always' }).COOKIE_SECURE).toBe('always');
  });

  it('explains a missing DATABASE_URL in plain words', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });
});
