/**
 * Sample data for local testing ("pnpm db:seed").
 *
 * Phase 00 only proves the database connection works through the
 * PostgreSQL driver adapter. Products, customers and users are added
 * in Phase 02 (sample data) and Phase 03 (users and sign-in).
 */
import { createPrismaClient } from '../src/prisma/create-prisma-client.js';
import { loadConfig } from '../src/config.js';

const prisma = createPrismaClient(loadConfig().DATABASE_URL);

try {
  await prisma.$queryRaw`SELECT 1`;
  console.log('Seed: database connected. Nothing to load yet in Phase 00.');
} finally {
  await prisma.$disconnect();
}
