/**
 * Google Drive connection and upload queue (Phase 10, SRS 18).
 *
 * Every upload goes through the queue (OutboxEvent, entity "DriveUpload"): nothing waits for the
 * internet, so a sale is never blocked. The queue is worked every minute; a failed upload waits
 * longer each time (1, 2, 4 … up to 30 minutes) and "Upload now" tries again at once. The same
 * place in Drive is always the same file: uploading a report again replaces it (DriveFile).
 */
import { DEFAULT_TIME_ZONE } from '@hcf/core';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { rm, stat } from 'node:fs/promises';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { dailyToRemove, monthlyToRemove } from './backup-plan.js';
import { DriveError, type DeviceCode, type DriveBackend, type DriveFiles } from './drive-client.js';
import { SecretsService } from './secrets.service.js';

export const DRIVE_BACKEND = Symbol('DRIVE_BACKEND');
export const DRIVE_ROOT = 'Home Comfort POS';
export const DRIVE_BACKUPS = `${DRIVE_ROOT}/Backups`;
export const DRIVE_MONTHLY = `${DRIVE_ROOT}/Backups/Monthly`;

const ENTITY = 'DriveUpload';
const MINUTE = 60_000;
/** 1, 2, 4, 8, 16, 30, 30 … minutes. */
export const backoffMs = (attempts: number) =>
  Math.min(2 ** Math.max(attempts - 1, 0), 30) * MINUTE;

export interface UploadPayload {
  /** Place in Drive: "Home Comfort POS/Reports/Daily/2026-12-03 Daily sales.pdf". */
  path: string;
  localFile: string;
  mimeType: string;
  /** Report files are made for the upload only; backups stay in the backup folder. */
  deleteAfter: boolean;
}

@Injectable()
export class DriveService {
  private readonly log = new Logger('Drive');
  private pending:
    (DeviceCode & { startedAt: number; byUserId: string; workstationId: string | null }) | null =
    null;
  private working: Promise<void> | null = null;

  constructor(
    @Inject(DRIVE_BACKEND) private readonly backend: DriveBackend,
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsService,
    private readonly activity: ActivityService,
    private readonly clock: Clock,
  ) {}

  // ── Connection ─────────────────────────────────────────────────────────
  async status() {
    const c = await this.prisma.driveConnection.findUnique({ where: { id: 1 } });
    const waiting = await this.prisma.outboxEvent.findMany({
      where: { entity: ENTITY, sentAt: null },
      orderBy: { id: 'asc' },
      select: { at: true, lastError: true, attempts: true },
    });
    const tokenOk = c ? (await this.secrets.open(c.refreshTokenEnc)) !== null : false;
    return {
      configured: this.backend.configured,
      connected: !!c,
      account: c?.accountEmail ?? null,
      connectedAt: c?.connectedAt.toISOString() ?? null,
      // A database restored on another PC cannot open the token: connect again.
      needsReconnect: !!c && (c.needsReconnect || !tokenOk),
      lastUploadAt: c?.lastUploadAt?.toISOString() ?? null,
      lastError: c?.lastError ?? null,
      queue: waiting.length,
      oldestWaitingSince: waiting[0]?.at.toISOString() ?? null,
      folder: DRIVE_ROOT,
    };
  }

  /** Step 1: Google gives a short code for the Owner to type at google.com/device. */
  async startConnect(by: AuthContext) {
    if (!this.backend.configured)
      throw new AppError(
        'DRIVE_NOT_SET_UP',
        'Google Drive is not set up on the main PC yet (GOOGLE_CLIENT_ID in .env). See docs/GOOGLE-DRIVE.md.',
        HttpStatus.CONFLICT,
      );
    const code = await this.backend.startDevice().catch((e: unknown) => {
      throw this.asAppError(e);
    });
    this.pending = {
      ...code,
      startedAt: this.clock.now().getTime(),
      byUserId: by.userId,
      workstationId: by.workstationId,
    };
    return {
      userCode: code.userCode,
      verificationUrl: code.verificationUrl,
      expiresAt: new Date(this.pending.startedAt + code.expiresIn * 1000).toISOString(),
      interval: code.interval,
    };
  }

