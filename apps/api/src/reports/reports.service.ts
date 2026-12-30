/**
 * Phase 09 reports (SRS 12; calculations.md §14, §17). Every total comes from @hcf/core sums and the
 * core profit / GST rules, so the reports always reconcile with each other:
 *   - days add up to the week, weeks to the month;
 *   - "Sales (before GST)" = invoices − credit notes = the net profit report's sales;
 *   - net profit = gross profit − expenses (net of GST);
 *   - net GST = collected − refunded − paid.
 * Who sees what (owner 2026-12-03): "All reports" → everything; "Reports of own sales" → the sales
 * and monthly reports of their own invoices, payments and refunds, never profit; profit figures also
 * need "See purchase cost and profit"; GST, customer balances and net profit need "All reports".
 */
import type { InvoiceVersion } from '../sales/invoice-version.js';
import { Injectable } from '@nestjs/common';
import {
  changePct,
  expenseNet,
  gstReport,
  money,
  profitReport,
  round2,
  sharePct,
  sum,
  DEFAULT_TIME_ZONE,
  shopDate,
  monthOf,
} from '@hcf/core';
import type { AuthContext } from '../auth/auth-context.js';
import { Clock } from '../common/clock.js';
import type { PaymentMethod } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { invoiceOwing } from '../sales/customers.service.js';
import {
  dateRange,
  dayLabel,
  eachDay,
  monthLabel,
  parseMonth,
  periodLabel,
  previousMonth,
  previousPeriod,
  shortMonth,
  shortRange,
  utcRange,
  weeksIn,
  type Period,
} from './period.js';
import {
  byMethod,
  loadSales,
  METHODS,
  profitRows,
  total,
  type CreditRow,
  type InvoiceRow,
  type SalesData,
} from './sales-data.js';

type Decimal = ReturnType<typeof money>;

const s2 = (d: Decimal) => d.toFixed(2);
const pct = (d: Decimal | null) => (d === null ? null : d.toFixed(0));
const pct1 = (d: Decimal | null) => (d === null ? null : d.toFixed(1));

export const METHOD_LABELS: Record<PaymentMethod, string> = {
  CARD: 'Card (debit / credit)',
  ETRANSFER: 'Interac e-Transfer',
  CASH: 'Cash',
  STORE_CREDIT: 'Store credit',
  FINANCE: 'Finance (to collect from the company)',
};

export interface Viewer {
  userId: string;
  /** Only their own sales ("Reports of own sales"). */
  ownOnly: boolean;
  /** May see cost and profit. */
  seeProfit: boolean;
}

/** Who is looking: all reports, or own sales only; profit only with both permissions. */
export function viewerOf(auth: AuthContext): Viewer {
  const all = auth.permissions.has('REPORTS_ALL');
  return {
    userId: auth.userId,
    ownOnly: !all,
    seeProfit: all && auth.permissions.has('SEE_COST_PROFIT'),
  };
}

/** The money summary of a set of invoices + credit notes + payments (one day, a week, a month). */
function summarise(data: SalesData) {
  const invoiced = total(data.invoices.map((i) => i.subtotal));
  const returnsSubtotal = total(data.creditNotes.map((n) => n.subtotal));
  const gst = total(data.invoices.map((i) => i.taxTotal)).minus(
    total(data.creditNotes.map((n) => n.taxTotal)),
  );
  const sales = invoiced.minus(returnsSubtotal);
  const payments = byMethod(data.payments);
  const refunds = byMethod(data.refunds);
  return {
    // §25: a revision's adjustment row is not an invoice of its own.
    invoices: data.invoices.filter((i) => !i.adjustment).length,
    invoiced,
    returnsCount: data.creditNotes.length,
    returnsSubtotal,
    returnsTotal: total(data.creditNotes.map((n) => n.total)),
    sales,
    gst,
    total: sales.plus(gst),
    discounts: total(data.invoices.map((i) => i.discountTotal)),
    payments,
    paymentsTotal: round2(sum(METHODS.map((m) => payments[m]))),
    cashRounding: total(data.payments.map((p) => p.cashRounding)),
    refunds,
    refundsTotal: round2(sum(METHODS.map((m) => refunds[m]))),
  };
}

