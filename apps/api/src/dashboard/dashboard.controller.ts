import { Controller, Get } from '@nestjs/common';
import { changePct, round2, sharePct, sum, addDays, monthOf, weekOf } from '@hcf/core';
import { RequirePermission, SignedIn } from '../auth/access.js';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { RestockService } from '../inventory/restock.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { periodLabel, utcRange } from '../reports/period.js';
import { ReportsService } from '../reports/reports.service.js';
import { invoiceOwing } from '../sales/customers.service.js';
import { DeliveriesService } from '../sales/deliveries.service.js';
import { FinanceService } from '../sales/finance.service.js';
import { TasksService } from '../tasks/tasks.service.js';
import { BackupStatusService } from '../backup/backup-status.service.js';
import { LIVE } from '../sales/invoice-version.js';

const STATUS: Record<string, string> = {
  ISSUED: 'Issued',
  PARTIALLY_FULFILLED: 'Partly delivered',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

/**
 * Dashboards (SRS 12). Sales figures are after returns (calculations.md §17), from the same report
 * code as the Weekly report, so the dashboard and the reports always agree.
 */
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly restock: RestockService,
    private readonly reports: ReportsService,
    private readonly tasks: TasksService,
    private readonly backup: BackupStatusService,
    private readonly finance: FinanceService,
    private readonly deliveries: DeliveriesService,
  ) {}

  private async owed() {
    const open = await this.prisma.invoice.findMany({
      where: { status: { not: 'CANCELLED' } },
      select: { total: true, amountPaid: true, amountCredited: true },
    });
    const owing = open.map(invoiceOwing).filter((o) => !o.isZero());
    return {
      customersOwe: round2(sum(owing)).toFixed(2),
      openBalances: owing.length,
    };
  }

  /** Cashier / Manager dashboard: today's sales, payments, recent invoices, low stock, my tasks. */
  @SignedIn()
  @Get()
  async summary(@Auth() auth: AuthContext) {
    const today = await this.reports.today();
    const tz = await this.reports.timeZone();
    const lastWeek = addDays(today, -7);
    const [day, before, owed, customers, products, lowStock, recent, waiting, mine] =
      await Promise.all([
        this.reports.summaryOf({ from: today, to: today }),
        this.reports.summaryOf({ from: lastWeek, to: lastWeek }),
        this.owed(),
        this.prisma.customer.count({ where: { isActive: true } }),
        this.prisma.product.count({ where: { isActive: true } }),
        this.lowStock(),
        this.prisma.invoice.findMany({
          orderBy: { number: 'desc' },
          take: 5,
          include: { customer: { select: { firstName: true, lastName: true } } },
        }),
        this.prisma.delivery.count({
          where: {
            status: { notIn: ['DONE', 'CANCELLED'] },
            invoice: { issuedAt: utcRange({ from: today, to: today }, tz) },
          },
        }),
        this.tasks.list('mine', auth),
      ]);
    const t = day.totals;
    return {
      today,
      salesToday: t.sales,
      changePct: changePct(t.sales, before.totals.sales)?.toFixed(0) ?? null,
      invoicesToday: t.invoices,
      waitingForDelivery: waiting,
      paymentsToday: t.payments,
      paymentsTotal: t.paymentsTotal,
      ...owed,
      customers,
      products,
      lowStock,
      recentInvoices: recent.map((i) => ({
        id: i.id,
        number: i.number,
        customer: [i.customer.firstName, i.customer.lastName].filter(Boolean).join(' '),
        total: i.total.toFixed(2),
        paid: i.amountPaid.toFixed(2),
        balance: i.status === 'CANCELLED' ? '0.00' : invoiceOwing(i).toFixed(2),
        status: STATUS[i.status] ?? i.status,
      })),
      myTasks: mine.rows.slice(0, 5),
      openTasks: mine.rows.length,
    };
  }

  /** The Deliveries box (owner 2026-12-16): only for those who manage deliveries. */
  @RequirePermission('DELIVERY_MANAGE')
  @Get('deliveries')
  async deliveriesBoard() {
    return this.deliveries.board(await this.reports.today());
  }

  private lowStock() {
    return this.prisma.$queryRaw<
      { product: string; variant: string; code: string; available: number }[]
    >`
      SELECT p.name AS product, v.name AS variant, s.code,
             (coalesce(sum(l."onHand"), 0)
              - coalesce((SELECT sum(r.quantity) FROM "StockReservation" r
                          WHERE r."skuId" = s.id AND r.status = 'ACTIVE'), 0))::int AS available
      FROM "Sku" s
      JOIN "Product" p ON p.id = s."productId"
      JOIN "Variant" v ON v.id = s."variantId"
      LEFT JOIN "StockLevel" l ON l."skuId" = s.id
      WHERE s."isActive" AND p."isActive"
      GROUP BY s.id, p.name, v.name, s.code, s."lowStockLevel"
      HAVING (coalesce(sum(l."onHand"), 0)
              - coalesce((SELECT sum(r.quantity) FROM "StockReservation" r
                          WHERE r."skuId" = s.id AND r.status = 'ACTIVE'), 0)) <= s."lowStockLevel"
      ORDER BY available, p.name LIMIT 8`;
  }

  /** Owner dashboard (cost & profit permission): profit, net profit this month, team, alerts. */
  @RequirePermission('SEE_COST_PROFIT')
  @Get('owner')
  async owner(@Auth() auth: AuthContext) {
    const today = await this.reports.today();
    const tz = await this.reports.timeZone();
    const lastWeek = addDays(today, -7);
    const month = { ...monthOf(today), to: today };
    const week = weekOf(today);
    const [day, before, owed, net, weekly, stock, restock, approvals, damaged, backup, finance] =
      await Promise.all([
        this.reports.summaryOf({ from: today, to: today }, { profit: true }),
        this.reports.summaryOf({ from: lastWeek, to: lastWeek }),
        this.owed(),
        this.reports.netProfitOf(month),
        this.reports.sales(week, { userId: auth.userId, ownOnly: false, seeProfit: false }),
        this.prisma.$queryRaw<{ value: string }[]>`
          SELECT coalesce(sum(l."onHand" * s."avgCost"), 0)::numeric(14,2)::text AS value
          FROM "StockLevel" l JOIN "Sku" s ON s.id = l."skuId"`,
        // The Re-stock card links to Inventory → Re-stock, which needs STOCK_MANAGE.
        auth.permissions.has('STOCK_MANAGE') ? this.restock.list(auth) : null,
        this.prisma.invoiceLine.findMany({
          where: {
            ...LIVE,
            approvedById: { not: null },
            invoice: { issuedAt: utcRange({ from: today, to: today }, tz) },
          },
          include: {
            approvedBy: { select: { fullName: true } },
            invoice: { select: { number: true } },
          },
          orderBy: { invoice: { number: 'asc' } },
        }),
        this.prisma.damagedItem.aggregate({
          where: { decision: null, closedAt: null },
          _sum: { quantity: true },
        }),
        this.backup.status(),
        this.finance.openTotal(),
      ]);
    const t = day.totals;
    const gross = day.profit!;
    const attention: { level: 'ok' | 'warn' | 'danger'; text: string; link?: string }[] = [
      ...backup.alerts,
      ...approvals.map((l) => ({
        level: 'warn' as const,
        text: `Discount approved by ${l.approvedBy!.fullName} on invoice #${l.invoice.number}${
          l.discountType === 'PERCENT' && l.discountValue
            ? ` (${Number(l.discountValue.toFixed(2))}% off)`
            : ''
        }.`,
        link: '/sales',
      })),
    ];
    const damagedQty = damaged._sum.quantity ?? 0;
    if (damagedQty > 0)
      attention.push({
        level: 'warn',
        text: `${damagedQty} item${damagedQty === 1 ? '' : 's'} in Damaged stock waiting for your decision.`,
        link: '/inventory/damaged',
      });
    return {
      today,
      salesToday: t.sales,
      changePct: changePct(t.sales, before.totals.sales)?.toFixed(0) ?? null,
      grossProfitToday: gross.grossProfit,
      costToday: gross.costOfGoodsSold,
      marginPct: sharePct(gross.grossProfit, t.sales)?.toFixed(1) ?? null,
      ...owed,
      netProfitMonth: net.netProfit,
      monthLabel: periodLabel(month),
      week: {
        label: periodLabel(week),
        days: weekly.days.map((d) => ({ day: d.day, label: d.label, sales: d.sales })),
      },
      attention,
      team: day.employees,
      stockValueAtCost: stock[0]?.value ?? '0.00',
      /** Card "Finance to collect" (client 2026-12-11). */
      financeToCollect: finance,
      ...(restock ? { restockNeeded: restock.count } : {}),
    };
  }
}
