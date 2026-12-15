import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { DynamicModule, INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { vi } from 'vitest';
import { configureApp } from '../../src/app.factory.js';
import { AppModule } from '../../src/app.module.js';
import { hashSecret } from '../../src/auth/passwords.js';
import { Clock } from '../../src/common/clock.js';
import { AppConfigService } from '../../src/config.service.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { seedBase } from '../../src/seed/base.js';
import { seedDemo } from '../../src/seed/demo.js';
import { DEMO_COUNTER_STARTS } from '../../src/seed/demo-data.js';

/** A clock the tests move by hand: jump 10 minutes or to 04:00 without waiting. */
/**
 * The shop's clock in tests. JavaScript's own Date follows it too (vi.setSystemTime), so the test
 * browser's cookie jar judges "has this session cookie expired?" by the same time as the server.
 * Without that, tests began to fail once the real date passed the fixed test date.
 */
export class TestClock extends Clock {
  private t: number;
  constructor(iso = '2026-11-26T18:00:00Z') {
    super();
    this.t = Date.parse(iso);
    vi.setSystemTime(this.t);
  }
  override now(): Date {
    return new Date(this.t);
  }
  advance(ms: number): void {
    this.t += ms;
    vi.setSystemTime(this.t);
  }
  set(iso: string): void {
    this.t = Date.parse(iso);
    vi.setSystemTime(this.t);
  }
}

export const MINUTE = 60 * 1000;

export interface TestApp {
  app: INestApplication;
  server: Server;
  clock: TestClock;
  prisma: PrismaClient;
  /** A browser on another shop PC: keeps its own cookie. */
  browser: () => ReturnType<typeof request.agent>;
  close: () => Promise<void>;
}

/** Start the API on the test database, with base + demo data and a test clock. */
export async function startTestApp(
  options: {
    clock?: TestClock;
    config?: Partial<AppConfig>;
    imports?: (Type | DynamicModule)[];
    /** false = base data only, no users (the first-run wizard). */
    demo?: boolean;
  } = {},
): Promise<TestApp> {
  const clock = options.clock ?? new TestClock();
  const values = { ...loadConfig(), ...options.config };
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule, ...(options.imports ?? [])],
  })
    .overrideProvider(Clock)
    .useValue(clock)
    .overrideProvider(AppConfigService)
    .useValue({ values })
    .compile();
  const app = configureApp(moduleRef.createNestApplication({ logger: false }));
  await app.init();
  const prisma = app.get(PrismaService);
  await seedBase(prisma, { counterStarts: { ...DEMO_COUNTER_STARTS } });
  if (options.demo !== false) await seedDemo(prisma, {});
  const server = app.getHttpServer() as Server;
  return {
    app,
    server,
    clock,
    prisma,
    browser: () => request.agent(server),
    close: () => app.close(),
  };
}

/** A throw-away user for one test (random user name), with a known password. */
export async function createUser(
  prisma: PrismaClient,
  options: {
    role?: 'Owner' | 'Manager' | 'Cashier';
    password?: string;
    pin?: string;
    mustChangePassword?: boolean;
  } = {},
) {
  const role = await prisma.role.findUniqueOrThrow({ where: { name: options.role ?? 'Cashier' } });
  const username = `t${randomUUID().slice(0, 8)}`;
  const password = options.password ?? 'correct-horse';
  const user = await prisma.user.create({
    data: {
      fullName: `Test ${username}`,
      username,
      roleId: role.id,
      passwordHash: await hashSecret(password),
      pinHash: options.pin ? await hashSecret(options.pin) : null,
      mustChangePassword: options.mustChangePassword ?? false,
      discountLimitPct: '10',
    },
  });
  return { ...user, password };
}

/** Every change carries this header (forged-request protection). */
export const APP_HEADER = { 'X-HCF-Request': '1' } as const;

export async function signIn(
  agent: ReturnType<typeof request.agent>,
  username: string,
  password: string,
  workstationId: string | null = null,
) {
  return agent
    .post('/api/auth/sign-in')
    .set(APP_HEADER)
    .send({ username, password, workstationId });
}
