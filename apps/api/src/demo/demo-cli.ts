/**
 * Switch the online demo's shop from the command line (client 2027-01-01), run by
 * "pnpm demo:share --empty-shop" / "--sample-data" after it has backed the database up:
 *
 *   node apps/api/dist/demo/demo-cli.js empty-shop    keep settings and users, remove the rest
 *   node apps/api/dist/demo/demo-cli.js sample-data   everything back to the sample shop
 *
 * DEMO_MODE=true only. Never used by the shop's install.
 */
import { loadConfig } from '../config.js';
import { createPrismaClient } from '../prisma/create-prisma-client.js';
import { emptyShop, migrateDemo, resetDemo } from './demo-database.js';

async function main(command: string | undefined): Promise<void> {
  const config = loadConfig();
  if (config.DEMO_MODE !== 'true') throw new Error('Only for the online demo (DEMO_MODE=true).');
  if (command === 'empty-shop') {
    await migrateDemo(config.DATABASE_URL);
    await emptyShop(config.DATABASE_URL);
    return;
  }
  if (command === 'sample-data') {
    const prisma = createPrismaClient(config.DATABASE_URL);
    try {
      await resetDemo(prisma, config, 'sample');
    } finally {
      await prisma.$disconnect();
    }
    return;
  }
  throw new Error('Use: demo-cli.js empty-shop | sample-data');
}

main(process.argv[2]).then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
