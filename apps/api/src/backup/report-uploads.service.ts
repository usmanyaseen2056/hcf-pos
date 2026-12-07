/**
 * The report files for the Owner's Google Drive (Phase 10, SRS 12 and 18): every hour while the
 * main PC is on and once at closing it makes, as PDF and Excel,
 *   Reports/Daily/2026-12-03 Daily sales            (today)
 *   Reports/Weekly/2026-11-30 to 2026-12-06 Weekly sales
 *   Reports/Monthly/2026-12 Monthly report, 2026-12 Expenses & net profit
 *   Re-stock/2026-12-03 Re-stock list               (once a day: first run of the day + closing)
 * Each file says when it was made. The same name is the same Drive file: it is replaced, never
 * copied. Made with the Owner's view (cost and profit), because only the Owner's Drive gets them.
 */
import { Injectable } from '@nestjs/common';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AuthContext } from '../auth/auth-context.js';
import { Clock } from '../common/clock.js';
import { localParts } from '../common/shop-time.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RestockService } from '../inventory/restock.service.js';
import { monthOf, weekOf } from '../reports/period.js';
import { ReportFilesService, type ReportRequest } from '../reports/report-files.service.js';
import type { ReportDoc } from '../reports/report-document.js';
import { ReportsService } from '../reports/reports.service.js';
import { PERMISSIONS, type PermissionCode } from '../seed/base.js';
import { DRIVE_ROOT, DriveService } from './drive.service.js';
import { BackupService } from './backup.service.js';

const PDF = 'application/pdf';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const BY = 'by the main PC (automatic upload)';

@Injectable()
export class ReportUploadsService {
  /** Shop day of the last Re-stock upload (once a day). */
  private restockDay: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly files: ReportFilesService,
    private readonly restock: RestockService,
    private readonly drive: DriveService,
    private readonly backup: BackupService,
    private readonly clock: Clock,
  ) {}

  /** The Owner's view, for files only the Owner's Drive receives. */
  private async ownerView(): Promise<AuthContext> {
    const owner = await this.prisma.user.findFirst({
      where: { role: { name: 'Owner' }, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    return {
      sessionId: 'automatic-upload',
      userId: owner?.id ?? '00000000-0000-0000-0000-000000000000',
      fullName: 'Main PC',
      roleName: 'Owner',
      workstationId: null,
      workstationName: null,
      permissions: new Set(Object.keys(PERMISSIONS) as PermissionCode[]),
      locked: false,
      mustChangePassword: false,
    };
  }

  /** Make the files and put them in the upload queue. Returns the Drive paths queued. */
  async queueAll(reason: 'hourly' | 'closing' | 'now'): Promise<string[]> {
    if (!(await this.drive.isConnected())) return [];
    const tz = await this.reports.timeZone();
    const today = await this.reports.today();
    const week = weekOf(today);
    const month = monthOf(today);
    const ym = today.slice(0, 7);
    const auth = await this.ownerView();
    const viewer = { userId: auth.userId, ownOnly: false, seeProfit: true };
    const wanted: { path: string; req: ReportRequest }[] = [
      {
        path: `Reports/Daily/${today} Daily sales`,
        req: { kind: 'sales', period: { from: today, to: today }, title: 'Daily sales' },
      },
      {
        path: `Reports/Weekly/${week.from} to ${week.to} Weekly sales`,
        req: { kind: 'sales', period: week, title: 'Weekly sales' },
      },
      { path: `Reports/Monthly/${ym} Monthly report`, req: { kind: 'monthly', month: ym } },
      {
        path: `Reports/Monthly/${ym} Expenses & net profit`,
        req: { kind: 'profit', period: month },
      },
    ];
    const docs: { path: string; doc: ReportDoc }[] = [];
    for (const w of wanted)
      docs.push({ path: w.path, doc: await this.files.doc(w.req, viewer, BY) });
    if (reason !== 'hourly' || this.restockDay !== today) {
      docs.push({ path: `Re-stock/${today} Re-stock list`, doc: await this.restockDoc(auth) });
      this.restockDay = today;
    }

    const stamp = (() => {
      const p = localParts(this.clock.now(), tz);
      return `${p.year}${String(p.month).padStart(2, '0')}${String(p.day).padStart(2, '0')}-${String(p.hour).padStart(2, '0')}${String(p.minute).padStart(2, '0')}${String(p.second).padStart(2, '0')}`;
    })();
    const dir = join(this.backup.dir, 'uploads');
    await mkdir(dir, { recursive: true });
    const queued: string[] = [];
    for (const [i, d] of docs.entries()) {
      const f = this.files.render(d.doc);
      for (const [ext, mime, bytes] of [
        ['pdf', PDF, await f.pdf()],
        ['xlsx', XLSX, await f.xlsx()],
      ] as const) {
        const local = join(dir, `${stamp}-${i}.${ext}`);
        await writeFile(local, bytes);
        const path = `${DRIVE_ROOT}/${d.path}.${ext}`;
        await this.drive.enqueue({ path, localFile: local, mimeType: mime, deleteAfter: true });
        queued.push(path);
      }
    }
    return queued;
  }

  /** Inventory → Re-stock as a report: grouped by supplier, with the suggested quantities. */
  private async restockDoc(auth: AuthContext): Promise<ReportDoc> {
    const r = await this.restock.list(auth);
    return {
      title: 'Re-stock list',
      period: `${r.count} item${r.count === 1 ? '' : 's'} to order`,
      made: await this.files.made(BY),
      ownerOnly: true,
      kpis: [{ label: 'Items to order', value: r.count }],
      sections: r.groups.map((g) => ({
        title: `Supplier: ${g.supplier ?? 'No supplier'}`,
        columns: [
          { label: 'SKU' },
          { label: 'Item' },
          { label: 'Available', num: true },
          { label: 'Sold last 30 days', num: true },
          { label: 'On order', num: true },
          { label: 'Order qty', num: true },
          { label: 'Last purchase cost', num: true },
          { label: 'Note' },
        ],
        rows: g.lines.map((l) => [
          l.code,
          [l.product, l.piece, l.variant].filter(Boolean).join(' · '),
          l.available,
          l.soldLast30Days,
          l.onOrder,
          l.suggested,
          l.lastCost ? { money: l.lastCost } : null,
          l.blocked.join('; '),
        ]),
      })),
      notes: [
        'Order quantities are the suggestions; change them on Inventory → Re-stock before ordering.',
      ],
    };
  }
}