  /** Step 2 (the screen asks every few seconds): has the Owner allowed it? */
  async pollConnect(by: AuthContext) {
    const p = this.pending;
    if (!p || p.byUserId !== by.userId) return { status: 'expired' as const };
    const r = await this.backend.pollDevice(p.deviceCode).catch((e: unknown) => {
      throw this.asAppError(e);
    });
    if (r.status !== 'ok') {
      if (r.status === 'denied' || r.status === 'expired') this.pending = null;
      return { status: r.status === 'slow_down' ? ('waiting' as const) : r.status };
    }
    this.pending = null;
    const files = this.backend.files(r.refreshToken);
    const account = await files.account().catch((e: unknown) => {
      throw this.asAppError(e);
    });
    const sealed = await this.secrets.seal(r.refreshToken);
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await tx.driveConnection.upsert({
        where: { id: 1 },
        create: {
          id: 1,
          accountEmail: account,
          refreshTokenEnc: sealed,
          connectedAt: now,
          connectedById: by.userId,
        },
        update: {
          accountEmail: account,
          refreshTokenEnc: sealed,
          connectedAt: now,
          connectedById: by.userId,
          needsReconnect: false,
          lastError: null,
        },
      });
      // Another account (or a restored PC) has other folders: find or make them again.
      await tx.driveFile.deleteMany({});
      await tx.outboxEvent.updateMany({
        where: { entity: ENTITY, sentAt: null },
        data: { nextAttemptAt: null },
      });
      await this.activity.log(
        {
          action: 'DRIVE_CONNECTED',
          userId: by.userId,
          workstationId: by.workstationId,
          details: { account },
        },
        tx,
      );
    });
    return { status: 'connected' as const, account };
  }

  async disconnect(by: AuthContext) {
    const c = await this.prisma.driveConnection.findUnique({ where: { id: 1 } });
    if (!c) return { connected: false };
    const token = await this.secrets.open(c.refreshTokenEnc);
    if (token) await this.backend.revoke(token);
    await this.prisma.$transaction(async (tx) => {
      await tx.driveConnection.delete({ where: { id: 1 } });
      await tx.driveFile.deleteMany({});
      await this.activity.log(
        {
          action: 'DRIVE_DISCONNECTED',
          userId: by.userId,
          workstationId: by.workstationId,
          details: { account: c.accountEmail },
        },
        tx,
      );
    });
    return { connected: false };
  }

  private asAppError(e: unknown): AppError {
    if (e instanceof DriveError)
      return new AppError(
        e.kind === 'offline' ? 'NO_INTERNET' : 'DRIVE_ERROR',
        e.kind === 'offline'
          ? 'No internet connection to Google. Try again when it is back.'
          : e.message,
        HttpStatus.CONFLICT,
      );
    return new AppError('DRIVE_ERROR', String(e), HttpStatus.CONFLICT);
  }

  // ── Queue ──────────────────────────────────────────────────────────────
  async isConnected() {
    return (await this.prisma.driveConnection.count({ where: { id: 1 } })) > 0;
  }

  /** Put a file in the queue. Only the newest copy of one Drive file waits (no duplicates). */
  async enqueue(p: UploadPayload) {
    const waiting = await this.prisma.outboxEvent.findFirst({
      where: { entity: ENTITY, entityId: p.path, sentAt: null },
    });
    if (waiting) {
      const old = waiting.payload as unknown as UploadPayload;
      if (old.deleteAfter && old.localFile !== p.localFile)
        await rm(old.localFile, { force: true });
      await this.prisma.outboxEvent.update({
        where: { id: waiting.id },
        data: { payload: { ...p }, nextAttemptAt: null },
      });
      return;
    }
    await this.prisma.outboxEvent.create({
      data: { entity: ENTITY, entityId: p.path, operation: 'UPLOAD', payload: { ...p } },
    });
  }

  /** "Upload now": everything waiting is tried at the next run, without waiting for its turn. */
  async retryNow() {
    await this.prisma.outboxEvent.updateMany({
      where: { entity: ENTITY, sentAt: null },
      data: { nextAttemptAt: null },
    });
    await this.prisma.driveConnection.updateMany({
      where: { id: 1 },
      data: { needsReconnect: false },
    });
    await this.processQueue();
  }

  /** One at a time, even if the minute job and "Upload now" meet. */
  processQueue(): Promise<void> {
    this.working ??= this.work().finally(() => (this.working = null));
    return this.working;
  }

  private async work() {
    const c = await this.prisma.driveConnection.findUnique({ where: { id: 1 } });
    if (!c || c.needsReconnect) return;
    const token = await this.secrets.open(c.refreshTokenEnc);
    if (!token) return; // restored on another PC: the Owner connects again
    const files = this.backend.files(token);
    const now = this.clock.now();
    const due = await this.prisma.outboxEvent.findMany({
      where: {
        entity: ENTITY,
        sentAt: null,
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
      },
      orderBy: { id: 'asc' },
      take: 50,
    });
    for (const row of due) {
      const p = row.payload as unknown as UploadPayload;
      try {
        await this.uploadOne(files, p);
        await this.prisma.outboxEvent.update({
          where: { id: row.id },
          data: { sentAt: this.clock.now(), lastError: null, nextAttemptAt: null },
        });
        await this.prisma.driveConnection.update({
          where: { id: 1 },
          data: { lastUploadAt: this.clock.now(), lastError: null },
        });
        if (p.deleteAfter) await rm(p.localFile, { force: true });
        if (p.path.startsWith(`${DRIVE_BACKUPS}/`)) await this.pruneBackups(files);
      } catch (error) {
        const e = error instanceof DriveError ? error : new DriveError('other', String(error));
        const attempts = row.attempts + 1;
        await this.prisma.outboxEvent.update({
          where: { id: row.id },
          data: {
            attempts,
            lastError: e.message.slice(0, 500),
            nextAttemptAt: new Date(this.clock.now().getTime() + backoffMs(attempts)),
          },
        });
        await this.prisma.driveConnection.update({
          where: { id: 1 },
          data: {
            lastError: e.message.slice(0, 500),
            ...(e.kind === 'auth' ? { needsReconnect: true } : {}),
          },
        });
        if (e.kind !== 'not_found' && e.kind !== 'other') {
          this.log.warn(`Uploads paused: ${e.message}`);
          break; // offline, Google busy, full, or must reconnect: the rest would fail the same way
        }
      }
    }
  }

  private async uploadOne(files: DriveFiles, p: UploadPayload) {
    const size = await stat(p.localFile).then(
      (s) => s.size,
      () => null,
    );
    if (size === null) return; // made again since; the newer copy is queued
    const parts = p.path.split('/');
    const name = parts.pop()!;
    const parentId = await this.folder(files, parts.join('/'));
    const known = await this.prisma.driveFile.findUnique({ where: { path: p.path } });
    let id: string;
    try {
      id = await files.upload({
        name,
        parentId,
        mimeType: p.mimeType,
        localPath: p.localFile,
        ...(known ? { replaceId: known.driveId } : {}),
      });
    } catch (error) {
      // The Owner deleted the file or a folder in Drive: make them again.
      if (!(error instanceof DriveError) || error.kind !== 'not_found') throw error;
      await this.prisma.driveFile.deleteMany({
        where: { OR: [{ path: p.path }, { path: { startsWith: 'folder:' } }] },
      });
      const parent = await this.folder(files, parts.join('/'));
      id = await files.upload({
        name,
        parentId: parent,
        mimeType: p.mimeType,
        localPath: p.localFile,
      });
    }
    await this.prisma.driveFile.upsert({
      where: { path: p.path },
      create: { path: p.path, driveId: id, uploadedAt: this.clock.now(), sizeBytes: BigInt(size) },
      update: { driveId: id, uploadedAt: this.clock.now(), sizeBytes: BigInt(size) },
    });
  }

  /** The id of "Home Comfort POS/Reports/Daily", making the folders the first time. */
  private async folder(files: DriveFiles, path: string): Promise<string> {
    let parentId: string | null = null;
    let sofar = '';
    for (const name of path.split('/')) {
      sofar = sofar ? `${sofar}/${name}` : name;
      const key = `folder:${sofar}`;
      const known = await this.prisma.driveFile.findUnique({ where: { path: key } });
      if (known) {
        parentId = known.driveId;
        continue;
      }
      const id = await files.createFolder(name, parentId);
      await this.prisma.driveFile.create({
        data: { path: key, driveId: id, uploadedAt: this.clock.now() },
      });
      parentId = id;
    }
    return parentId!;
  }

  /** In Drive too: the 30 newest daily backups and 7 years of monthly ones. */
  private async pruneBackups(files: DriveFiles) {
    const tz =
      (await this.prisma.businessSettings.findUnique({ where: { id: 1 } }))?.timeZone ||
      DEFAULT_TIME_ZONE;
    const rows = await this.prisma.driveFile.findMany({
      where: { path: { startsWith: `${DRIVE_BACKUPS}/` } },
    });
    const name = (p: string) => p.slice(p.lastIndexOf('/') + 1);
    const daily = rows.filter((r) => r.path.slice(0, r.path.lastIndexOf('/')) === DRIVE_BACKUPS);
    const monthly = rows.filter((r) => r.path.slice(0, r.path.lastIndexOf('/')) === DRIVE_MONTHLY);
    const remove = new Set([
      ...dailyToRemove(daily.map((r) => name(r.path))),
      ...monthlyToRemove(
        monthly.map((r) => name(r.path)),
        this.clock.now(),
        tz,
      ),
    ]);
    for (const r of [...daily, ...monthly].filter((x) => remove.has(name(x.path)))) {
      await files.remove(r.driveId);
      await this.prisma.driveFile.delete({ where: { path: r.path } });
    }
  }
}
