/**
 * Finance (client 2026-12-11, calculations §19): finance companies (Settings → Finance companies)
 * and the money the shop still has to collect from them. A FINANCE payment counts as paid on the
 * invoice at once; it stays "to collect" until someone marks the date the company paid the shop.
 * Companies are deactivated, never deleted; nothing here deletes a record.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { round2, sum } from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { DEFAULT_TIME_ZONE, shopDate } from '../common/shop-time.js';
import { runInTransaction } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { customerName } from './customers.service.js';

const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

export const FinanceCompanySchema = z.object({
  name: z.string().trim().min(1, 'Write the company name').max(80),
  phone: optional(30),
  notes: optional(300),
  isActive: z.boolean().default(true),
});

export const FinanceReceivedSchema = z.object({
  /** The day the finance company paid the shop (shop date). */
  receivedOn: z.iso.date({ message: 'Choose the date the money came in' }),
});

const refuse = (code: string, message: string) => new AppError(code, message, HttpStatus.CONFLICT);

@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly clock: Clock,
  ) {}

  /** All companies (Settings); `activeOnly` for the payment screen. */
  async companies(activeOnly: boolean) {
    const rows = await this.prisma.financeCompany.findMany({
      where: activeOnly ? { isActive: true } : {},
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      notes: c.notes,
      isActive: c.isActive,
    }));
  }

  async saveCompany(
    id: string | null,
    input: z.output<typeof FinanceCompanySchema>,
    by: AuthContext,
  ) {
    return runInTransaction(this.prisma, async (tx) => {
      const same = await tx.financeCompany.findFirst({
        where: {
          name: { equals: input.name, mode: 'insensitive' },
          ...(id ? { id: { not: id } } : {}),
        },
      });
      if (same) throw refuse('DUPLICATE_NAME', `"${same.name}" is already in the list.`);
      const before = id ? await tx.financeCompany.findUnique({ where: { id } }) : null;
      if (id && !before)
        throw new AppError('NOT_FOUND', 'Finance company not found.', HttpStatus.NOT_FOUND);
      const company = before
        ? await tx.financeCompany.update({ where: { id: before.id }, data: input })
        : await tx.financeCompany.create({ data: input });
      await this.activity.log(
        {
          action: before ? 'FINANCE_COMPANY_CHANGED' : 'FINANCE_COMPANY_ADDED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'FinanceCompany',
          entityId: company.id,
          details: {
            name: company.name,
            ...(before && before.isActive !== company.isActive ? { active: company.isActive } : {}),
          },
        },
        tx,
      );
      return { id: company.id };
    });
  }

  /** "Finance to collect": open (not received) or received, newest first. */
  async toCollect(show: 'OPEN' | 'RECEIVED') {
    const rows = await this.prisma.payment.findMany({
      where: {
        method: 'FINANCE',
        status: 'CONFIRMED',
        financeReceivedAt: show === 'OPEN' ? null : { not: null },
      },
      include: {
        customer: true,
        financeCompany: true,
        financeReceivedBy: { select: { fullName: true } },
      },
      orderBy: show === 'OPEN' ? { receivedAt: 'asc' } : { financeReceivedAt: 'desc' },
      take: show === 'OPEN' ? undefined : 500,
    });
    const invoiceIds = [...new Set(rows.flatMap((r) => (r.forInvoiceId ? [r.forInvoiceId] : [])))];
    const invoices = await this.prisma.invoice.findMany({
      where: { id: { in: invoiceIds } },
      select: { id: true, number: true },
    });
    const numberOf = new Map(invoices.map((i) => [i.id, i.number]));
    const list = rows.map((p) => ({
      id: p.id,
      receipt: `R-${p.number}`,
      date: p.receivedAt.toISOString(),
      company: p.financeCompany?.name ?? '',
      invoice: p.forInvoiceId
        ? { id: p.forInvoiceId, label: `#${numberOf.get(p.forInvoiceId) ?? ''}` }
        : null,
      customer: { id: p.customerId, name: customerName(p.customer) },
      amount: p.amount.toFixed(2),
      reference: p.reference,
      receivedOn: p.financeReceivedAt?.toISOString().slice(0, 10) ?? null,
      receivedBy: p.financeReceivedBy?.fullName ?? null,
    }));
    return {
      rows: list,
      total: round2(sum(list.map((r) => r.amount))).toFixed(2),
    };
  }

  /** Open finance money: the Owner dashboard card. */
  async openTotal() {
    const r = await this.prisma.payment.aggregate({
      where: { method: 'FINANCE', status: 'CONFIRMED', financeReceivedAt: null },
      _sum: { amount: true },
      _count: true,
    });
    return { total: (r._sum.amount ?? 0).toFixed(2), count: r._count };
  }

  /** "Mark received": the finance company paid the shop on this date. */
  async markReceived(
    paymentId: string,
    input: z.output<typeof FinanceReceivedSchema>,
    by: AuthContext,
  ) {
    return runInTransaction(this.prisma, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${paymentId}::uuid FOR UPDATE`;
      const p = await tx.payment.findUnique({
        where: { id: paymentId },
        include: { financeCompany: true },
      });
      if (!p || p.method !== 'FINANCE')
        throw new AppError('NOT_FOUND', 'Finance payment not found.', HttpStatus.NOT_FOUND);
      if (p.financeReceivedAt)
        throw refuse(
          'ALREADY_RECEIVED',
          `Already marked received on ${p.financeReceivedAt.toISOString().slice(0, 10)}.`,
        );
      const settings = await tx.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
      const today = shopDate(this.clock.now(), settings.timeZone || DEFAULT_TIME_ZONE);
      if (input.receivedOn > today) throw refuse('BAD_DATE', 'The date cannot be in the future.');
      if (input.receivedOn < p.receivedAt.toISOString().slice(0, 10))
        throw refuse('BAD_DATE', 'The date cannot be before the sale’s finance payment.');
      await tx.payment.update({
        where: { id: p.id },
        data: {
          financeReceivedAt: new Date(`${input.receivedOn}T00:00:00Z`),
          financeReceivedById: by.userId,
        },
      });
      await this.activity.log(
        {
          action: 'FINANCE_RECEIVED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Payment',
          entityId: p.id,
          details: {
            receipt: `R-${p.number}`,
            company: p.financeCompany?.name ?? '',
            amount: p.amount.toFixed(2),
            receivedOn: input.receivedOn,
          },
        },
        tx,
      );
      return { ok: true };
    });
  }
}
