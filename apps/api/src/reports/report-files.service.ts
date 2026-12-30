/**
 * Report → ReportDoc → PDF / Excel, for the "Print / PDF" and "Export Excel" buttons and for the
 * files uploaded to the Owner's Google Drive (Phase 10).
 */
import { Injectable } from '@nestjs/common';
import { formatMoney, shopDateTime, changeText } from '@hcf/core';
import { Clock } from '../common/clock.js';
import { PdfService } from '../sales/documents/pdf.service.js';
import { DocumentsService } from '../sales/documents/documents.service.js';
import type { Period } from './period.js';
import { m, reportExcel, reportHtml, type Cell, type ReportDoc } from './report-document.js';
import { METHOD_LABELS, ReportsService, type Viewer } from './reports.service.js';
import type { PaymentMethod } from '../generated/prisma/enums.js';

export type ReportKind = 'sales' | 'monthly' | 'profit' | 'gst' | 'balances';

export interface ReportRequest {
  kind: ReportKind;
  period?: Period;
  month?: string;
  /** Daily / weekly title for the sales report. */
  title?: string;
}

const METHODS: PaymentMethod[] = ['CARD', 'ETRANSFER', 'CASH', 'STORE_CREDIT', 'FINANCE'];
/** Card, e-Transfer and cash always; store credit and Finance only when used (they must add up). */
const shown = (k: PaymentMethod, amount: string | undefined) =>
  !['STORE_CREDIT', 'FINANCE'].includes(k) || (amount ?? '0.00') !== '0.00';
const pctText = (v: string | null, word: string) => (v === null ? '' : `${v}% ${word}`);
/** Shown as taken away: 1,234.00 → −$1,234.00 (0.00 stays 0.00). */
const neg = (v: string): Cell => m(v === '0.00' ? v : v.startsWith('-') ? v.slice(1) : `-${v}`);

@Injectable()
export class ReportFilesService {
  constructor(
    private readonly reports: ReportsService,
    private readonly documents: DocumentsService,
    private readonly pdf: PdfService,
    private readonly clock: Clock,
  ) {}

  /** "Made 2026-12-03 14:05 by Owner" in the shop's time. */
  async made(by: string): Promise<string> {
    const tz = await this.reports.timeZone();
    return `Made ${shopDateTime(this.clock.now(), tz)} ${by}`;
  }

  async doc(req: ReportRequest, viewer: Viewer, by: string): Promise<ReportDoc> {
    const made = await this.made(by);
    switch (req.kind) {
      case 'sales':
        return this.salesDoc(req, viewer, made);
      case 'monthly':
        return this.monthlyDoc(req, viewer, made);
      case 'profit':
        return this.profitDoc(req, made);
      case 'gst':
        return this.gstDoc(req, made);
      case 'balances':
        return this.balancesDoc(made);
    }
  }

  async files(req: ReportRequest, viewer: Viewer, by: string) {
    return this.render(await this.doc(req, viewer, by));
  }

  /** Any report document (also the Re-stock list uploaded to Drive) as PDF and Excel. */
  render(doc: ReportDoc) {
    return {
      doc,
      pdf: async () => {
        const { b } = await this.documents.business();
        return this.pdf.render(reportHtml(b, doc));
      },
      xlsx: () => reportExcel(doc),
    };
  }

  private async salesDoc(req: ReportRequest, viewer: Viewer, made: string): Promise<ReportDoc> {
    const r = await this.reports.sales(req.period!, viewer);
    const t = r.totals;
    const methods = METHODS.filter((k) => shown(k, t.payments[k]));
    return {
      title: req.title ?? (r.ownOnly ? 'My sales' : 'Sales report'),
      period: r.period.label,
      made,
      ownerOnly: !!r.profit,
      kpis: [
        {
          label: 'Sales (before GST)',
          value: m(t.sales),
          note: changeText(
            { pct: r.previous.changePct, current: t.sales, previous: r.previous.sales },
            'the period before',
          ),
        },
        { label: 'GST (after returns)', value: m(t.gst) },
        { label: 'Invoices', value: t.invoices, note: `Average ${formatMoney(t.averageInvoice)}` },
        ...(r.profit
          ? [
              {
                label: 'Gross profit',
                value: m(r.profit.grossProfit),
                note: pctText(r.profit.marginPct, 'margin · Owner only'),
              },
            ]
          : []),
      ],
      sections: [
        {
          title: 'Daily details',
          note: 'Sales and GST after returns. Card, e-Transfer and cash are the payments received that day.',
          columns: [
            { label: 'Day' },
            { label: 'Invoices', num: true },
            { label: 'Sales before GST', num: true },
            { label: 'GST', num: true },
            { label: 'Total', num: true },
            ...methods.map((k) => ({ label: METHOD_LABELS[k], num: true })),
          ],
          rows: r.days.map((d) => [
            d.label,
            d.invoices,
            m(d.sales),
            m(d.gst),
            m(d.total),
            ...methods.map((k) => m(d.payments[k])),
          ]),
          total: [
            'Total',
            t.invoices,
            m(t.sales),
            m(t.gst),
            m(t.total),
            ...methods.map((k) => m(t.payments[k])),
          ],
        },
        {
          title: 'Sales by employee',
          columns: [
            { label: 'Employee' },
            { label: 'Invoices', num: true },
            { label: 'Sales', num: true },
            { label: 'Discounts', num: true },
            { label: 'Returns', num: true },
          ],
          rows: r.employees.map((e) => [e.name, e.invoices, m(e.sales), m(e.discounts), e.returns]),
        },
        {
          title: 'Other figures',
          columns: [{ label: 'Item' }, { label: 'Amount', num: true }],
          rows: [
            ['Discounts given', m(t.discounts)],
            [`Returns (${t.returnsCount}), incl. GST`, m(t.returnsTotal)],
            ...(r.deliveryPayments !== null
              ? ([['Delivery payments', m(r.deliveryPayments)]] as Cell[][])
              : []),
            ['Refunds paid out', m(t.refundsTotal)],
            ['Cash rounding', m(t.cashRounding)],
            ...(r.profit
              ? ([
                  ['Cost of goods sold (average cost)', m(r.profit.costOfGoodsSold)],
                  ['Gross profit', m(r.profit.grossProfit)],
                ] as Cell[][])
              : []),
          ],
        },
      ],
    };
  }