type Summary = ReturnType<typeof summarise>;

const methodsOut = (m: Record<PaymentMethod, Decimal>) =>
  Object.fromEntries(METHODS.map((k) => [k, s2(m[k])])) as Record<PaymentMethod, string>;

function summaryOut(s: Summary) {
  return {
    invoices: s.invoices,
    invoiced: s2(s.invoiced),
    returnsCount: s.returnsCount,
    returnsSubtotal: s2(s.returnsSubtotal),
    returnsTotal: s2(s.returnsTotal),
    sales: s2(s.sales),
    gst: s2(s.gst),
    total: s2(s.total),
    averageInvoice: s.invoices ? s2(round2(s.invoiced.dividedBy(s.invoices))) : '0.00',
    discounts: s2(s.discounts),
    payments: methodsOut(s.payments),
    paymentsTotal: s2(s.paymentsTotal),
    cashRounding: s2(s.cashRounding),
    refunds: methodsOut(s.refunds),
    refundsTotal: s2(s.refundsTotal),
  };
}

/** Gross profit of invoices + credit notes (§14, without expenses). */
function gross(data: Pick<SalesData, 'invoices' | 'creditNotes'>) {
  const r = profitReport({
    ...profitRows(data),
    expenses: [],
  });
  return {
    costOfGoodsSold: s2(r.costOfGoodsSold),
    grossProfit: s2(r.grossProfit),
    marginPct: pct1(sharePct(r.grossProfit, r.salesBeforeGst)),
  };
}

const onDay = (data: SalesData, day: string): SalesData => ({
  invoices: data.invoices.filter((i) => i.day === day),
  creditNotes: data.creditNotes.filter((n) => n.day === day),
  payments: data.payments.filter((p) => p.day === day),
  refunds: data.refunds.filter((r) => r.day === day),
});

const within = (data: SalesData, p: Period): SalesData => ({
  invoices: data.invoices.filter((i) => i.day >= p.from && i.day <= p.to),
  creditNotes: data.creditNotes.filter((n) => n.day >= p.from && n.day <= p.to),
  payments: data.payments.filter((x) => x.day >= p.from && x.day <= p.to),
  refunds: data.refunds.filter((x) => x.day >= p.from && x.day <= p.to),
});

