/**
 * Background jobs with pg-boss (CLAUDE.md stack): send queued emails every minute and expire
 * quotations every night. The jobs live in the shop's own PostgreSQL (schema "pgboss"), so they
 * survive a restart of the main PC. Turned off in tests (JOBS_ENABLED).
 */
import { DEFAULT_TIME_ZONE } from '@hcf/core';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PgBoss } from 'pg-boss';
import { retryStart } from '../common/retry-start.js';
import { AppConfigService } from '../config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EmailService } from './email.service.js';
import { SalesService } from './sales.service.js';

@Injectable()
export class JobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private boss: PgBoss | null = null;
  private starting: { stop: () => void } | null = null;
  private readonly log = new Logger('Jobs');

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly sales: SalesService,
  ) {}

  async onApplicationBootstrap() {
    if (!this.config.values.JOBS_ENABLED) return;
    // The shop keeps working without jobs; emails stay queued until the jobs start.
    const r = retryStart(
      () => this.start(),
      (error) => this.log.warn(`Background jobs did not start (trying again): ${String(error)}`),
    );
    this.starting = r;
    await r.first;
  }

  private async start() {
    let started: PgBoss | null = null;
    try {
      const settings = await this.prisma.businessSettings.findUnique({ where: { id: 1 } });
      const tz = settings?.timeZone || DEFAULT_TIME_ZONE;
      const boss = new PgBoss({
        connectionString: this.config.values.DATABASE_URL,
        schema: 'pgboss',
      });
      boss.on('error', (error: unknown) => this.log.warn(`pg-boss: ${String(error)}`));
      started = boss;
      await boss.start();
      for (const name of ['send-emails', 'expire-quotations']) await boss.createQueue(name);
      await boss.schedule('send-emails', '* * * * *');
      await boss.schedule('expire-quotations', '5 0 * * *', undefined, { tz });
      await boss.work('send-emails', async () => {
        await this.email.sendQueued();
      });
      await boss.work('expire-quotations', async () => {
        await this.sales.expireQuotations();
      });
      this.boss = boss;
    } catch (error) {
      await started?.stop({ graceful: false }).catch(() => undefined);
      throw error;
    }
  }

  async onModuleDestroy() {
    this.starting?.stop();
    await this.boss?.stop({ graceful: false }).catch(() => undefined);
  }
}
