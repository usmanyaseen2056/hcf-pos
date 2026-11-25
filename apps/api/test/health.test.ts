import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from '../src/app.factory.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { APP_VERSION } from '../src/version.js';

async function startApp(prismaOverride?: unknown): Promise<INestApplication> {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (prismaOverride) builder = builder.overrideProvider(PrismaService).useValue(prismaOverride);
  const moduleRef = await builder.compile();
  const app = configureApp(moduleRef.createNestApplication({ logger: false }));
  await app.init();
  return app;
}

describe('GET /api/health with the real database', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('reports the database as connected', async () => {
    const res = await request(app.getHttpServer() as Server)
      .get('/api/health')
      .expect(200);
    expect(res.body).toMatchObject({ status: 'ok', database: 'connected', version: APP_VERSION });
  });

  it('answers unknown routes with { code, message }', async () => {
    const res = await request(app.getHttpServer() as Server)
      .get('/api/does-not-exist')
      .expect(404);
    expect(res.body).toEqual({ code: 'NOT_FOUND', message: expect.any(String) as string });
  });
});

describe('GET /api/health when the database is down', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await startApp({
      $queryRaw: () => Promise.reject(new Error('connection refused')),
      $disconnect: () => Promise.resolve(),
      onModuleDestroy: () => Promise.resolve(),
    });
  });
  afterAll(async () => {
    await app.close();
  });

  it('returns 503 and database: disconnected', async () => {
    const res = await request(app.getHttpServer() as Server)
      .get('/api/health')
      .expect(503);
    expect(res.body).toMatchObject({ status: 'degraded', database: 'disconnected' });
  });
});
