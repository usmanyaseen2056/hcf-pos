import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createPgAdapter, createPrismaClient } from '../src/prisma/create-prisma-client.js';

// Needs the database: "pnpm db:up" and "pnpm db:migrate" first (CI starts its own).
describe('Prisma client through the PostgreSQL driver adapter', () => {
  const prisma = createPrismaClient(loadConfig().DATABASE_URL);

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('uses @prisma/adapter-pg', () => {
    expect(createPgAdapter('postgresql://x@localhost/db')).toBeInstanceOf(PrismaPg);
  });

  it('connects and runs a query', async () => {
    const rows = await prisma.$queryRaw<{ ok: number }[]>`SELECT 1::int AS ok`;
    expect(rows).toEqual([{ ok: 1 }]);
  });

  it('sees the migrated schema (all 66 tables)', async () => {
    const rows = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) AS count FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'`;
    expect(Number(rows[0]?.count)).toBe(66);
    // A typed model query also works through the adapter.
    await expect(prisma.documentCounter.count()).resolves.toBeGreaterThanOrEqual(0);
  });
});
