import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * Prisma 7 talks to PostgreSQL through a driver adapter (node-postgres).
 * Every database connection in this project is made with this adapter.
 */
export function createPgAdapter(connectionString: string): PrismaPg {
  return new PrismaPg({
    connectionString,
    // Fail fast (instead of hanging) when the database is not running.
    connectionTimeoutMillis: 3_000,
  });
}

/** A standalone client for scripts (seed, tests). The API itself uses PrismaService. */
export function createPrismaClient(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: createPgAdapter(connectionString) });
}
