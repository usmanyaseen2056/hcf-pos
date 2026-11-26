import { createHash, randomBytes } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { verifySecret } from '../auth/passwords.js';
import { PermissionsService } from '../auth/permissions.service.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** An approval token works once, for one action, within 2 minutes. */
export const APPROVAL_TTL_MS = 2 * 60 * 1000;
/** 5 wrong PINs block that approver's PIN for 15 minutes. */
export const MAX_WRONG_PINS = 5;
export const PIN_BLOCK_MS = 15 * 60 * 1000;

interface Approval {
  action: string;
  detailsKey: string;
  requestedBy: string;
  approvedBy: string;
  expiresAt: number;
}

/** A stable key for "what exactly was approved", e.g. {line: 3, discountPct: "20"}. */
const keyOf = (details: Record<string, unknown>) =>
  JSON.stringify(
    Object.keys(details)
      .sort()
      .map((k) => [k, details[k]]),
  );
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Manager/Owner PIN approvals (SRS 2.1): discounts above a limit, below the profit floor, returns …
 * The PIN is never written anywhere. Tokens live in memory: a restart simply asks for the PIN again.
 */
@Injectable()
export class ApprovalsService {
  private readonly approvals = new Map<string, Approval>();
  private readonly wrongPins = new Map<string, { count: number; blockedUntil: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly activity: ActivityService,
    private readonly clock: Clock,
  ) {}

  /** People who can approve and have a PIN (tiles on the approval dialog). */
  async approvers() {
    const users = await this.prisma.user.findMany({
      where: { isActive: true, pinHash: { not: null } },
      include: { role: true },
      orderBy: { fullName: 'asc' },
    });
    const result = [];
    for (const u of users) {
      if ((await this.permissions.effective(u.id)).has('APPROVE_DISCOUNT')) {
        result.push({ id: u.id, fullName: u.fullName, role: u.role.name });
      }
    }
    return result;
  }

  async approve(
    input: { approverId: string; pin: string; action: string; details: Record<string, unknown> },
    requester: AuthContext,
  ): Promise<{ token: string; expiresAt: string }> {
    const now = this.clock.now().getTime();
    const blocked = this.wrongPins.get(input.approverId);
    if (blocked && blocked.blockedUntil > now) {
      throw new AppError(
        'PIN_BLOCKED',
        'Too many wrong PINs. Try again in 15 minutes.',
        HttpStatus.LOCKED,
      );
    }
    const approver = await this.prisma.user.findUnique({ where: { id: input.approverId } });
    const canApprove =
      !!approver?.isActive &&
      (await this.permissions.effective(approver.id)).has('APPROVE_DISCOUNT');
    const pinOk = canApprove && (await verifySecret(approver.pinHash, input.pin));

    if (!pinOk) {
      const entry = this.wrongPins.get(input.approverId) ?? { count: 0, blockedUntil: 0 };
      entry.count += 1;
      if (entry.count >= MAX_WRONG_PINS) {
        entry.blockedUntil = now + PIN_BLOCK_MS;
        entry.count = 0;
      }
      this.wrongPins.set(input.approverId, entry);
      await this.activity.log({
        action: 'APPROVAL_REFUSED',
        userId: requester.userId,
        workstationId: requester.workstationId,
        details: {
          approverId: input.approverId,
          action: input.action,
          reason: canApprove ? 'wrong PIN' : 'not an approver',
        },
      });
      throw new AppError(
        'APPROVAL_REFUSED',
        canApprove ? 'Wrong PIN.' : 'This person cannot approve this.',
        HttpStatus.FORBIDDEN,
      );
    }

    this.wrongPins.delete(input.approverId);
    const token = randomBytes(24).toString('base64url');
    const expiresAt = now + APPROVAL_TTL_MS;
    this.approvals.set(hash(token), {
      action: input.action,
      detailsKey: keyOf(input.details),
      requestedBy: requester.userId,
      approvedBy: approver.id,
      expiresAt,
    });
    await this.activity.log({
      action: 'APPROVAL_GRANTED',
      userId: approver.id,
      workstationId: requester.workstationId,
      details: {
        action: input.action,
        details: input.details as never,
        requestedBy: requester.fullName,
      },
    });
    return { token, expiresAt: new Date(expiresAt).toISOString() };
  }

  /**
   * Use an approval token (Phase 05 onwards): it must match the action and details, be used by the
   * person who asked for it, within 2 minutes, and only once. Returns the approver's id.
   */
  consume(
    token: string,
    action: string,
    details: Record<string, unknown>,
    requesterId: string,
  ): string {
    const key = hash(token);
    const approval = this.approvals.get(key);
    this.approvals.delete(key);
    if (
      !approval ||
      approval.expiresAt < this.clock.now().getTime() ||
      approval.action !== action ||
      approval.detailsKey !== keyOf(details) ||
      approval.requestedBy !== requesterId
    ) {
      throw new AppError(
        'APPROVAL_INVALID',
        'The approval is missing, used or expired. Ask again.',
        HttpStatus.FORBIDDEN,
      );
    }
    return approval.approvedBy;
  }
}
