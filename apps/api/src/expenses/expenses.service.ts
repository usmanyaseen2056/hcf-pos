/**
 * Expenses (SRS 8; calculations.md §14, §17). Owner decisions 2026-12-03:
 *  - "GST included" pre-fills GST = amount × rate / (100 + rate); staff may change it to match the
 *    receipt (0 ≤ GST ≤ amount);
 *  - expenses are never deleted: only the Owner (Settings permission) voids one, with a reason;
 *  - people without "All reports" see only the expenses they added.
 * Delivery payments are added by the delivery screen (Phase 06) and show here too.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { expenseNet, gstIncluded, money, round2, sum, taxRateOn } from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import { readAsset, saveAsset } from '../assets/asset-store.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { DEFAULT_TIME_ZONE, shopDate } from '../common/shop-time.js';
import { AppConfigService } from '../config.service.js';
import { runInTransaction } from '../db/transaction.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { dateRange, monthOf, parsePeriod, periodLabel } from '../reports/period.js';

const amount = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Use an amount like 27.35');

export const ExpenseSchema = z.object({
  date: z.iso.date('Choose the date.'),
  categoryId: z.uuid('Choose a category.'),
  amountTotal: amount,
  gstAmount: amount.default('0'),
  paidWith: z.enum(['CARD', 'ETRANSFER', 'CASH']),
  note: z
    .string()
    .trim()
    .max(500)
    .nullish()
    .transform((v) => v || null),
  /** "#184", "184" (invoice) or "DN-71" (delivery note → its invoice). */
  link: z
    .string()
    .trim()
    .max(20)
    .nullish()
    .transform((v) => v || null),
});
export type ExpenseInput = z.output<typeof ExpenseSchema>;

export const VoidSchema = z.object({
  reason: z.string().trim().min(3, 'Write why this expense is voided.').max(300),
});

export const CategorySchema = z.object({
  name: z.string().trim().min(2, 'Write the category name.').max(60),
  isActive: z.boolean().default(true),
});

export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
const DELIVERY = 'Delivery payment';

const refuse = (code: string, message: string, status = HttpStatus.BAD_REQUEST) =>
  new AppError(code, message, status);

/** PNG or JPG by its real contents (a phone photo of the receipt). */
export function checkReceipt(bytes: Buffer) {
  if (bytes.length === 0) throw refuse('RECEIPT_NOT_ALLOWED', 'The file is empty.');
  if (bytes.length > MAX_RECEIPT_BYTES)
    throw refuse('RECEIPT_NOT_ALLOWED', 'The photo must be 5 MB or smaller.');
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return { mimeType: 'image/png', extension: 'png' };
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  throw refuse('RECEIPT_NOT_ALLOWED', 'Please upload a photo (JPG or PNG).');
}

const day = (d: Date) => d.toISOString().slice(0, 10);

