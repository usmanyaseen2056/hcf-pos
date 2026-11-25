import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '../generated/prisma/client.js';
import { AppConfigService } from '../config.service.js';
import { createPgAdapter } from './create-prisma-client.js';

/**
 * The one database client used by the API. It connects through the
 * PostgreSQL driver adapter (@prisma/adapter-pg), as Prisma 7 requires.
 * The connection pool opens on the first query, so the API can start
 * (and report "database disconnected") even when PostgreSQL is down.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(config: AppConfigService) {
    super({ adapter: createPgAdapter(config.values.DATABASE_URL) });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