/** Per person who made the invoice: invoices, sales after their returns, discounts, returns. */
function byEmployee(data: SalesData) {
  const people = new Map<string, { name: string; invoices: InvoiceRow[]; returns: CreditRow[] }>();
  for (const i of data.invoices) {
    const p = people.get(i.createdById) ?? { name: i.createdBy, invoices: [], returns: [] };
    p.invoices.push(i);
    people.set(i.createdById, p);
  }
  for (const n of data.creditNotes) {
    const p = people.get(n.invoiceCreatedById);
    if (p) p.returns.push(n);
    else people.set(n.invoiceCreatedById, { name: '', invoices: [], returns: [n] });
  }
  return [...people.entries()]
    .map(([userId, p]) => ({
      userId,
      name: p.name,
      invoices: p.invoices.filter((i) => !i.adjustment).length,
      sales: s2(
        total(p.invoices.map((i) => i.subtotal)).minus(total(p.returns.map((n) => n.subtotal))),
      ),
      discounts: s2(total(p.invoices.map((i) => i.discountTotal))),
      returns: p.returns.length,
      returnsTotal: s2(total(p.returns.map((n) => n.total))),
    }))
    .sort((a, b) => money(b.sales).comparedTo(a.sales) || a.name.localeCompare(b.name));
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  async timeZone(): Promise<string> {
    const s = await this.prisma.businessSettings.findUnique({
      where: { id: 1 },
      select: { timeZone: true },
    });
    return s?.timeZone || DEFAULT_TIME_ZONE;
  }

  async today(): Promise<string> {
    return shopDate(this.clock.now(), await this.timeZone());
  }

  /** Names of users whose ids appear only through returns. */
  private async fillNames(rows: { userId: string; name: string }[]) {
    const missing = rows.filter((r) => !r.name).map((r) => r.userId);
    if (!missing.length) return;
    const users = await this.prisma.user.findMany({
      where: { id: { in: missing } },
      select: { id: true, fullName: true },
    });
    for (const r of rows) r.name ||= users.find((u) => u.id === r.userId)?.fullName ?? '';
  }

  /** Non-void expenses dated in the period (date-only column). */
  private expenses(p: Period) {
    return this.prisma.expense.findMany({
      where: { date: dateRange(p), voidedAt: null },
      include: { category: true },
    });
  }

  /**
   * Sales by day and employee for any period (Weekly report; a single day is the Daily report).
   * The day rows always add up to the totals.
   */
  async sales(period: Period, viewer: Viewer) {
    const tz = await this.timeZone();
    const own = viewer.ownOnly ? viewer.userId : undefined;
    const prev = previousPeriod(period);
    const [data, before, expenses] = await Promise.all([
      loadSales(this.prisma, period, tz, own),
      loadSales(this.prisma, prev, tz, own),
      viewer.ownOnly ? Promise.resolve([]) : this.expenses(period),
    ]);
    const s = summarise(data);
    const prevSales = summarise(before).sales;
    const employees = byEmployee(data);
    await this.fillNames(employees);
    return {
      period: { ...period, label: periodLabel(period) },
      ownOnly: viewer.ownOnly,
      totals: summaryOut(s),
      previous: { ...prev, sales: s2(prevSales), changePct: pct(changePct(s.sales, prevSales)) },
      ...(viewer.seeProfit ? { profit: gross(data) } : {}),
      deliveryPayments: viewer.ownOnly
        ? null
        : s2(
            total(
              expenses
                .filter((e) => e.category.name === 'Delivery payment')
                .map((e) => e.amountTotal.toFixed(2)),
            ),
          ),
      days: eachDay(period).map((day) => {
        const d = summarise(onDay(data, day));
        return {
          day,
          label: dayLabel(day),
          invoices: d.invoices,
          sales: s2(d.sales),
          gst: s2(d.gst),
          total: s2(d.total),
          payments: methodsOut(d.payments),
          paymentsTotal: s2(d.paymentsTotal),
        };
      }),
      employees,
    };
  }

  /** Monthly report: by week and category, top products, employees, payments, profit & loss. */
  async monthly(monthText: string | undefined, viewer: Viewer) {
    const tz = await this.timeZone();
    const today = shopDate(this.clock.now(), tz);
    const month = parseMonth(monthText, today);
    const prev = previousMonth(month);
    const own = viewer.ownOnly ? viewer.userId : undefined;
    const [data, before, expenses] = await Promise.all([
      loadSales(this.prisma, month, tz, own),
      loadSales(this.prisma, prev, tz, own),
      viewer.seeProfit ? this.expenses(month) : Promise.resolve([]),
    ]);
    const s = summarise(data);
    const prevSales = summarise(before).sales;

    // Sales by category: each piece's share of its line (allocatedAmount) minus returned amounts;
    // delivery charges are their own row, so the rows add up to the month's sales.
    const cats = new Map<string, Decimal>();
    const add = (k: string, v: Decimal) => cats.set(k, (cats.get(k) ?? money('0')).plus(v));
    for (const i of data.invoices) {
      for (const l of i.lines)
        for (const c of l.components) add(c.category, money(c.allocatedAmount));
      // Services (§20): what is left after a price taken off was shared over the products, so the
      // rows still add up to the month's sales.
      if (i.lines.some((l) => l.lineType === 'SERVICE')) {
        const pieces = sum(i.lines.flatMap((l) => l.components.map((c) => c.allocatedAmount)));
        add('Services', money(i.subtotal).minus(i.deliveryCharge).minus(pieces));
      }
      if (money(i.deliveryCharge).greaterThan(0)) add('Delivery charges', money(i.deliveryCharge));
    }
    for (const n of data.creditNotes)
      for (const l of n.lines) add(l.category ?? 'Delivery charges', money(l.amount).negated());

    const products = new Map<string, { units: number; sales: Decimal }>();
    for (const i of data.invoices)
      for (const l of i.lines) {
        // §25 adjustments: a line taken off counts negative, so a product can net to nothing.
        if (l.lineType === 'DELIVERY_CHARGE' || l.lineType === 'SERVICE') continue;
        const p = products.get(l.product) ?? { units: 0, sales: money('0') };
        p.units += l.quantity;
        p.sales = p.sales.plus(l.lineTotal);
        products.set(l.product, p);
      }

    const employees = byEmployee(data);
    await this.fillNames(employees);
    const profit = viewer.seeProfit
      ? (() => {
          const r = profitReport({
            ...profitRows(data),
            expenses: expenses.map((e) => ({
              amountTotal: e.amountTotal.toFixed(2),
              gstAmount: e.gstAmount.toFixed(2),
              voided: false,
            })),
          });
          return {
            sales: s2(r.salesBeforeGst),
            costOfGoodsSold: s2(r.costOfGoodsSold),
            grossProfit: s2(r.grossProfit),
            marginPct: pct1(sharePct(r.grossProfit, r.salesBeforeGst)),
            expenses: s2(r.expensesNet),
            netProfit: s2(r.netProfit),
          };
        })()
      : null;

    return {
      month: { ...month, label: monthLabel(month), value: month.from.slice(0, 7) },
      previous: {
        ...prev,
        label: monthLabel(prev),
        sales: s2(prevSales),
        changePct: pct(changePct(s.sales, prevSales)),
      },
      ownOnly: viewer.ownOnly,
      totals: summaryOut(s),
      weeks: weeksIn(month).map((w) => ({
        ...w,
        label: shortRange(w),
        sales: s2(summarise(within(data, w)).sales),
      })),
      categories: [...cats.entries()]
        .map(([category, v]) => ({ category, sales: s2(round2(v)) }))
        .sort((a, b) => money(b.sales).comparedTo(a.sales)),
      topProducts: [...products.entries()]
        .filter(([, p]) => p.units !== 0 || !p.sales.isZero())
        .map(([product, p]) => ({ product, units: p.units, sales: s2(round2(p.sales)) }))
        .sort((a, b) => money(b.sales).comparedTo(a.sales) || a.product.localeCompare(b.product))
        .slice(0, 10),
      employees,
      profit,
    };
  }

  /** A period in short, for the dashboards: totals, gross profit (if asked) and the team. */
  async summaryOf(period: Period, options: { ownUserId?: string; profit?: boolean } = {}) {
    const tz = await this.timeZone();
    const data = await loadSales(this.prisma, period, tz, options.ownUserId);
    const employees = byEmployee(data);
    await this.fillNames(employees);
    return {
      totals: summaryOut(summarise(data)),
      profit: options.profit ? gross(data) : null,
      employees,
      invoices: data.invoices,
    };
  }

  /** Net profit of a period (§14): for the Owner dashboard's "Net profit this month". */
  async netProfitOf(period: Period) {
    const tz = await this.timeZone();
    const [data, expenses] = await Promise.all([
      loadSales(this.prisma, period, tz),
      this.expenses(period),
    ]);
    const r = profitReport({
      ...profitRows(data),
      expenses: expenses.map((e) => ({
        amountTotal: e.amountTotal.toFixed(2),
        gstAmount: e.gstAmount.toFixed(2),
        voided: false,
      })),
    });
    return {
      netProfit: s2(r.netProfit),
      expenses: s2(r.expensesNet),
      grossProfit: s2(r.grossProfit),
    };
  }

  /** Expenses & net profit (Owner): §14, expenses by category, net profit of the last 4 months. */
  async profit(period: Period) {
    const tz = await this.timeZone();
    const today = shopDate(this.clock.now(), tz);
    const one = async (p: Period) => {
      const [data, expenses] = await Promise.all([loadSales(this.prisma, p, tz), this.expenses(p)]);
      const r = profitReport({
        ...profitRows(data),
        expenses: expenses.map((e) => ({
          amountTotal: e.amountTotal.toFixed(2),
          gstAmount: e.gstAmount.toFixed(2),
          voided: false,
        })),
      });
      return { r, expenses };
    };
    const { r, expenses } = await one(period);
    const cats = new Map<string, Decimal>();
    for (const e of expenses)
      cats.set(
        e.category.name,
        (cats.get(e.category.name) ?? money('0')).plus(
          expenseNet(e.amountTotal.toFixed(2), e.gstAmount.toFixed(2)),
        ),
      );
    // Net profit by month: the period's last month and the 3 before it.
    let m = monthOf(period.to);
    const months: Period[] = [];
    for (let k = 0; k < 4; k++) {
      months.unshift(m);
      m = previousMonth(m);
    }
    const byMonth = await Promise.all(
      months.map(async (mo) => {
        const toDate = mo.to > today ? { ...mo, to: today < mo.from ? mo.from : today } : mo;
        const { r: x } = await one(toDate);
        return {
          month: mo.from.slice(0, 7),
          label: shortMonth(mo),
          netProfit: s2(x.netProfit),
          toDate: mo.to > today,
        };
      }),
    );
    return {
      period: { ...period, label: periodLabel(period) },
      sales: s2(r.salesBeforeGst),
      costOfGoodsSold: s2(r.costOfGoodsSold),
      grossProfit: s2(r.grossProfit),
      marginPct: pct1(sharePct(r.grossProfit, r.salesBeforeGst)),
      expenses: s2(r.expensesNet),
      netProfit: s2(r.netProfit),
      expensesByCategory: [...cats.entries()]
        .map(([category, v]) => ({ category, amount: s2(round2(v)) }))
        .sort((a, b) => money(b.amount).comparedTo(a.amount)),
      byMonth,
    };
  }

  /** GST report (§17): collected, refunded, paid on purchases and expenses, net to remit. */
  async gst(period: Period) {
    const tz = await this.timeZone();
    const range = utcRange(period, tz);
    const [issued, revisions, notes, bills, credits, expenses] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { issuedAt: range },
        select: { id: true, revisionNo: true, subtotal: true, taxTotal: true },
      }),
      this.prisma.invoiceRevision.findMany({
        where: { at: range },
        select: { subtotalDelta: true, taxDelta: true },
      }),
      this.prisma.creditNote.findMany({
        where: { issuedAt: range },
        select: { subtotal: true, taxTotal: true },
      }),
      this.prisma.supplierBill.findMany({
        where: { billDate: dateRange(period), status: { not: 'VOID' } },
        select: { subtotal: true, taxTotal: true },
      }),
      this.prisma.supplierReturn.findMany({
        where: { at: range },
        select: { subtotal: true, taxTotal: true },
      }),
      this.prisma.expense.findMany({
        where: { date: dateRange(period), voidedAt: null },
        select: { amountTotal: true, gstAmount: true },
      }),
    ]);
    const tax = (rows: { taxTotal: { toFixed(n: number): string } }[]) =>
      rows.map((r) => r.taxTotal.toFixed(2));
    const base = (rows: { subtotal: { toFixed(n: number): string } }[]) =>
      s2(total(rows.map((r) => r.subtotal.toFixed(2))));
    const withGst = expenses.filter((e) => e.gstAmount.greaterThan(0));
    // §25: a revised invoice counts as first issued on its own day; each revision books the
    // difference in GST on the revision day ("Invoice revisions" line).
    const firsts = new Map(
      (
        await this.prisma.invoiceRevision.findMany({
          where: {
            invoiceId: { in: issued.filter((i) => i.revisionNo > 0).map((i) => i.id) },
            revisionNo: 1,
          },
          select: { invoiceId: true, previous: true },
        })
      ).map((x) => [x.invoiceId, x.previous as unknown as InvoiceVersion]),
    );
    const invoices = issued.map((i) => {
      const v = firsts.get(i.id);
      return v ? { subtotal: money(v.subtotal), taxTotal: money(v.taxTotal) } : i;
    });
    const revisionRows = revisions.map((r) => ({
      subtotal: r.subtotalDelta,
      taxTotal: r.taxDelta,
    }));
    const r = gstReport({
      invoices: [...tax(invoices), ...tax(revisionRows)],
      creditNotes: tax(notes),
      supplierBills: tax(bills),
      supplierCredits: tax(credits),
      expenses: expenses.map((e) => e.gstAmount.toFixed(2)),
    });
    return {
      period: { ...period, label: periodLabel(period) },
      collected: s2(r.collected),
      refunded: s2(r.refunded),
      paidOnPurchases: s2(r.paidOnPurchases),
      paidOnExpenses: s2(r.paidOnExpenses),
      paid: s2(r.paid),
      net: s2(r.net),
      lines: {
        invoices: { count: invoices.length, base: base(invoices), gst: s2(total(tax(invoices))) },
        revisions: {
          count: revisionRows.length,
          base: base(revisionRows),
          gst: s2(total(tax(revisionRows))),
        },
        creditNotes: { count: notes.length, base: base(notes), gst: s2(r.refunded) },
        supplierBills: {
          count: bills.length,
          base: base(bills),
          gst: s2(total(tax(bills))),
        },
        supplierCredits: {
          count: credits.length,
          base: base(credits),
          gst: s2(total(tax(credits))),
        },
        expenses: {
          count: withGst.length,
          base: s2(
            total(
              withGst.map((e) =>
                expenseNet(e.amountTotal.toFixed(2), e.gstAmount.toFixed(2)).toFixed(2),
              ),
            ),
          ),
          gst: s2(r.paidOnExpenses),
        },
      },
    };
  }

  /**
   * Customer balances as of now: who owes money (open invoices), with "Due on delivery" (not all
   * delivered yet), "Partly delivered" and "Overdue" (everything delivered, still unpaid); and store
   * credit balances.
   */
  async balances() {
    const tz = await this.timeZone();
    const [invoices, credit] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { status: { not: 'CANCELLED' } },
        select: {
          number: true,
          issuedAt: true,
          status: true,
          total: true,
          amountPaid: true,
          amountCredited: true,
          customer: { select: { id: true, firstName: true, lastName: true, phone: true } },
        },
        orderBy: { issuedAt: 'asc' },
      }),
      this.prisma.storeCreditTransaction.groupBy({
        by: ['customerId'],
        _sum: { amount: true },
      }),
    ]);
    const rank = { 'Due on delivery': 0, 'Partly delivered': 1, Overdue: 2 } as const;
    type Status = keyof typeof rank;
    const people = new Map<
      string,
      {
        customerId: string;
        name: string;
        phone: string | null;
        invoices: number[];
        oldest: string;
        balance: Decimal;
        status: Status;
        overdue: Decimal;
        dueOnDelivery: Decimal;
      }
    >();
    for (const i of invoices) {
      const owing = invoiceOwing(i);
      if (owing.isZero()) continue;
      const status: Status =
        i.status === 'COMPLETED'
          ? 'Overdue'
          : i.status === 'PARTIALLY_FULFILLED'
            ? 'Partly delivered'
            : 'Due on delivery';
      const c = i.customer;
      const p = people.get(c.id) ?? {
        customerId: c.id,
        name: [c.firstName, c.lastName].filter(Boolean).join(' '),
        phone: c.phone,
        invoices: [],
        oldest: shopDate(i.issuedAt, tz),
        balance: money('0'),
        status,
        overdue: money('0'),
        dueOnDelivery: money('0'),
      };
      p.invoices.push(i.number);
      p.balance = p.balance.plus(owing);
      if (status === 'Overdue') p.overdue = p.overdue.plus(owing);
      else p.dueOnDelivery = p.dueOnDelivery.plus(owing);
      if (rank[status] > rank[p.status]) p.status = status;
      people.set(c.id, p);
    }
    const rows = [...people.values()].sort(
      (a, b) => b.balance.comparedTo(a.balance) || a.name.localeCompare(b.name),
    );
    const creditRows = credit.filter((c) => c._sum.amount && c._sum.amount.greaterThan(0));
    const owed = total(rows.map((r) => r.balance));
    return {
      asOf: this.clock.now().toISOString(),
      totals: {
        owed: s2(owed),
        customers: rows.length,
        dueOnDelivery: s2(total(rows.map((r) => r.dueOnDelivery))),
        overdue: s2(total(rows.map((r) => r.overdue))),
        overdueCustomers: rows.filter((r) => r.overdue.greaterThan(0)).length,
        storeCredit: s2(total(creditRows.map((c) => c._sum.amount!.toFixed(2)))),
        storeCreditCustomers: creditRows.length,
      },
      rows: rows.map((r) => ({
        customerId: r.customerId,
        name: r.name,
        phone: r.phone,
        invoices: r.invoices,
        oldest: r.oldest,
        balance: s2(r.balance),
        status: r.status,
      })),
    };
  }
}