  private async monthlyDoc(req: ReportRequest, viewer: Viewer, made: string): Promise<ReportDoc> {
    const r = await this.reports.monthly(req.month, viewer);
    const t = r.totals;
    const p = r.profit;
    return {
      title: r.ownOnly ? 'My monthly sales' : 'Monthly report',
      period: r.month.label,
      made,
      ownerOnly: !!p,
      kpis: [
        {
          label: 'Sales (before GST)',
          value: m(t.sales),
          note: changeText(
            { pct: r.previous.changePct, current: t.sales, previous: r.previous.sales },
            r.previous.label,
          ),
        },
        ...(p
          ? [
              {
                label: 'Gross profit',
                value: m(p.grossProfit),
                note: pctText(p.marginPct, 'margin'),
              },
            ]
          : []),
        { label: 'Invoices', value: t.invoices, note: `Average ${formatMoney(t.averageInvoice)}` },
        { label: 'GST (after returns)', value: m(t.gst) },
      ],
      sections: [
        ...(p
          ? [
              {
                title: 'Summary',
                columns: [{ label: 'Item' }, { label: 'Amount', num: true }],
                rows: [
                  ['Sales before GST', m(p.sales)],
                  ['Cost of goods sold (average cost)', m(p.costOfGoodsSold)],
                  [`Gross profit${p.marginPct ? ` (${p.marginPct}%)` : ''}`, m(p.grossProfit)],
                  ['Expenses (net of GST)', m(p.expenses)],
                  ['Net profit after expenses', m(p.netProfit)],
                  [`Returns (incl. GST) — ${t.returnsCount} credit notes`, m(t.returnsTotal)],
                  ['Discounts given', m(t.discounts)],
                ] as Cell[][],
              },
            ]
          : []),
        {
          title: 'Sales by week',
          columns: [{ label: 'Week' }, { label: 'Sales', num: true }],
          rows: r.weeks.map((w) => [w.label, m(w.sales)]),
          total: ['Total', m(t.sales)],
        },
        {
          title: 'Sales by category',
          columns: [{ label: 'Category' }, { label: 'Sales', num: true }],
          rows: r.categories.map((c) => [c.category, m(c.sales)]),
          total: ['Total', m(t.sales)],
        },
        {
          title: 'Top products',
          columns: [
            { label: 'Product' },
            { label: 'Units', num: true },
            { label: 'Sales', num: true },
          ],
          rows: r.topProducts.map((x) => [x.product, x.units, m(x.sales)]),
        },
        {
          title: 'By employee',
          columns: [
            { label: 'Employee' },
            { label: 'Invoices', num: true },
            { label: 'Sales', num: true },
            { label: 'Discounts', num: true },
            { label: 'Returns', num: true },
          ],
          rows: r.employees.map((e) => [e.name, e.invoices, m(e.sales), m(e.discounts), e.returns]),
          total: ['Total', t.invoices, m(t.sales), m(t.discounts), t.returnsCount],
        },
        {
          title: 'Payments received',
          columns: [{ label: 'Payment method' }, { label: 'Received', num: true }],
          rows: METHODS.filter((k) => shown(k, t.payments[k])).map((k) => [
            METHOD_LABELS[k],
            m(t.payments[k]),
          ]),
          total: ['Total received', m(t.paymentsTotal)],
        },
      ],
    };
  }

