import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { NextFunction, Request, Response } from 'express';
import { FixedWindowRateLimiter } from './common/rate-limit.js';

export function ipv4Number(address: string): number | null {
  const mapped = address.replace(/^::ffff:/i, '');
  const parts = mapped.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255))
    return null;
  return (((parts[0]! * 256 + parts[1]!) * 256 + parts[2]!) * 256 + parts[3]!) >>> 0;
}

export function inCidr(address: string, cidr: string): boolean {
  const [network, prefixText, ...extra] = cidr.trim().split('/');
  if (!network || !prefixText || extra.length > 0) return false;
  const prefix = Number(prefixText);
  const ip = ipv4Number(address);
  const base = ipv4Number(network);
  if (ip === null || base === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32)
    return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ip & mask) >>> 0 === (base & mask) >>> 0;
}

/**
 * Is the sign-in limit on? Always in production, whatever the settings say; elsewhere unless
 * SIGN_IN_LIMIT=off (the browser tests sign in many times a minute).
 */
export function signInLimitOn(config: { NODE_ENV: string; SIGN_IN_LIMIT?: string }): boolean {
  return config.NODE_ENV === 'production' || config.SIGN_IN_LIMIT !== 'off';
}

/** Settings shared by the real server (main.ts) and the API tests. */
export function configureApp(
  app: INestApplication,
  shopLanCidrs?: string[],
  options: { signInLimit?: boolean; trustProxyHops?: number } = {},
): INestApplication {
  app.setGlobalPrefix('api');
  // Behind a host's proxy (the online demo): the visitor's own address, for the sign-in limit.
  if (options.trustProxyHops)
    (app.getHttpAdapter().getInstance() as express.Express).set(
      'trust proxy',
      options.trustProxyHops,
    );
  app.use(cookieParser());
  const limit = options.signInLimit ?? true;
  const signInLimiter = new FixedWindowRateLimiter(10, 60_000);
  const setupLimiter = new FixedWindowRateLimiter(5, 60 * 60_000);
  app.use('/api/auth/sign-in', (req: Request, res: Response, next: NextFunction) => {
    if (limit && !signInLimiter.allow(req.ip ?? req.socket.remoteAddress ?? 'unknown')) {
      res.setHeader('Retry-After', '60');
      res.status(429).json({
        code: 'RATE_LIMITED',
        message: 'Too many sign-in attempts. Wait a minute and try again.',
      });
      return;
    }
    next();
  });
  app.use('/api/setup/owner', (req: Request, res: Response, next: NextFunction) => {
    if (limit && !setupLimiter.allow(req.ip ?? req.socket.remoteAddress ?? 'unknown')) {
      res.setHeader('Retry-After', '3600');
      res
        .status(429)
        .json({ code: 'RATE_LIMITED', message: 'Too many setup attempts. Try again later.' });
      return;
    }
    next();
  });
  if (shopLanCidrs?.length) {
    app.use((req: Request, res: Response, next: NextFunction) => {
      const address = req.socket.remoteAddress ?? '';
      if (
        address !== '127.0.0.1' &&
        address !== '::1' &&
        !shopLanCidrs.some((cidr) => inCidr(address, cidr))
      ) {
        res
          .status(403)
          .json({ code: 'LAN_ONLY', message: 'This app is for the shop network only.' });
        return;
      }
      next();
    });
  }
  // API answers are live shop data: never let a browser show an old copy (or keep one on disk).
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  // Production: serve the built React app from the API. Development keeps Vite on 5173.
  const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));
  if (existsSync(webDist)) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
      res.sendFile(fileURLToPath(new URL('../../web/dist/index.html', import.meta.url)));
    });
  }
  // No CORS: only pages served from the same address may call the API (see AuthGuard).
  app.enableShutdownHooks();
  return app;
}
