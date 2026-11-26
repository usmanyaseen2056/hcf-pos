import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { Tx } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface ActivityEntry {
  action: string;
  userId?: string | null;
  workstationId?: string | null;
  entityType?: string;
  entityId?: string;
  /** Never put a password, PIN or session key in here. */
  details?: Prisma.InputJsonValue;
}

/** Writes the append-only activity log (CLAUDE.md rule 11). */
@Injectable()
export class ActivityService {
  constructor(private readonly prisma: PrismaService) {}

  async log(entry: ActivityEntry, tx: Tx = this.prisma): Promise<void> {
    await tx.activityLog.create({
      data: {
        action: entry.action,
        userId: entry.userId ?? null,
        workstationId: entry.workstationId ?? null,
        entityType: entry.entityType ?? null,
        entityId: entry.entityId ?? null,
        ...(entry.details === undefined ? {} : { details: entry.details }),
      },
    });
  }
}

/** Compare values as text: numbers, strings, booleans, dates (Decimals print as their amount). */
function asText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object')
    return value.toString === Object.prototype.toString
      ? JSON.stringify(value)
      : (value as { toString(): string }).toString();
  return JSON.stringify(value).replace(/^"|"$/g, '');
}

/** Before → after for the fields that changed, e.g. { gstNumber: ['[GST number]', '123…'] }. */
export function changedFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, [unknown, unknown]> {
  const changes: Record<string, [unknown, unknown]> = {};
  for (const [key, value] of Object.entries(after)) {
    if (value === undefined) continue;
    const old = before[key];
    const a = asText(old);
    const b = asText(value);
    if (a !== b) changes[key] = [old ?? null, value];
  }
  return changes;
}
