/**
 * Backups on the main PC (Phase 10, SRS 14): the database (pg_dump) AND the data folder (product
 * photos, logos, receipts) in one file, encrypted with the Owner's backup password, in the backup
 * folder (30 daily + one per month for 7 years), optionally copied to a USB drive folder, and
 * queued for the Owner's Google Drive. Made at closing time, or as soon as the main PC is on again
 * if it was off then, or when the Owner presses "Back up now". Never blocks a sale.
 */
import { DEFAULT_TIME_ZONE } from '@hcf/core';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, copyFile, mkdir, readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { AppConfigService } from '../config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { APP_VERSION } from '../version.js';
import { deriveKey, newSalt, writeBackup } from './backup-file.js';
import {
  backupDue,
  dailyName,
  dailyToRemove,
  isDailyName,
  isMonthlyName,
  KEEP_DAILY,
  KEEP_MONTHLY_YEARS,
  monthlyName,
  monthlyToRemove,
} from './backup-plan.js';
import { DRIVE_BACKUPS, DRIVE_MONTHLY, DriveService } from './drive.service.js';
import { findPgTools, parseDatabaseUrl, type PgTools } from './pg-tools.js';
import { SecretsService } from './secrets.service.js';

export const SettingsSchema = z.object({
  closingTime: z
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 21:00'),
  usbFolder: z
    .string()
    .trim()
    .max(260)
    .transform((v) => v || null)
    .nullable()
    .default(null),
});

