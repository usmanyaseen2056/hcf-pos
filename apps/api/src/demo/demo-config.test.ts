import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import { blockDemoOffFeatures } from './demo.module.js';

const url = 'postgresql://u:p@localhost:5433/db';
const demo = {
  DATABASE_URL: url,
  NODE_ENV: 'production',
  DEMO_MODE: 'true',
  DEMO_OWNER_PASSWORD: 'Owner-pass-2026',
  DEMO_MANAGER_PASSWORD: 'Manager-pass-2026',
  DEMO_CASHIER_PASSWORD: 'Cashier-pass-2026',
};

describe('the online demo settings (DEMO_MODE)', () => {
  it('off by default: nothing changes for the shop install', () => {
    const c = loadConfig({ DATABASE_URL: url, PORT: '10000' });
    expect(c.DEMO_MODE).toBe('false');
    expect(c.API_PORT).toBe(3000);
    expect(c.COOKIE_SECURE).toBe('https-only');
    // The shop's server still needs its exact shop-LAN subnet.
    expect(() => loadConfig({ DATABASE_URL: url, NODE_ENV: 'production' })).toThrow(
      /SHOP_LAN_CIDRS/,
    );
  });

  it('on: the host port, Secure cookies over HTTPS, no jobs, email, Google Drive or shop-LAN guard', () => {
    const c = loadConfig({
      ...demo,
      PORT: '10000',
      SMTP_HOST: 'smtp.example.com',
      SMTP_PASS: 'x',
      GOOGLE_CLIENT_ID: 'id',
      GOOGLE_CLIENT_SECRET: 'secret',
      JOBS_ENABLED: 'true',
      SHOP_LAN_CIDRS: '192.168.1.0/24',
      COOKIE_SECURE: 'always',
    });
    expect(c.API_PORT).toBe(10000);
    expect(c.COOKIE_SECURE).toBe('https-only');
    expect(c.JOBS_ENABLED).toBe(false);
    expect(c.SMTP_HOST).toBeUndefined();
    expect(c.SMTP_PASS).toBeUndefined();
    expect(c.GOOGLE_CLIENT_ID).toBeUndefined();
    expect(c.GOOGLE_CLIENT_SECRET).toBeUndefined();
    expect(c.SHOP_LAN_CIDRS).toBe('');
    expect(c.TRUST_PROXY_HOPS).toBe(1);
    // The sign-in limit stays on.
    expect(() => loadConfig({ ...demo, SIGN_IN_LIMIT: 'off' })).toThrow(/SIGN_IN_LIMIT/);
  });

  it('needs the three demo passwords, 10 characters or more, never a test password', () => {
    expect(() => loadConfig({ ...demo, DEMO_OWNER_PASSWORD: undefined })).toThrow(
      /DEMO_OWNER_PASSWORD/,
    );
    expect(() => loadConfig({ ...demo, DEMO_MANAGER_PASSWORD: 'short' })).toThrow(
      /DEMO_MANAGER_PASSWORD/,
    );
    expect(() => loadConfig({ ...demo, DEMO_CASHIER_PASSWORD: 'ayesha123' })).toThrow(
      /DEMO_CASHIER_PASSWORD/,
    );
  });

  it('backups and Google Drive: their screens only (no backup, no connecting)', () => {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const next = vi.fn();
    blockDemoOffFeatures(
      { method: 'GET' } as Request,
      res as unknown as Response,
      next as NextFunction,
    );
    expect(next).toHaveBeenCalledOnce();
    blockDemoOffFeatures(
      { method: 'POST' } as Request,
      res as unknown as Response,
      next as NextFunction,
    );
    expect(next).toHaveBeenCalledOnce();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'DEMO_OFF' }));
  });
});
