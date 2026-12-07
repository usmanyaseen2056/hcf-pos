/**
 * Everything "pnpm db:seed" loads: base + demo + the sample sales (#182, #183) + the sample
 * purchasing (PO-29, PO-30) + sample expenses and tasks (today). Shared by prisma/seed.ts and
 * the browser tests' "reset to sample data",
 * so the checklist the owner clicks and the browser test see exactly the same data.
 * Refuses to run with NODE_ENV=production (the demo parts check it).
 */
import type { PrismaClient } from '../generated/prisma/client.js';
import { seedBase } from './base.js';
import { seedDemo, type DemoSeedOptions } from './demo.js';
import { DEMO_COUNTER_STARTS } from './demo-data.js';
import { DEMO_PURCHASING_COUNTER_OFFSET, seedDemoPurchasing } from './demo-purchasing.js';
import { DEMO_SALES_COUNTER_OFFSET, seedDemoSales } from './demo-sales.js';
import { seedDemoOffice } from './demo-office.js';

export async function seedSample(
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
  options: DemoSeedOptions = {},
): Promise<void> {
  // The sample sales and purchase orders take the numbers just before 184 / R-312 / DN-71 / PO-31.
  const starts: Record<string, number> = { ...DEMO_COUNTER_STARTS };
  for (const [key, offset] of Object.entries({
    ...DEMO_SALES_COUNTER_OFFSET,
    ...DEMO_PURCHASING_COUNTER_OFFSET,
  }))
    starts[key] = (starts[key] ?? 1) - offset;
  await seedBase(prisma, { counterStarts: starts });
  await seedDemo(prisma, env, options);
  await seedDemoSales(prisma, env);
  await seedDemoPurchasing(prisma, env);
  await seedDemoOffice(prisma, env);
}