export const PasswordSchema = z
  .object({
    password: z.string().min(8, 'Use at least 8 characters.').max(200),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, {
    message: 'The two passwords are not the same.',
    path: ['confirm'],
  });

const BACKUP_MIME = 'application/octet-stream';
const KIND_LABEL: Record<string, string> = {
  DAILY: 'Daily (automatic)',
  MANUAL: 'Back up now',
  MONTHLY_ARCHIVE: 'Monthly archive',
};

export interface BackupResult {
  id: string;
  fileName: string;
  sizeBytes: number;
  encrypted: boolean;
  queuedForDrive: boolean;
  usbError: string | null;
}

@Injectable()
export class BackupService {
  private readonly log = new Logger('Backup');
  private running: Promise<BackupResult> | null = null;
  private tools: Promise<PgTools> | null = null;
  /** The scheduler listens: the closing time changed. */
  onSettingsChanged: (() => void) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly secrets: SecretsService,
    private readonly activity: ActivityService,
    private readonly drive: DriveService,
    private readonly clock: Clock,
  ) {}

  get dir() {
    return this.config.values.BACKUP_DIR;
  }
  private get dailyDir() {
    return join(this.dir, 'daily');
  }
  private get monthlyDir() {
    return join(this.dir, 'monthly');
  }

  async timeZone() {
    return (
      (await this.prisma.businessSettings.findUnique({ where: { id: 1 } }))?.timeZone ||
      DEFAULT_TIME_ZONE
    );
  }

  // ── Settings ───────────────────────────────────────────────────────────
  /** The one settings row, made with its defaults the first time (two requests may meet). */
  async settingsRow() {
    const row = await this.prisma.backupSettings.findUnique({ where: { id: 1 } });
    if (row) return row;
    await this.prisma
      .$executeRaw`INSERT INTO "BackupSettings" (id, "updatedAt") VALUES (1, now()) ON CONFLICT (id) DO NOTHING`;
    return this.prisma.backupSettings.findUniqueOrThrow({ where: { id: 1 } });
  }

  async settings() {
    const s = await this.settingsRow();
    const keyOk = s.keyEnc ? (await this.secrets.open(s.keyEnc)) !== null : false;
    return {
      closingTime: s.closingTime,
      usbFolder: s.usbFolder,
      passwordSet: !!s.keyEnc,
      // Set on another PC (restored database): type it again here.
      passwordNeedsRetyping: !!s.keyEnc && !keyOk,
      passwordSetAt: s.keySetAt?.toISOString() ?? null,
    };
  }

  async saveSettings(input: z.output<typeof SettingsSchema>, by: AuthContext) {
    if (input.usbFolder) {
      if (!isAbsolute(input.usbFolder))
        throw new AppError(
          'USB_FOLDER',
          'Write the whole folder, e.g. E:\\HCF backups',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      try {
        await mkdir(input.usbFolder, { recursive: true });
        await access(input.usbFolder);
      } catch {
        throw new AppError(
          'USB_FOLDER',
          'That folder cannot be used. Is the USB drive plugged in?',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    }
    const before = await this.settingsRow();
    await this.prisma.backupSettings.update({ where: { id: 1 }, data: input });
    await this.activity.log({
      action: 'BACKUP_SETTINGS_CHANGED',
      userId: by.userId,
      workstationId: by.workstationId,
      details: {
        closingTime: { from: before.closingTime, to: input.closingTime },
        usbFolder: { from: before.usbFolder, to: input.usbFolder },
      },
    });
    this.onSettingsChanged?.();
    return this.settings();
  }

  /**
   * The Owner's backup password. Only a key made from it is kept (locked with the main PC's key),
   * so backups can be made at night without anyone typing it. A restore asks for the password.
   */
  async setPassword(input: z.output<typeof PasswordSchema>, by: AuthContext) {
    const salt = newSalt();
    const key = await deriveKey(input.password, salt);
    const keyEnc = await this.secrets.seal(
      JSON.stringify({ key: key.toString('hex'), salt: salt.toString('hex') }),
    );
    await this.settingsRow();
    await this.prisma.backupSettings.update({
      where: { id: 1 },
      data: { keySalt: salt.toString('hex'), keyEnc, keySetAt: this.clock.now() },
    });
    await this.activity.log({
      action: 'BACKUP_PASSWORD_SET',
      userId: by.userId,
      workstationId: by.workstationId,
    });
    return this.settings();
  }

  private async backupKey(): Promise<{ key: Buffer; salt: Buffer } | null> {
    const s = await this.settingsRow();
    if (!s.keyEnc) return null;
    const open = await this.secrets.open(s.keyEnc);
    if (!open) return null;
    const k = JSON.parse(open) as { key: string; salt: string };
    return { key: Buffer.from(k.key, 'hex'), salt: Buffer.from(k.salt, 'hex') };
  }

  // ── Making a backup ────────────────────────────────────────────────────
  private pg() {
    this.tools ??= findPgTools(this.config.values).catch((error: unknown) => {
      this.tools = null;
      throw error;
    });
    return this.tools;
  }

  /** One backup at a time: a second press of "Back up now" waits for the one running. */
  run(kind: 'DAILY' | 'MANUAL', by: AuthContext | null = null): Promise<BackupResult> {
    this.running ??= this.make(kind, by).finally(() => (this.running = null));
    return this.running;
  }

  get isRunning() {
    return this.running !== null;
  }

  private async make(kind: 'DAILY' | 'MANUAL', by: AuthContext | null): Promise<BackupResult> {
    const { DATA_DIR, DATABASE_URL } = this.config.values;
    const inside = relative(resolve(DATA_DIR), resolve(this.dir));
    if (!inside.startsWith('..') && !isAbsolute(inside))
      throw new AppError(
        'BACKUP_FOLDER',
        'The backup folder must not be inside the data folder.',
        HttpStatus.CONFLICT,
      );
    const tz = await this.timeZone();
    const job = await this.prisma.backupJob.create({
      data: {
        kind,
        target: 'LOCAL_DRIVE',
        status: 'RUNNING',
        startedAt: this.clock.now(),
        startedById: by?.userId ?? null,
      },
    });
    const work = join(this.dir, '.work', job.id);
    let partFile: string | null = null;
    try {
      await mkdir(work, { recursive: true });
      await mkdir(this.dailyDir, { recursive: true });
      await mkdir(this.monthlyDir, { recursive: true });
      const dump = join(work, 'database.dump');
      await (await this.pg()).dump(DATABASE_URL, dump);

      const now = this.clock.now();
      const key = await this.backupKey();
      let fileName = dailyName(now, tz);
      for (let i = 2; await exists(join(this.dailyDir, fileName)); i++)
        fileName = dailyName(now, tz).replace(/\.hcfbak$/, `-${i}.hcfbak`);
      const file = join(this.dailyDir, fileName);
      partFile = `${file}.part`;
      await writeBackup({
        outFile: partFile,
        dumpFile: dump,
        dataDir: DATA_DIR,
        key,
        manifest: {
          app: APP_VERSION,
          createdAt: now.toISOString(),
          timeZone: tz,
          kind,
          database: parseDatabaseUrl(DATABASE_URL).database,
        },
      });
      await rename(partFile, file);
      partFile = null;
      const sizeBytes = (await stat(file)).size;
      const sha256 = await sha256Of(file);

      // The first good backup of each month is kept for 7 years.
      const monthly = monthlyName(now, tz);
      const monthlyFile = join(this.monthlyDir, monthly);
      const newMonthly = !(await exists(monthlyFile));
      if (newMonthly) {
        await copyFile(file, monthlyFile);
        await this.prisma.backupJob.create({
          data: {
            kind: 'MONTHLY_ARCHIVE',
            target: 'LOCAL_DRIVE',
            status: 'OK',
            startedAt: now,
            finishedAt: this.clock.now(),
            sizeBytes: BigInt(sizeBytes),
            sha256,
            fileName: monthly,
            encrypted: !!key,
            startedById: by?.userId ?? null,
          },
        });
      }
      await this.prune(this.dailyDir, this.monthlyDir, tz);

      // Optional USB drive: a copy; a missing drive does not fail the backup (it is on the PC).
      const s = await this.settingsRow();
      let usbError: string | null = null;
      if (s.usbFolder) {
        try {
          const usbDaily = join(s.usbFolder, 'daily');
          const usbMonthly = join(s.usbFolder, 'monthly');
          await mkdir(usbDaily, { recursive: true });
          await mkdir(usbMonthly, { recursive: true });
          await copyFile(file, join(usbDaily, fileName));
          if (newMonthly) await copyFile(file, join(usbMonthly, monthly));
          await this.prune(usbDaily, usbMonthly, tz);
        } catch (error) {
          usbError = `The copy to the USB folder failed: ${(error as Error).message}`;
        }
      }

      // Only an encrypted backup leaves the shop.
      let queuedForDrive = false;
      if (key && (await this.drive.isConnected())) {
        await this.drive.enqueue({
          path: `${DRIVE_BACKUPS}/${fileName}`,
          localFile: file,
          mimeType: BACKUP_MIME,
          deleteAfter: false,
        });
        if (newMonthly)
          await this.drive.enqueue({
            path: `${DRIVE_MONTHLY}/${monthly}`,
            localFile: monthlyFile,
            mimeType: BACKUP_MIME,
            deleteAfter: false,
          });
        queuedForDrive = true;
      }

      await this.prisma.backupJob.update({
        where: { id: job.id },
        data: {
          status: 'OK',
          finishedAt: this.clock.now(),
          sizeBytes: BigInt(sizeBytes),
          sha256,
          fileName,
          encrypted: !!key,
          error: usbError,
        },
      });
      await this.activity.log({
        action: 'BACKUP_MADE',
        userId: by?.userId ?? null,
        workstationId: by?.workstationId ?? null,
        entityType: 'BackupJob',
        entityId: job.id,
        details: {
          file: fileName,
          sizeBytes,
          encrypted: !!key,
          kind,
          queuedForDrive,
          ...(usbError ? { usbError } : {}),
        },
      });
      return { id: job.id, fileName, sizeBytes, encrypted: !!key, queuedForDrive, usbError };
    } catch (error) {
      const message = error instanceof AppError ? error.message : (error as Error).message;
      await this.prisma.backupJob.update({
        where: { id: job.id },
        data: { status: 'FAILED', finishedAt: this.clock.now(), error: message.slice(0, 1000) },
      });
      await this.activity.log({
        action: 'BACKUP_FAILED',
        userId: by?.userId ?? null,
        workstationId: by?.workstationId ?? null,
        entityType: 'BackupJob',
        entityId: job.id,
        details: { error: message.slice(0, 500), kind },
      });
      this.log.error(`Backup failed: ${message}`);
      throw new AppError(
        'BACKUP_FAILED',
        `The backup failed: ${message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    } finally {
      if (partFile) await rm(partFile, { force: true });
      await rm(work, { recursive: true, force: true });
    }
  }

  private async prune(dailyDir: string, monthlyDir: string, tz: string) {
    for (const n of dailyToRemove(await names(dailyDir)))
      await rm(join(dailyDir, n), { force: true });
    for (const n of monthlyToRemove(await names(monthlyDir), this.clock.now(), tz))
      await rm(join(monthlyDir, n), { force: true });
  }

  /** Made since the latest closing time? If not (the main PC was off), make one now. */
  async catchUp(): Promise<boolean> {
    if (this.running) return false;
    const [s, tz, lastOk, lastFailed] = await Promise.all([
      this.settingsRow(),
      this.timeZone(),
      this.lastOk(),
      this.prisma.backupJob.findFirst({
        where: { status: 'FAILED' },
        orderBy: { startedAt: 'desc' },
      }),
    ]);
    const now = this.clock.now();
    if (!backupDue(lastOk?.finishedAt ?? null, now, s.closingTime, tz).due) return false;
    // After a failure, try again every 30 minutes, not every few.
    if (lastFailed && now.getTime() - lastFailed.startedAt.getTime() < 30 * 60_000) return false;
    await this.run('DAILY').catch(() => undefined);
    return true;
  }

  lastOk() {
    return this.prisma.backupJob.findFirst({
      where: { status: 'OK', kind: { in: ['DAILY', 'MANUAL'] } },
      orderBy: { finishedAt: 'desc' },
    });
  }

  // ── The Backup screen ──────────────────────────────────────────────────
  async overview() {
    await mkdir(this.dir, { recursive: true });
    const [settings, history, lastOk, free, daily, monthly, drive] = await Promise.all([
      this.settings(),
      this.prisma.backupJob.findMany({ orderBy: { startedAt: 'desc' }, take: 30 }),
      this.lastOk(),
      freeBytes(this.dir),
      names(this.dailyDir),
      names(this.monthlyDir),
      this.drive.status(),
    ]);
    const uploaded = new Set(
      (
        await this.prisma.driveFile.findMany({
          where: { path: { startsWith: `${DRIVE_BACKUPS}/` } },
          select: { path: true },
        })
      ).map((f) => f.path.slice(f.path.lastIndexOf('/') + 1)),
    );
    const row = (j: (typeof history)[number]) => ({
      id: j.id,
      at: j.startedAt.toISOString(),
      kind: KIND_LABEL[j.kind] ?? j.kind,
      sizeBytes: j.sizeBytes === null ? null : Number(j.sizeBytes),
      status: j.status,
      error: j.error,
      fileName: j.fileName,
      encrypted: j.encrypted,
      inDrive: !!j.fileName && uploaded.has(j.fileName),
    });
    return {
      folder: this.dir,
      freeBytes: free,
      settings,
      running: this.isRunning,
      last: lastOk ? row(lastOk) : null,
      copies: {
        daily: daily.filter(isDailyName).length,
        monthly: monthly.filter(isMonthlyName).length,
      },
      keep: `${KEEP_DAILY} daily · monthly for ${KEEP_MONTHLY_YEARS} years`,
      history: history.map(row),
      drive,
    };
  }
}

async function exists(p: string) {
  return access(p).then(
    () => true,
    () => false,
  );
}

async function names(dir: string): Promise<string[]> {
  return readdir(dir).catch(() => []);
}

export async function freeBytes(dir: string): Promise<number | null> {
  try {
    const s = await statfs(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}

async function sha256Of(file: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
  return h.digest('hex');
}
