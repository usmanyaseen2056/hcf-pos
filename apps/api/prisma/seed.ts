/**
 * "pnpm db:seed"            → base + demo (local testing; demo document numbers 184, E-17 …)
 * "pnpm db:seed:base"       → base only (safe in production; counters start at 1)
 *   add "-- --invoice-start=1001" to start invoice numbers at the client's next number.
 */
import { loadConfig } from '../src/config.js';
import { createPrismaClient } from '../src/prisma/create-prisma-client.js';
import { seedBase } from '../src/seed/base.js';
import { seedDemo } from '../src/seed/demo.js';
import { DEMO_COUNTER_STARTS } from '../src/seed/demo-data.js';

const args = process.argv.slice(2);
const baseOnly = args.includes('--base-only');
const invoiceStartArg = args.find((a) => a.startsWith('--invoice-start='));
const invoiceStart = invoiceStartArg ? Number(invoiceStartArg.split('=')[1]) : undefined;

const prisma = createPrismaClient(loadConfig().DATABASE_URL);
try {
  if (baseOnly) {
    await seedBase(
      prisma,
      invoiceStart === undefined ? {} : { counterStarts: { INVOICE: invoiceStart } },
    );
    console.log('Seed: base data ready (roles, permissions, tax, locations, counters).');
  } else {
    await seedBase(prisma, { counterStarts: { ...DEMO_COUNTER_STARTS } });
    await seedDemo(prisma);
    console.log('Seed: base + demo data ready. Test logins are listed in README.md.');
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
