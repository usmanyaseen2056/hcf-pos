import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from '../src/app.factory.js';
import { AppModule } from '../src/app.module.js';
import { isDatabaseUnavailable } from '../src/common/all-exceptions.filter.js';
import { AppConfigService } from '../src/config.service.js';
import { loadConfig } from '../src/config.js';
import { APP_HEADER } from './support/app.js';

/**
 * Owner bug report (Phase 03, step 7): with the database stopped, a signed-in person was sent to
 * the sign-in screen, because every request failed with a generic 500. The API must say clearly
 * "the database is not connected" (503), so the screens keep the person signed in and wait.
 */
describe('the API while the database is down', () => {
  let app: INestApplication;
  let server: Server;
  beforeAll(async () => {
    // A port nothing listens on: exactly what "pnpm db:down" leaves behind.
    const values = {
      ...loadConfig(),
      DATABASE_URL: 'postgresql://hcf:none@127.0.0.1:1/hcf_pos?schema=public',
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppConfigService)
      .useValue({ values })
      .compile();
    app = configureApp(moduleRef.createNestApplication({ logger: false }));
    await app.init();
    server = app.getHttpServer() as Server;
  });
  afterAll(async () => {
    await app.close();
  });

  const unavailable = { code: 'DATABASE_UNAVAILABLE', message: expect.any(String) as string };

  it('answers "who am I" with 503 DATABASE_UNAVAILABLE, not 500 or "please sign in"', async () => {
    const res = await request(server).get('/api/me').set('Cookie', 'hcf_session=abc').expect(503);
    expect(res.body).toEqual(unavailable);
  });

  it('answers the sign-in tiles and sign-in itself with 503 too', async () => {
    expect((await request(server).get('/api/auth/users').expect(503)).body).toEqual(unavailable);
    const res = await request(server)
      .post('/api/auth/sign-in')
      .set(APP_HEADER)
      .send({ username: 'owner', password: 'owner123' })
      .expect(503);
    expect(res.body).toEqual(unavailable);
  });

  it('health still answers (503 with database: disconnected)', async () => {
    const res = await request(server).get('/api/health').expect(503);
    expect(res.body).toMatchObject({ database: 'disconnected' });
  });
});

describe('isDatabaseUnavailable', () => {
  it('recognises the errors a stopped or restarting PostgreSQL gives', () => {
    expect(isDatabaseUnavailable(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))).toBe(
      true,
    );
    expect(isDatabaseUnavailable(Object.assign(new Error('x'), { code: '57P01' }))).toBe(true);
    expect(isDatabaseUnavailable(Object.assign(new Error('x'), { code: '57P03' }))).toBe(true);
    expect(isDatabaseUnavailable(new Error('Connection terminated unexpectedly'))).toBe(true);
    expect(
      isDatabaseUnavailable(
        new AggregateError([Object.assign(new Error(), { code: 'ECONNREFUSED' })]),
      ),
    ).toBe(true);
  });
  it('does not mistake ordinary errors for a database outage', () => {
    expect(isDatabaseUnavailable(new Error('boom'))).toBe(false);
    expect(isDatabaseUnavailable(Object.assign(new Error('x'), { code: 'P2002' }))).toBe(false);
    expect(isDatabaseUnavailable('text')).toBe(false);
  });
});

describe('API answers are never kept in the browser cache', () => {
  it('sends Cache-Control: no-store (so a list is never shown from an old copy)', async () => {
    const values = loadConfig();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppConfigService)
      .useValue({ values })
      .compile();
    const live = configureApp(moduleRef.createNestApplication({ logger: false }));
    await live.init();
    try {
      const s = live.getHttpServer() as Server;
      for (const path of ['/api/health', '/api/auth/users', '/api/me']) {
        const res = await request(s).get(path);
        expect(res.headers['cache-control'], path).toBe('no-store');
      }
    } finally {
      await live.close();
    }
  });
});
