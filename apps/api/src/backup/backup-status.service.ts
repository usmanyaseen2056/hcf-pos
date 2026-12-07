/**
 * Backup, Google Drive, disk and database alerts for the Owner dashboard (Phase 10, SRS 14, 22):
 * a missed or failed backup, no backup password, Drive not connected or uploads stuck, little
 * free disk space, and the database having stopped (written by the monitor in jobs.service.ts).
 */
import { Injectable } from '@nestjs/common';
import { formatBytes } from './format.js';
import { Clock } from '../common/clock.js';
import { localParts, shopDate } from '../common/shop-time.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { backupDue } from './backup-plan.js';
import { BackupService, freeBytes } from './backup.service.js';
import { DriveService } from './drive.service.js';

export interface Alert {
  level: 'ok' | 'warn' | 'danger';
  text: string;
  link?: string;
}

const GB = 1024 ** 3;
const HOUR = 3600_000;

/** "today 9:05 pm", "yesterday 9:00 pm", "Nov 28, 9:00 pm" (shop time). */
export function whenText(at: Date, now: Date, tz: string): string {
  const p = localParts(at, tz);
  const h = p.hour % 12 || 12;
  const time = `${h}:${String(p.minute).padStart(2, '0')} ${p.hour < 12 ? 'am' : 'pm'}`;
  const day = shopDate(at, tz);
  if (day === shopDate(now, tz)) return `today ${time}`;
  if (day === shopDate(new Date(now.getTime() - 24 * HOUR), tz)) return `yesterday ${time}`;
  const month = new Date(Date.UTC(p.year, p.month - 1, 1)).toLocaleString('en-CA', {
    month: 'short',
    timeZone: 'UTC',
  });
  return `${month} ${p.day}, ${time}`;
}

@Injectable()
export class BackupStatusService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly backup: BackupService,
    private readonly drive: DriveService,
    private readonly clock: Clock,
  ) {}

  async status(): Promise<{ alerts: Alert[] }> {
    const now = this.clock.now();
    const [tz, settings, row, lastOk, lastJob, drive, free, stops] = await Promise.all([
      this.backup.timeZone(),
      this.backup.settings(),
      this.backup.settingsRow(),
      this.backup.lastOk(),
      this.prisma.backupJob.findFirst({
        where: { kind: { in: ['DAILY', 'MANUAL'] } },
        orderBy: { startedAt: 'desc' },
      }),
      this.drive.status(),
      freeBytes(this.backup.dir),
      this.prisma.activityLog.findMany({
        where: { action: 'DATABASE_STOPPED', at: { gte: new Date(now.getTime() - 24 * HOUR) } },
        orderBy: { at: 'desc' },
        take: 3,
      }),
    ]);
    const link = '/settings/backup';
    const alerts: Alert[] = [];

    for (const s of stops) {
      const d = s.details as { from?: string; to?: string } | null;
      if (d?.from && d.to)
        alerts.push({
          level: 'warn',
          text: `The database stopped ${whenText(new Date(d.from), now, tz)} and came back ${whenText(new Date(d.to), now, tz)}`,
        });
    }

    if (
      lastJob?.status === 'FAILED' &&
      (!lastOk || lastJob.startedAt > (lastOk.finishedAt ?? lastOk.startedAt))
    )
      alerts.push({
        level: 'danger',
        text: `The last backup failed: ${lastJob.error ?? 'unknown problem'}`,
        link,
      });

    const { due, closing } = backupDue(lastOk?.finishedAt ?? null, now, row.closingTime, tz);
    if (!lastOk)
      alerts.push({
        level: 'warn',
        text: 'No backup has been made yet — press "Back up now"',
        link,
      });
    else if (due && now.getTime() - closing.getTime() > HOUR)
      alerts.push({
        level: 'danger',
        text: `Backup missed: the last good backup was ${whenText(lastOk.finishedAt!, now, tz)}`,
        link,
      });
    if (lastOk?.error) alerts.push({ level: 'warn', text: lastOk.error, link });

    if (!settings.passwordSet)
      alerts.push({
        level: 'warn',
        text: 'Set a backup password: backups are then locked and copied to Google Drive',
        link,
      });
    else if (settings.passwordNeedsRetyping)
      alerts.push({ level: 'danger', text: 'Type the backup password again on this PC', link });

    if (drive.needsReconnect)
      alerts.push({
        level: 'danger',
        text: 'Google Drive must be connected again',
        link: '/settings/drive',
      });
    else if (!drive.connected)
      alerts.push({
        level: 'warn',
        text: 'Google Drive is not connected: reports and backups stay on the main PC only',
        link: '/settings/drive',
      });
    else if (
      drive.oldestWaitingSince &&
      now.getTime() - Date.parse(drive.oldestWaitingSince) > 24 * HOUR
    )
      alerts.push({
        level: 'warn',
        text: `${drive.queue} upload${drive.queue === 1 ? '' : 's'} to Google Drive waiting since ${whenText(new Date(drive.oldestWaitingSince), now, tz)}`,
        link: '/settings/drive',
      });

    if (free !== null && free < 10 * GB)
      alerts.push({
        level: free < 2 * GB ? 'danger' : 'warn',
        text: `Only ${formatBytes(free)} free on the main PC's disk`,
        link,
      });

    if (lastOk && !due)
      alerts.push({
        level: 'ok',
        text: `Last backup ${whenText(lastOk.finishedAt!, now, tz)} · ${formatBytes(Number(lastOk.sizeBytes ?? 0))}${drive.connected && lastOk.encrypted ? '' : ' · on the main PC only'}`,
        link,
      });
    return { alerts };
  }
}
