import { Injectable } from '@nestjs/common';
import type { Tx } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PERMISSIONS, type PermissionCode } from '../seed/base.js';

/** Effective permissions = the role template, plus the person's own grants, minus their removals. */
@Injectable()
export class PermissionsService {
  constructor(private readonly prisma: PrismaService) {}

  async effective(userId: string, tx: Tx = this.prisma): Promise<Set<PermissionCode>> {
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      include: { role: { include: { permissions: true } }, permissions: true },
    });
    const codes = new Set<PermissionCode>();
    for (const p of user.role.permissions) codes.add(p.permissionCode as PermissionCode);
    for (const o of user.permissions) {
      if (o.granted) codes.add(o.permissionCode as PermissionCode);
      else codes.delete(o.permissionCode as PermissionCode);
    }
    // Only codes the API knows about.
    for (const code of codes) if (!(code in PERMISSIONS)) codes.delete(code);
    return codes;
  }
}
