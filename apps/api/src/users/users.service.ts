import { HttpStatus, Injectable } from '@nestjs/common';
import { ActivityService, changedFields } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { checkPasswordRules, checkPinRules, hashSecret } from '../auth/passwords.js';
import { PermissionsService } from '../auth/permissions.service.js';
import { SessionService } from '../auth/session.service.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import type { Tx } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PERMISSIONS, type PermissionCode } from '../seed/base.js';

export type RoleName = 'Owner' | 'Manager' | 'Cashier';

/** The Owner can never lose these (owner decision, Phase 03). */
export const OWNER_KEEPS: PermissionCode[] = ['SETTINGS_MANAGE'];

export interface NewUser {
  fullName: string;
  username: string;
  role: RoleName;
  temporaryPassword: string;
  pin?: string | undefined;
  discountLimitPct: string;
  canAccessRemote: boolean;
  email?: string | null | undefined;
}

export interface UserChanges {
  fullName?: string | undefined;
  role?: RoleName | undefined;
  discountLimitPct?: string | undefined;
  canAccessRemote?: boolean | undefined;
  email?: string | null | undefined;
}

const notFound = () => new AppError('USER_NOT_FOUND', 'No such user.', HttpStatus.NOT_FOUND);

/** Users are never deleted, only made inactive (SRS 2.1). Every change is in the activity log. */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly sessions: SessionService,
    private readonly permissions: PermissionsService,
    private readonly clock: Clock,
  ) {}

  async list() {
    const users = await this.prisma.user.findMany({
      include: {
        role: true,
        permissions: true,
        sessions: { orderBy: { createdAt: 'desc' }, take: 1, include: { workstation: true } },
      },
      orderBy: { fullName: 'asc' },
    });
    const now = this.clock.now();
    return Promise.all(
      users.map(async (u) => ({
        id: u.id,
        fullName: u.fullName,
        username: u.username,
        email: u.email,
        role: u.role.name,
        isActive: u.isActive,
        locked: !!u.lockedUntil && u.lockedUntil > now,
        mustChangePassword: u.mustChangePassword,
        hasPin: !!u.pinHash,
        discountLimitPct: u.discountLimitPct.toFixed(2),
        canAccessRemote: u.canAccessRemote,
        lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
        lastWorkstation: u.sessions[0]?.workstation?.name ?? null,
        permissions: [...(await this.permissions.effective(u.id))].sort(),
        overrides: Object.fromEntries(u.permissions.map((p) => [p.permissionCode, p.granted])),
      })),
    );
  }

  /** New users must change the temporary password at first sign-in. */
  async create(input: NewUser, by: AuthContext) {
    checkPasswordRules(input.temporaryPassword);
    if (input.pin !== undefined) checkPinRules(input.pin);
    const exists = await this.prisma.user.findUnique({ where: { username: input.username } });
    if (exists)
      throw new AppError('USERNAME_TAKEN', 'This user name is already used.', HttpStatus.CONFLICT);
    const role = await this.prisma.role.findUniqueOrThrow({ where: { name: input.role } });
    const passwordHash = await hashSecret(input.temporaryPassword);
    const pinHash = input.pin ? await hashSecret(input.pin) : null;

    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          fullName: input.fullName,
          username: input.username,
          email: input.email ?? null,
          roleId: role.id,
          passwordHash,
          pinHash,
          discountLimitPct: input.discountLimitPct,
          canAccessRemote: input.canAccessRemote,
          mustChangePassword: true,
        },
      });
      if (pinHash) await this.assertApprover(user.id, tx);
      await this.log(
        by,
        'USER_CREATED',
        user.id,
        {
          fullName: user.fullName,
          username: user.username,
          role: input.role,
          discountLimitPct: input.discountLimitPct,
          canAccessRemote: input.canAccessRemote,
          pinSet: !!pinHash,
        },
        tx,
      );
      return { id: user.id };
    });
  }

  async update(id: string, changes: UserChanges, by: AuthContext) {
    const user = await this.prisma.user.findUnique({ where: { id }, include: { role: true } });
    if (!user) throw notFound();
    if (changes.role && changes.role !== 'Owner' && user.role.name === 'Owner') {
      await this.assertNotLastOwner(id, 'change the role of');
    }
    const role = changes.role
      ? await this.prisma.role.findUniqueOrThrow({ where: { name: changes.role } })
      : null;
    const before = {
      fullName: user.fullName,
      role: user.role.name,
      discountLimitPct: user.discountLimitPct.toFixed(2),
      canAccessRemote: user.canAccessRemote,
      email: user.email,
    };
    const diff = changedFields(before, { ...changes });
    if (Object.keys(diff).length === 0) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          ...(changes.fullName !== undefined ? { fullName: changes.fullName } : {}),
          ...(role ? { roleId: role.id } : {}),
          ...(changes.discountLimitPct !== undefined
            ? { discountLimitPct: changes.discountLimitPct }
            : {}),
          ...(changes.canAccessRemote !== undefined
            ? { canAccessRemote: changes.canAccessRemote }
            : {}),
          ...(changes.email !== undefined ? { email: changes.email } : {}),
        },
      });
      if (role && role.name === 'Owner') await this.assertOwnerKeepsSettings(id, tx);
      await this.log(by, 'USER_UPDATED', id, { changes: diff }, tx);
    });
  }

  async setActive(id: string, active: boolean, by: AuthContext) {
    const user = await this.prisma.user.findUnique({ where: { id }, include: { role: true } });
    if (!user) throw notFound();
    if (user.isActive === active) return;
    if (!active && user.role.name === 'Owner') await this.assertNotLastOwner(id, 'deactivate');
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { isActive: active } });
      const ended = active
        ? 0
        : await this.sessions.endAllForUser(id, 'USER_DEACTIVATED', undefined, tx);
      await this.log(
        by,
        active ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
        id,
        active ? undefined : { sessionsEnded: ended },
        tx,
      );
    });
  }

  /** The Owner sets a temporary password; the user must change it and is signed out everywhere. */
  async resetPassword(id: string, temporaryPassword: string, by: AuthContext) {
    checkPasswordRules(temporaryPassword);
    if (!(await this.prisma.user.findUnique({ where: { id } }))) throw notFound();
    const passwordHash = await hashSecret(temporaryPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { passwordHash, mustChangePassword: true } });
      const ended = await this.sessions.endAllForUser(id, 'PASSWORD_RESET', undefined, tx);
      await this.log(by, 'PASSWORD_RESET', id, { sessionsEnded: ended }, tx);
    });
  }

  /** Approval PIN, 4–6 digits — only for people who can approve. */
  async setPin(id: string, pin: string, by: AuthContext) {
    checkPinRules(pin);
    if (!(await this.prisma.user.findUnique({ where: { id } }))) throw notFound();
    await this.assertApprover(id);
    const pinHash = await hashSecret(pin);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { pinHash } });
      await this.log(by, 'PIN_SET', id, undefined, tx);
    });
  }

  async unlock(id: string, by: AuthContext) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw notFound();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { lockedUntil: null, failedLoginCount: 0 } });
      await this.log(by, 'ACCOUNT_UNLOCKED', id, { automatic: false }, tx);
    });
  }

  /**
   * Per-person permission ticks. `overrides[code]` = true (grant), false (remove) or null
   * (follow the role). The Owner can never lose Settings & users.
   */
  async setPermissions(id: string, overrides: Record<string, boolean | null>, by: AuthContext) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw notFound();
    for (const code of Object.keys(overrides)) {
      if (!(code in PERMISSIONS)) {
        throw new AppError(
          'UNKNOWN_PERMISSION',
          `Unknown permission ${code}.`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }
    await this.prisma.$transaction(async (tx) => {
      const before = [...(await this.permissions.effective(id, tx))].sort();
      for (const [permissionCode, granted] of Object.entries(overrides)) {
        const key = { userId_permissionCode: { userId: id, permissionCode } };
        if (granted === null)
          await tx.userPermission.deleteMany({ where: { userId: id, permissionCode } });
        else
          await tx.userPermission.upsert({
            where: key,
            update: { granted },
            create: { userId: id, permissionCode, granted },
          });
      }
      await this.assertOwnerKeepsSettings(id, tx);
      const after = [...(await this.permissions.effective(id, tx))].sort();
      await this.log(
        by,
        'PERMISSIONS_CHANGED',
        id,
        {
          added: after.filter((c) => !before.includes(c)),
          removed: before.filter((c) => !after.includes(c)),
        },
        tx,
      );
    });
  }

  private async assertNotLastOwner(id: string, what: string) {
    const others = await this.prisma.user.count({
      where: { id: { not: id }, isActive: true, role: { name: 'Owner' } },
    });
    if (others === 0) {
      throw new AppError(
        'LAST_OWNER',
        `You cannot ${what} the last active Owner.`,
        HttpStatus.CONFLICT,
      );
    }
  }

  private async assertOwnerKeepsSettings(id: string, tx: Tx) {
    const user = await tx.user.findUniqueOrThrow({ where: { id }, include: { role: true } });
    if (user.role.name !== 'Owner') return;
    const effective = await this.permissions.effective(id, tx);
    for (const code of OWNER_KEEPS) {
      if (!effective.has(code)) {
        throw new AppError(
          'OWNER_KEEPS_SETTINGS',
          'The Owner always keeps the right to manage settings and users.',
          HttpStatus.CONFLICT,
        );
      }
    }
  }

  private async assertApprover(id: string, tx: Tx = this.prisma) {
    if (!(await this.permissions.effective(id, tx)).has('APPROVE_DISCOUNT')) {
      throw new AppError(
        'NOT_AN_APPROVER',
        'Only people who can approve discounts have an approval PIN.',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private log(
    by: AuthContext,
    action: string,
    userId: string,
    details: Record<string, unknown> | undefined,
    tx: Tx,
  ) {
    return this.activity.log(
      {
        action,
        userId: by.userId,
        workstationId: by.workstationId,
        entityType: 'User',
        entityId: userId,
        ...(details ? { details: details as never } : {}),
      },
      tx,
    );
  }
}
