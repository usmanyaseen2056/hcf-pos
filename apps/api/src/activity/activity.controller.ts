import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { RequirePermission } from '../auth/access.js';
import { zodDto } from '../common/zod-validation.pipe.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

class ActivityQuery extends zodDto(
  z.object({
    search: z.string().trim().max(100).optional(),
    userId: z.uuid().optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
  }),
) {}

const PAGE_SIZE = 50;

/** Activity log screen: read-only (the database refuses changes and deletes). */
@RequirePermission('SETTINGS_MANAGE')
@Controller('activity')
export class ActivityController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@Query() query: ActivityQuery) {
    const like = query.search ? `%${query.search.replace(/[%_\\]/g, '\\$&')}%` : null;
    const where = Prisma.sql`
      WHERE (${query.userId ?? null}::uuid IS NULL OR a."userId" = ${query.userId ?? null}::uuid)
        AND (${like}::text IS NULL
             OR a.action ILIKE ${like} OR a.details::text ILIKE ${like}
             OR a."entityId" ILIKE ${like} OR u."fullName" ILIKE ${like})`;
    const rows = await this.prisma.$queryRaw<
      {
        id: bigint;
        at: Date;
        action: string;
        details: unknown;
        entityType: string | null;
        entityId: string | null;
        user: string | null;
        workstation: string | null;
      }[]
    >`
      SELECT a.id, a.at, a.action, a.details, a."entityType", a."entityId",
             u."fullName" AS "user", w.name AS workstation
      FROM "ActivityLog" a
      LEFT JOIN "User" u ON u.id = a."userId"
      LEFT JOIN "Workstation" w ON w.id = a."workstationId"
      ${where}
      ORDER BY a.at DESC, a.id DESC
      LIMIT ${PAGE_SIZE + 1} OFFSET ${(query.page - 1) * PAGE_SIZE}`;
    return {
      page: query.page,
      hasMore: rows.length > PAGE_SIZE,
      entries: rows
        .slice(0, PAGE_SIZE)
        .map((r) => ({ ...r, id: r.id.toString(), at: r.at.toISOString() })),
    };
  }
}