@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly activity: ActivityService,
    private readonly config: AppConfigService,
  ) {}

  private async settings() {
    const s = await this.prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
    return { tz: s.timeZone || DEFAULT_TIME_ZONE };
  }

  private async rateOn(date: string): Promise<string> {
    const rates = await this.prisma.taxRate.findMany({ where: { code: 'GST' } });
    return taxRateOn(
      rates.map((r) => ({
        ratePct: r.ratePct.toString(),
        effectiveFrom: day(r.effectiveFrom),
        effectiveTo: r.effectiveTo ? day(r.effectiveTo) : null,
      })),
      date,
    ).toString();
  }

  /** What the Add expense form needs: categories, today, today's GST rate. */
  async form() {
    const { tz } = await this.settings();
    const today = shopDate(this.clock.now(), tz);
    const categories = await this.prisma.expenseCategory.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    });
    return {
      today,
      taxRatePct: await this.rateOn(today),
      categories: categories.map((c) => ({ id: c.id, name: c.name, isSystem: c.isSystem })),
    };
  }

  /** The GST in an amount that includes GST, at the rate of that date (the form's pre-fill). */
  async gstFor(amountTotal: string, date: string) {
    return { gst: gstIncluded(amountTotal, await this.rateOn(date)).toFixed(2) };
  }

  /** Expenses of a period (default this month) with totals per category; void ones shown, not counted. */
  async list(query: { from?: string; to?: string }, viewer: AuthContext) {
    const { tz } = await this.settings();
    const period = parsePeriod(query, monthOf(shopDate(this.clock.now(), tz)));
    const all = viewer.permissions.has('REPORTS_ALL');
    const rows = await this.prisma.expense.findMany({
      where: { date: dateRange(period), ...(all ? {} : { createdById: viewer.userId }) },
      include: {
        category: true,
        invoice: { select: { id: true, number: true } },
        delivery: { select: { number: true } },
        createdBy: { select: { fullName: true } },
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 5000,
    });
    const live = rows.filter((e) => !e.voidedAt);
    const byCategory = new Map<string, { total: ReturnType<typeof money>; count: number }>();
    for (const e of live) {
      const c = byCategory.get(e.category.name) ?? { total: money('0'), count: 0 };
      c.total = c.total.plus(e.amountTotal.toFixed(2));
      c.count += 1;
      byCategory.set(e.category.name, c);
    }
    return {
      period: { ...period, label: periodLabel(period) },
      onlyMine: !all,
      canVoid: viewer.permissions.has('SETTINGS_MANAGE'),
      totals: {
        count: live.length,
        total: round2(sum(live.map((e) => e.amountTotal.toFixed(2)))).toFixed(2),
        gst: round2(sum(live.map((e) => e.gstAmount.toFixed(2)))).toFixed(2),
        byCategory: [...byCategory.entries()]
          .map(([category, c]) => ({ category, total: round2(c.total).toFixed(2), count: c.count }))
          .sort((a, b) => money(b.total).comparedTo(a.total)),
      },
      rows: rows.map((e) => ({
        id: e.id,
        date: day(e.date),
        category: e.category.name,
        amount: e.amountTotal.toFixed(2),
        gst: e.gstAmount.toFixed(2),
        paidWith: e.paidWith,
        note: e.note,
        invoice: e.invoice ? { id: e.invoice.id, number: e.invoice.number } : null,
        delivery: e.delivery ? `DN-${e.delivery.number}` : null,
        by: e.createdBy.fullName,
        hasReceipt: !!e.receiptAssetId,
        voided: !!e.voidedAt,
        voidReason: e.voidReason,
      })),
    };
  }

  /** "#184" / "184" → invoice 184; "DN-71" → the invoice of delivery note 71. */
  private async resolveLink(link: string | null): Promise<string | null> {
    if (!link) return null;
    const dn = /^DN-?\s*(\d{1,9})$/i.exec(link);
    if (dn) {
      const d = await this.prisma.delivery.findUnique({ where: { number: Number(dn[1]) } });
      if (!d) throw refuse('LINK_NOT_FOUND', `There is no delivery note ${link}.`);
      return d.invoiceId;
    }
    const inv = /^#?\s*(\d{1,9})$/.exec(link);
    if (!inv)
      throw refuse(
        'LINK_NOT_FOUND',
        'Write an invoice number (like #184) or a delivery note (DN-71).',
      );
    const i = await this.prisma.invoice.findUnique({ where: { number: Number(inv[1]) } });
    if (!i) throw refuse('LINK_NOT_FOUND', `There is no invoice #${inv[1]}.`);
    return i.id;
  }

  async create(input: ExpenseInput, by: AuthContext) {
    const { tz } = await this.settings();
    const today = shopDate(this.clock.now(), tz);
    if (input.date > today)
      throw refuse('EXPENSE_DATE', 'An expense cannot be dated in the future.');
    const category = await this.prisma.expenseCategory.findUnique({
      where: { id: input.categoryId },
    });
    if (!category || !category.isActive) throw refuse('CATEGORY', 'Choose a category.');
    // §17: amount > 0, 0 ≤ GST ≤ amount (refused with a clear message otherwise).
    expenseNet(input.amountTotal, input.gstAmount);
    const invoiceId = await this.resolveLink(input.link);
    return runInTransaction(this.prisma, async (tx) => {
      const e = await tx.expense.create({
        data: {
          date: new Date(`${input.date}T00:00:00Z`),
          categoryId: category.id,
          amountTotal: round2(input.amountTotal).toFixed(2),
          gstAmount: round2(input.gstAmount).toFixed(2),
          paidWith: input.paidWith,
          note: input.note,
          invoiceId,
          createdById: by.userId,
        },
      });
      await this.activity.log(
        {
          action: 'EXPENSE_ADDED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Expense',
          entityId: e.id,
          details: {
            category: category.name,
            amount: e.amountTotal.toFixed(2),
            gst: e.gstAmount.toFixed(2),
            date: input.date,
          },
        },
        tx,
      );
      return { id: e.id, amount: e.amountTotal.toFixed(2), gst: e.gstAmount.toFixed(2) };
    });
  }

  async void(id: string, reason: string, by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const e = await tx.expense.findUnique({ where: { id }, include: { category: true } });
      if (!e) throw refuse('NOT_FOUND', 'Expense not found.', HttpStatus.NOT_FOUND);
      if (e.voidedAt) throw refuse('ALREADY_VOID', 'This expense is already voided.');
      await tx.expense.update({
        where: { id },
        data: { voidedAt: this.clock.now(), voidReason: reason },
      });
      await this.activity.log(
        {
          action: 'EXPENSE_VOIDED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Expense',
          entityId: id,
          details: { category: e.category.name, amount: e.amountTotal.toFixed(2), reason },
        },
        tx,
      );
      return { voided: true };
    });
  }

  private async visible(id: string, viewer: AuthContext) {
    const e = await this.prisma.expense.findUnique({ where: { id }, include: { receipt: true } });
    if (!e || (!viewer.permissions.has('REPORTS_ALL') && e.createdById !== viewer.userId))
      throw refuse('NOT_FOUND', 'Expense not found.', HttpStatus.NOT_FOUND);
    return e;
  }

  /** Attach the receipt photo (once; a financial record's photo is not swapped later). */
  async attachReceipt(id: string, bytes: Buffer, by: AuthContext) {
    const e = await this.visible(id, by);
    if (e.receiptAssetId)
      throw refuse('RECEIPT_EXISTS', 'This expense already has a receipt photo.');
    if (e.voidedAt) throw refuse('ALREADY_VOID', 'This expense is voided.');
    const type = checkReceipt(bytes);
    await runInTransaction(this.prisma, async (tx) => {
      const asset = await saveAsset(tx, this.config.values.DATA_DIR, bytes, type, 'receipt');
      await tx.expense.update({ where: { id }, data: { receiptAssetId: asset.id } });
      await this.activity.log(
        {
          action: 'EXPENSE_RECEIPT_ADDED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Expense',
          entityId: id,
        },
        tx,
      );
    });
    return { saved: true };
  }

  async receipt(id: string, viewer: AuthContext) {
    const e = await this.visible(id, viewer);
    if (!e.receipt) throw refuse('NOT_FOUND', 'No receipt photo.', HttpStatus.NOT_FOUND);
    return {
      bytes: await readAsset(this.config.values.DATA_DIR, e.receipt.storagePath),
      mimeType: e.receipt.mimeType,
    };
  }

  // ── Categories (Owner) ────────────────────────────────────────────────
  async categories() {
    const rows = await this.prisma.expenseCategory.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { expenses: true } } },
    });
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      isSystem: c.isSystem,
      isActive: c.isActive,
      expenses: c._count.expenses,
    }));
  }

  async saveCategory(id: string | null, input: z.output<typeof CategorySchema>, by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const same = await tx.expenseCategory.findFirst({
        where: {
          name: { equals: input.name, mode: 'insensitive' },
          ...(id ? { NOT: { id } } : {}),
        },
      });
      if (same) throw refuse('CATEGORY_EXISTS', `There is already a category "${same.name}".`);
      let row;
      if (id) {
        const before = await tx.expenseCategory.findUnique({ where: { id } });
        if (!before) throw refuse('NOT_FOUND', 'Category not found.', HttpStatus.NOT_FOUND);
        if (before.isSystem && (before.name !== input.name || !input.isActive))
          throw refuse(
            'CATEGORY_SYSTEM',
            `"${DELIVERY}" is used by deliveries; it cannot be renamed or turned off.`,
          );
        row = await tx.expenseCategory.update({
          where: { id },
          data: { name: input.name, isActive: input.isActive },
        });
      } else {
        row = await tx.expenseCategory.create({
          data: { name: input.name, isActive: input.isActive },
        });
      }
      await this.activity.log(
        {
          action: id ? 'EXPENSE_CATEGORY_CHANGED' : 'EXPENSE_CATEGORY_ADDED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'ExpenseCategory',
          entityId: row.id,
          details: { name: row.name, isActive: row.isActive } satisfies Prisma.InputJsonValue,
        },
        tx,
      );
      return { id: row.id };
    });
  }
}
