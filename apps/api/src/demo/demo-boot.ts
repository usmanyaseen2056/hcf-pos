/**
 * Start-up of the online demo (DEMO_MODE=true, branch "demo"): prepare the database before the
 * API starts, then the demo's own HTTP rules. main.ts calls these only in the demo.
 */
import type { INestApplication } from '@nestjs/common';
import type { AppConfig } from '../config.js';
import { createPrismaClient } from '../prisma/create-prisma-client.js';
import { prepareDemo } from './demo-database.js';
import { blockDemoOffFeatures } from './demo.module.js';

export const isDemo = (config: Pick<AppConfig, 'DEMO_MODE'>) => config.DEMO_MODE === 'true';

/** Migrations, the sample data on the first start, the sample logos back on the disk. */
export async function prepareDemoDatabase(config: AppConfig): Promise<void> {
  const prisma = createPrismaClient(config.DATABASE_URL);
  try {
    await prepareDemo(prisma, config);
  } finally {
    await prisma.$disconnect();
  }
}

/** Backups and Google Drive: their screens only. */
export function useDemoHttpRules(app: INestApplication): void {
  app.use(['/api/backup', '/api/drive'], blockDemoOffFeatures);
}
