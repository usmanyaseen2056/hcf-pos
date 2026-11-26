import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { AppConfigService } from '../config.service.js';
import { Clock } from '../common/clock.js';
import { DEFAULT_TIME_ZONE, nextDailyCutoff } from '../common/shop-time.js';
import type { Tx } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const SESSION_COOKIE = 'hcf_session';
/** The screen locks after 10 minutes without activity. */
export const IDLE_LOCK_MS = 10 * 60 * 1000;
/** Sessions end every night at 04:00 shop time (owner decision, Phase 03). */
export const SESSION_CUTOFF_HOUR = 4;

export type SessionEndReason =
  'SIGN_OUT' | 'PASSWORD_CHANGED' | 'PASSWORD_RESET' | 'USER_DEACTIVATED';

/** Only the SHA-256 of the cookie key is stored, never the key itself. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly config: AppConfigService,
  ) {}

  /** The business time zone from settings (never the computer's own setting). */
  async timeZone(): Promise<string> {
    const settings = await this.prisma.businessSettings.findUnique({
      where: { id: 1 },
      select: { timeZone: true },
    });
    return settings?.timeZone ?? DEFAULT_TIME_ZONE;
  }

  /** Start a session. Returns the random key for the cookie (256 bits). */
  async create(userId: string, workstationId: string | null, tx: Tx = this.prisma) {
    const token = randomBytes(32).toString('base64url');
    const now = this.clock.now();
    const session = await tx.session.create({
      data: {
        tokenHash: hashToken(token),
        userId,
        workstationId,
        createdAt: now,
        lastActivityAt: now,
        expiresAt: nextDailyCutoff(now, await this.timeZone(), SESSION_CUTOFF_HOUR),
      },
    });
    return { token, session };
  }

  findByToken(token: string) {
    return this.prisma.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: { include: { role: true } }, workstation: true },
    });
  }

  /** True when the session has had no activity for 10 minutes. */
  isIdleLocked(lastActivityAt: Date): boolean {
    return this.clock.now().getTime() - lastActivityAt.getTime() > IDLE_LOCK_MS;
  }

  async touch(sessionId: string): Promise<void> {
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { lastActivityAt: this.clock.now() },
    });
  }

  async end(sessionId: string, reason: SessionEndReason, tx: Tx = this.prisma): Promise<void> {
    await tx.session.updateMany({
      where: { id: sessionId, endedAt: null },
      data: { endedAt: this.clock.now(), endReason: reason },
    });
  }

  /** End every open session of a user (optionally keeping the current one). */
  async endAllForUser(
    userId: string,
    reason: SessionEndReason,
    exceptSessionId?: string,
    tx: Tx = this.prisma,
  ) {
    const { count } = await tx.session.updateMany({
      where: {
        userId,
        endedAt: null,
        ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
      },
      data: { endedAt: this.clock.now(), endReason: reason },
    });
    return count;
  }

  /**
   * The ONE place that decides the cookie's "Secure" flag (COOKIE_SECURE):
   * "always" in production (HTTPS only); "https-only" sets it when the request came over HTTPS.
   */
  cookieSecure(req: Request): boolean {
    return this.config.values.COOKIE_SECURE === 'always' || req.secure;
  }

  cookieOptions(req: Request, expires: Date) {
    return {
      httpOnly: true,
      sameSite: 'strict' as const,
      secure: this.cookieSecure(req),
      path: '/',
      expires,
    };
  }
}
