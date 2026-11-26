import { HttpStatus, Injectable } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthContext } from './auth-context.js';
import { checkPasswordRules, hashSecret, verifySecret } from './passwords.js';
import { SessionService } from './session.service.js';

/** 5 wrong passwords lock the account (SRS 2.1). */
export const MAX_FAILED_SIGN_INS = 5;
/** The Owner's own account unlocks itself after 15 minutes (nobody else can unlock it). */
export const OWNER_LOCK_MS = 15 * 60 * 1000;
/** Other accounts stay locked until the Owner unlocks them. */
export const LOCKED_UNTIL_OWNER_UNLOCKS = new Date('9999-12-31T00:00:00Z');

const invalidCredentials = () =>
  new AppError('INVALID_CREDENTIALS', 'Wrong user or password.', HttpStatus.UNAUTHORIZED);
const accountLocked = (owner: boolean) =>
  new AppError(
    'ACCOUNT_LOCKED',
    owner
      ? 'This account is locked after 5 wrong passwords. It unlocks itself after 15 minutes.'
      : 'This account is locked after 5 wrong passwords. Ask the Owner to unlock it.',
    HttpStatus.LOCKED,
  );

/**
 * Sign-in, lockout, screen unlock and password changes.
 * The attempted password is NEVER written anywhere: not in logs, errors or the activity log.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly activity: ActivityService,
    private readonly clock: Clock,
  ) {}

  async signIn(username: string, password: string, workstationId: string | null) {
    const workstation = workstationId
      ? await this.prisma.workstation.findUnique({ where: { id: workstationId } })
      : null;
    const wsId = workstation?.id ?? null;
    const user = await this.prisma.user.findUnique({
      where: { username },
      include: { role: true },
    });

    if (!user || !user.isActive) {
      await this.activity.log({
        action: 'SIGN_IN_FAILED',
        workstationId: wsId,
        // Not even the typed user name: a password typed into the wrong box must never be stored.
        ...(user ? { userId: user.id } : {}),
        details: { reason: user ? 'inactive user' : 'unknown user name' },
      });
      throw invalidCredentials();
    }
    const isOwner = user.role.name === 'Owner';
    await this.releaseOwnerLockIfDue(user, wsId);
    const fresh = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });

    if (fresh.lockedUntil && fresh.lockedUntil > this.clock.now()) {
      await this.activity.log({
        action: 'SIGN_IN_FAILED',
        userId: user.id,
        workstationId: wsId,
        details: { reason: 'account locked' },
      });
      throw accountLocked(isOwner);
    }

    if (!(await verifySecret(fresh.passwordHash, password))) {
      const nowLocked = await this.recordFailure(user.id, isOwner, wsId, 'SIGN_IN_FAILED');
      throw nowLocked ? accountLocked(isOwner) : invalidCredentials();
    }

    const now = this.clock.now();
    const { token, session } = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
      });
      if (wsId) await tx.workstation.update({ where: { id: wsId }, data: { lastSeenAt: now } });
      const created = await this.sessions.create(user.id, wsId, tx);
      await this.activity.log({ action: 'SIGN_IN', userId: user.id, workstationId: wsId }, tx);
      return created;
    });
    return { token, session };
  }

  async signOut(auth: AuthContext): Promise<void> {
    await this.sessions.end(auth.sessionId, 'SIGN_OUT');
    await this.activity.log({
      action: 'SIGN_OUT',
      userId: auth.userId,
      workstationId: auth.workstationId,
    });
  }

  /** Unlock the screen after 10 minutes idle. Wrong passwords count towards the lockout. */
  async unlock(auth: AuthContext, password: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      include: { role: true },
    });
    const isOwner = user.role.name === 'Owner';
    if (!(await verifySecret(user.passwordHash, password))) {
      const nowLocked = await this.recordFailure(
        user.id,
        isOwner,
        auth.workstationId,
        'UNLOCK_FAILED',
      );
      if (nowLocked) {
        await this.sessions.end(auth.sessionId, 'SIGN_OUT');
        throw accountLocked(isOwner);
      }
      throw new AppError('INVALID_CREDENTIALS', 'Wrong password.', HttpStatus.UNAUTHORIZED);
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0 } });
    await this.sessions.touch(auth.sessionId);
    await this.activity.log({
      action: 'SCREEN_UNLOCKED',
      userId: user.id,
      workstationId: auth.workstationId,
    });
  }

  /**
   * Change your own password: at least 8 characters and different from the current one.
   * Ends the user's other sessions (other PCs must sign in again).
   */
  async changePassword(
    auth: AuthContext,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (!(await verifySecret(user.passwordHash, currentPassword))) {
      throw new AppError(
        'INVALID_CREDENTIALS',
        'The current password is not right.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    checkPasswordRules(newPassword);
    if (await verifySecret(user.passwordHash, newPassword)) {
      throw new AppError(
        'PASSWORD_SAME_AS_BEFORE',
        'The new password must be different from the previous one.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const passwordHash = await hashSecret(newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, mustChangePassword: false },
      });
      const ended = await this.sessions.endAllForUser(
        user.id,
        'PASSWORD_CHANGED',
        auth.sessionId,
        tx,
      );
      await this.activity.log(
        {
          action: 'PASSWORD_CHANGED',
          userId: user.id,
          workstationId: auth.workstationId,
          details: { otherSessionsEnded: ended },
        },
        tx,
      );
    });
  }

  /** A wrong password: count it, log it, lock the account at 5. Returns true if now locked. */
  private async recordFailure(
    userId: string,
    isOwner: boolean,
    workstationId: string | null,
    action: 'SIGN_IN_FAILED' | 'UNLOCK_FAILED',
  ): Promise<boolean> {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { failedLoginCount: { increment: 1 } },
    });
    const attempt = updated.failedLoginCount;
    await this.activity.log({
      action,
      userId,
      workstationId,
      details: { reason: 'wrong password', attempt, of: MAX_FAILED_SIGN_INS },
    });
    if (attempt < MAX_FAILED_SIGN_INS) return false;

    const lockedUntil = isOwner
      ? new Date(this.clock.now().getTime() + OWNER_LOCK_MS)
      : LOCKED_UNTIL_OWNER_UNLOCKS;
    await this.prisma.user.update({ where: { id: userId }, data: { lockedUntil } });
    await this.activity.log({
      action: 'ACCOUNT_LOCKED',
      userId,
      workstationId,
      details: isOwner
        ? { after: MAX_FAILED_SIGN_INS, unlocksAutomaticallyAt: lockedUntil.toISOString() }
        : { after: MAX_FAILED_SIGN_INS, until: 'the Owner unlocks it' },
    });
    return true;
  }

  /** The Owner's 15-minute lock has passed: unlock it and log that it happened automatically. */
  private async releaseOwnerLockIfDue(
    user: { id: string; lockedUntil: Date | null; role: { name: string } },
    workstationId: string | null,
  ): Promise<void> {
    if (user.role.name !== 'Owner' || !user.lockedUntil || user.lockedUntil > this.clock.now())
      return;
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lockedUntil: null, failedLoginCount: 0 },
    });
    await this.activity.log({
      action: 'ACCOUNT_UNLOCKED',
      userId: user.id,
      workstationId,
      details: { automatic: true, after: '15 minutes' },
    });
  }
}
