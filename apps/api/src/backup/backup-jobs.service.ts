/**
 * Phase 10 background work, with pg-boss in the shop's own PostgreSQL (like the email jobs):
 *  - every minute: work the Google Drive upload queue;
 *  - every hour: make the report files and queue them;
 *  - at closing time (Settings → Backup): reports + the daily backup;
 *  - every 15 minutes and 2 minutes after start: "catch-up" if the main PC was off at closing;
 *  - every 30 seconds: is the database answering? When it comes back after stopping, the
 *    Owner dashboard shows when it stopped (activity log DATABASE_STOPPED).
 * Nothing here changes Windows settings or adds Windows scheduled tasks: it runs inside the app's
 * own service. Off in tests (JOBS_ENABLED); the tests call the same methods directly.
 */
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PgBoss } from 'pg-boss';
import { ActivityService } from '../activity/activity.service.js';
import { Clock } from '../common/clock.js';
import { retryStart } from '../common/retry-start.js';
import { AppConfigService } from '../config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { parseTime } from './backup-plan.js';
import { BackupService } from './backup.service.js';
import { DriveService } from './drive.service.js';
import { ReportUploadsService } from './report-uploads.service.js';

const QUEUES = ['drive-upload', 'report-upload', 'closing', 'backup-catch-up'] as const;

@Injectable()
export class BackupJobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private boss: PgBoss | null = null;
  private readonly log = new Logger('BackupJobs');
  private starting: { stop: () => void } | null = null;
  private timers: NodeJS.Timeout[] = [];
  private downSince: Date | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly backup: BackupService,
    private readonly drive: DriveService,
    private readonly uploads: ReportUploadsService,
    private readonly activity: ActivityService,
    private readonly clock: Clock,
  ) {}

  async onApplicationBootstrap() {
    if (!this.config.values.JOBS_ENABLED) return;
    this.timers.push(setInterval(() => void this.watchDatabase(), 30_000));
    this.timers.push(setTimeout(() => void this.atStart(), 2 * 60_000));
    const r = retryStart(
      () => this.start(),
      // The shop keeps working; the dashboard shows a missed backup.
      (error) => this.log.warn(`Backup jobs did not start (trying again): ${String(error)}`),
    );
    this.starting = r;
    await r.first;
  }

  private async start() {
    let started: PgBoss | null = null;
    try {
      const boss = new PgBoss({
        connectionString: this.config.values.DATABASE_URL,
        schema: 'pgboss',
        max: 2,
      });
      boss.on('error', (error: unknown) => this.log.warn(`pg-boss: ${String(error)}`));
      started = boss;
      await boss.start();
      for (const name of QUEUES) await boss.createQueue(name);
      this.boss = boss;
      await this.schedule();
      await boss.work('drive-upload', () => this.drive.processQueue());
      await boss.work('report-upload', () => this.reports('hourly'));
      await boss.work('closing', () => this.closing());
      await boss.work('backup-catch-up', () => this.backup.catchUp().then(() => undefined));
      this.backup.onSettingsChanged = () => void this.schedule();
    } catch (error) {
      this.boss = null;
      await started?.stop({ graceful: false }).catch(() => undefined);
      throw error;
    }
  }

  /** (Again) after the closing time or time zone changed. */
  async schedule() {
    const boss = this.boss;
    if (!boss) return;
    const tz = await this.backup.timeZone();
    const { hour, minute } = parseTime((await this.backup.settingsRow()).closingTime);
    await boss.schedule('drive-upload', '* * * * *');
    await boss.schedule('report-upload', '0 * * * *', undefined, { tz });
    await boss.schedule('closing', `${minute} ${hour} * * *`, undefined, { tz });
    await boss.schedule('backup-catch-up', '*/15 * * * *');
  }

  private async atStart() {
    await this.backup.catchUp().catch(() => undefined);
    await this.reports('hourly');
  }

  async closing() {
    await this.reports('closing');
    await this.backup.run('DAILY').catch(() => undefined);
    await this.drive.processQueue().catch(() => undefined);
  }

  private async reports(reason: 'hourly' | 'closing') {
    try {
      await this.uploads.queueAll(reason);
      await this.drive.processQueue();
    } catch (error) {
      this.log.warn(`Report upload: ${String(error)}`);
    }
  }

  /** Every 30 s: when the database answers again after not answering, write down when. */
  async watchDatabase() {
    let up = true;
    try {
      await Promise.race([
        this.prisma.$queryRaw`SELECT 1`,
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5_000)),
      ]);
    } catch {
      up = false;
    }
    if (!up) {
      this.downSince ??= this.clock.now();
      return;
    }
    if (this.downSince) {
      const from = this.downSince;
      this.downSince = null;
      await this.activity
        .log({
          action: 'DATABASE_STOPPED',
          details: { from: from.toISOString(), to: this.clock.now().toISOString() },
        })
        .catch(() => undefined);
    }
  }

  async onModuleDestroy() {
    this.starting?.stop();
    for (const t of this.timers) clearTimeout(t);
    this.backup.onSettingsChanged = null;
    await this.boss?.stop({ graceful: false }).catch(() => undefined);
  }
}
