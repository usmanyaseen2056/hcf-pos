import type { Server } from 'node:http';
import { Module, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { configureApp, inCidr, ipv4Number, signInLimitOn } from './app.factory.js';
import { loadConfig } from './config.js';

describe('production shop-LAN guard', () => {
  it('recognizes IPv4 and IPv4-mapped IPv6 addresses', () => {
    expect(ipv4Number('192.168.1.25')).toBeGreaterThan(0);
    expect(ipv4Number('::ffff:192.168.1.25')).toBeGreaterThan(0);
  });

  it('matches addresses only inside the configured CIDR', () => {
    expect(inCidr('192.168.1.25', '192.168.1.0/24')).toBe(true);
    expect(inCidr('::ffff:192.168.1.25', '192.168.1.0/24')).toBe(true);
    expect(inCidr('192.168.2.25', '192.168.1.0/24')).toBe(false);
    expect(inCidr('203.0.113.40', '192.168.1.0/24')).toBe(false);
  });

  it('requires an exact shop subnet in production configuration', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://test' })).toThrow(
      /exact shop-LAN CIDRs/,
    );
    expect(
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://test',
        SHOP_LAN_CIDRS: '192.168.1.0/24',
      }).SHOP_LAN_CIDRS,
    ).toBe('192.168.1.0/24');
  });
});

describe('sign-in limit (owner request C1, 2026-12-08)', () => {
  const production = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://test',
    SHOP_LAN_CIDRS: '192.168.1.0/24',
  };

  /** A bare app with only the shared settings: no routes, so a sign-in that passes the limit is 404. */
  async function bareApp(signInLimit: boolean): Promise<INestApplication> {
    @Module({})
    class Empty {}
    const moduleRef = await Test.createTestingModule({ imports: [Empty] }).compile();
    const app = configureApp(moduleRef.createNestApplication({ logger: false }), undefined, {
      signInLimit,
    });
    await app.init();
    return app;
  }
  const tries = async (app: INestApplication, n: number) => {
    const codes: number[] = [];
    for (let i = 0; i < n; i++)
      codes.push((await request(app.getHttpServer() as Server).post('/api/auth/sign-in')).status);
    return codes;
  };

  it('production always limits, even when the settings ask for no limit', () => {
    expect(signInLimitOn(loadConfig(production))).toBe(true);
    expect(signInLimitOn({ NODE_ENV: 'production', SIGN_IN_LIMIT: 'off' })).toBe(true);
    expect(() => loadConfig({ ...production, SIGN_IN_LIMIT: 'off' })).toThrow(
      /always on in production/,
    );
  });

  it('is on by default elsewhere; only SIGN_IN_LIMIT=off (browser tests) relaxes it', () => {
    expect(signInLimitOn(loadConfig({ DATABASE_URL: 'postgresql://test' }))).toBe(true);
    expect(
      signInLimitOn(loadConfig({ DATABASE_URL: 'postgresql://test', SIGN_IN_LIMIT: 'off' })),
    ).toBe(false);
  });

  it('with the production setting the 11th try in a minute is refused (429)', async () => {
    const app = await bareApp(signInLimitOn(loadConfig(production)));
    try {
      const codes = await tries(app, 11);
      expect(codes.slice(0, 10).every((c) => c !== 429)).toBe(true);
      expect(codes[10]).toBe(429);
      const last = await request(app.getHttpServer() as Server).post('/api/auth/sign-in');
      expect(last.body).toEqual({
        code: 'RATE_LIMITED',
        message: 'Too many sign-in attempts. Wait a minute and try again.',
      });
      expect(last.headers['retry-after']).toBe('60');
    } finally {
      await app.close();
    }
  });

  it('relaxed (browser tests only): many tries are never refused', async () => {
    const app = await bareApp(false);
    try {
      expect((await tries(app, 15)).includes(429)).toBe(false);
    } finally {
      await app.close();
    }
  });
});