  private async profitDoc(req: ReportRequest, made: string): Promise<ReportDoc> {
    const r = await this.reports.profit(req.period!);
    return {
      title: 'Expenses & net profit',
      period: r.period.label,
      made,
      ownerOnly: true,
      kpis: [
        { label: 'Sales (before GST)', value: m(r.sales) },
        {
          label: 'Gross profit',
          value: m(r.grossProfit),
          note: pctText(r.marginPct, 'after product cost'),
        },
        { label: 'Expenses', value: m(r.expenses), note: 'Net of GST' },
        { label: 'Net profit', value: m(r.netProfit) },
      ],
      sections: [
        {
          title: 'How the profit is calculated',
          columns: [{ label: 'Item' }, { label: 'Amount', num: true }],
          rows: [
            ['Sales before GST', m(r.sales)],
            ['− Purchase cost of items sold', neg(r.costOfGoodsSold)],
            ['= Gross profit', m(r.grossProfit)],
            ...r.expensesByCategory.map((e) => [`− ${e.category}`, neg(e.amount)] as Cell[]),
          ],
          total: ['= Net profit', m(r.netProfit)],
        },
        {
          title: 'Net profit by month',
          columns: [{ label: 'Month' }, { label: 'Net profit', num: true }],
          rows: r.byMonth.map((x) => [`${x.label}${x.toDate ? ' (to date)' : ''}`, m(x.netProfit)]),
        },
      ],
      notes: [
        'GST is not profit — it is paid to the government. Expenses count without the GST the shop can claim back.',
        'Rent and salaries are included only if they are entered as expenses.',
      ],
    };
  }

  private async gstDoc(req: ReportRequest, made: string): Promise<ReportDoc> {
    const r = await this.reports.gst(req.period!);
    const l = r.lines;
    return {
      title: 'GST report',
      period: r.period.label,
      made,
      kpis: [
        { label: 'GST collected on sales', value: m(r.collected) },
        { label: 'GST given back (credit notes)', value: neg(r.refunded) },
        { label: 'GST paid (purchases + expenses)', value: neg(r.paid) },
        { label: 'Net GST to remit', value: m(r.net), note: 'For your accountant' },
      ],
      sections: [
        {
          title: 'GST details',
          columns: [
            { label: 'Line' },
            { label: 'Base amount', num: true },
            { label: 'GST', num: true },
          ],
          rows: [
            [`Sales invoices (${l.invoices.count})`, m(l.invoices.base), m(l.invoices.gst)],
            // §25: shown only when an invoice was revised in the period.
            ...(l.revisions.count > 0
              ? [
                  [
                    `Invoice revisions (${l.revisions.count})`,
                    m(l.revisions.base),
                    m(l.revisions.gst),
                  ],
                ]
              : []),
            [
              `Credit notes / returns (${l.creditNotes.count})`,
              neg(l.creditNotes.base),
              neg(l.creditNotes.gst),
            ],
            [
              `Supplier bills (${l.supplierBills.count})`,
              m(l.supplierBills.base),
              neg(l.supplierBills.gst),
            ],
            [
              `Supplier returns / credits (${l.supplierCredits.count})`,
              neg(l.supplierCredits.base),
              m(l.supplierCredits.gst),
            ],
            [`Expenses with GST (${l.expenses.count})`, m(l.expenses.base), neg(l.expenses.gst)],
          ],
          total: ['Net GST', null, m(r.net)],
        },
      ],
      notes: [
        'This report helps your accountant file the GST return. The POS does not file anything with CRA.',
      ],
    };
  }

  private async balancesDoc(made: string): Promise<ReportDoc> {
    const r = await this.reports.balances();
    const t = r.totals;
    return {
      title: 'Customer balances',
      period: 'As of today',
      made,
      kpis: [
        { label: 'Total owed by customers', value: m(t.owed), note: `${t.customers} customers` },
        { label: 'Due on delivery', value: m(t.dueOnDelivery) },
        {
          label: 'Overdue (delivered, unpaid)',
          value: m(t.overdue),
          note: `${t.overdueCustomers} customers`,
        },
        {
          label: 'Store credit balances',
          value: m(t.storeCredit),
          note: `${t.storeCreditCustomers} customers`,
        },
      ],
      sections: [
        {
          title: 'Who owes money',
          columns: [
            { label: 'Customer' },
            { label: 'Phone' },
            { label: 'Invoices' },
            { label: 'Oldest' },
            { label: 'Balance', num: true },
            { label: 'Status' },
          ],
          rows: r.rows.map((x) => [
            x.name,
            x.phone ?? '—',
            x.invoices.map((n) => `#${n}`).join(', '),
            x.oldest,
            m(x.balance),
            x.status,
          ]),
          total: ['Total', null, null, null, m(t.owed), null],
        },
      ],
    };
  }
}
