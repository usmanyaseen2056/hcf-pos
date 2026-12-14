import { monthOf, weekOf } from '@hcf/core';
import { Controller, Get, HttpStatus, Module, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { RequirePermission } from '../auth/access.js';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { SalesModule } from '../sales/sales.module.js';
import { parsePeriod, type Period } from './period.js';
import { m, reportExcel, reportHtml, type ReportDoc } from './report-document.js';
import { ReportFilesService, type ReportKind } from './report-files.service.js';
import { ReportsService, viewerOf } from './reports.service.js';
import { StockReportService } from './stock-report.service.js';
import { DocumentsService } from '../sales/documents/documents.service.js';
import { PdfService } from '../sales/documents/pdf.service.js';

const forbidden = () =>
  new AppError('FORBIDDEN', 'You do not have permission for this report.', HttpStatus.FORBIDDEN);

/** GST, customer balances and net profit need "All reports"; net profit also cost & profit. */
function check(kind: ReportKind | 'stock', auth: AuthContext) {
  const all = auth.permissions.has('REPORTS_ALL');
  if (kind === 'sales' || kind === 'monthly') return;
  if (!all) throw forbidden();
  if (kind === 'profit' && !auth.permissions.has('SEE_COST_PROFIT')) throw forbidden();
}

const KINDS: (ReportKind | 'stock')[] = ['sales', 'monthly', 'profit', 'gst', 'balances', 'stock'];

function send(res: Response, bytes: Buffer, fileName: string, format: 'pdf' | 'xlsx') {
  res.setHeader(
    'Content-Type',
    format === 'pdf'
      ? 'application/pdf'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}.${format}"`);
  res.send(bytes);
}

@Controller('reports')
export class ReportsController {
  constructor(
    private readonly stock: StockReportService,
    private readonly reports: ReportsService,
    private readonly files: ReportFilesService,
    private readonly documents: DocumentsService,
    private readonly pdf: PdfService,
  ) {}

  private async period(q: { from?: string; to?: string }, fallback: 'week' | 'month') {
    const today = await this.reports.today();
    return parsePeriod(q, fallback === 'week' ? weekOf(today) : monthOf(today));
  }

  @RequirePermission('REPORTS_ALL')
  @Get('stock')
  stockReport(@Auth() auth: AuthContext) {
    return this.stock.report(auth);
  }

  @RequirePermission('REPORTS_ALL')
  @Get('stock.xlsx')
  async stockExcel(@Auth() auth: AuthContext, @Res() res: Response) {
    send(res, await this.stock.excel(auth), 'stock-value', 'xlsx');
  }

  /** Sales by day and employee (Weekly report; one day = Daily report). Own sales or all. */
  @RequirePermission('REPORTS_ALL', 'REPORTS_OWN')
  @Get('sales')
  async sales(@Auth() auth: AuthContext, @Query() q: { from?: string; to?: string }) {
    return this.reports.sales(await this.period(q, 'week'), viewerOf(auth));
  }

  @RequirePermission('REPORTS_ALL', 'REPORTS_OWN')
  @Get('monthly')
  monthly(@Auth() auth: AuthContext, @Query('month') month?: string) {
    return this.reports.monthly(month, viewerOf(auth));
  }

  /** Expenses & net profit — Owner only (All reports + cost & profit). */
  @RequirePermission('SEE_COST_PROFIT')
  @Get('profit')
  async profit(@Auth() auth: AuthContext, @Query() q: { from?: string; to?: string }) {
    check('profit', auth);
    return this.reports.profit(await this.period(q, 'month'));
  }

  @RequirePermission('REPORTS_ALL')
  @Get('gst')
  async gst(@Query() q: { from?: string; to?: string }) {
    return this.reports.gst(await this.period(q, 'month'));
  }

  @RequirePermission('REPORTS_ALL')
  @Get('balances')
  balances() {
    return this.reports.balances();
  }

  /** Print / PDF and Export Excel of any report: the whole report, same numbers as the screen. */
  @RequirePermission('REPORTS_ALL', 'REPORTS_OWN')
  @Get(':kind/export')
  async export(
    @Auth() auth: AuthContext,
    @Param('kind') kind: string,
    @Query() q: { from?: string; to?: string; month?: string; format?: string },
    @Res() res: Response,
  ) {
    const k = kind as ReportKind | 'stock';
    if (!KINDS.includes(k))
      throw new AppError('NOT_FOUND', 'Report not found.', HttpStatus.NOT_FOUND);
    const format = q.format === 'xlsx' ? 'xlsx' : 'pdf';
    check(k, auth);
    const by = `by ${auth.fullName}`;
    if (k === 'stock') {
      const doc = await this.stockDoc(auth, by);
      const bytes =
        format === 'pdf'
          ? await this.pdf.render(reportHtml((await this.documents.business()).b, doc))
          : await reportExcel(doc);
      return send(res, bytes, 'stock-value', format);
    }
    let period: Period | undefined;
    if (k === 'sales') period = await this.period(q, 'week');
    if (k === 'profit' || k === 'gst') period = await this.period(q, 'month');
    const f = await this.files.files({ kind: k, period, month: q.month }, viewerOf(auth), by);
    const name = `${k}-${period ? `${period.from}_${period.to}` : (q.month ?? 'today')}`;
    send(res, format === 'pdf' ? await f.pdf() : await f.xlsx(), name, format);
  }

  private async stockDoc(auth: AuthContext, by: string): Promise<ReportDoc> {
    const r = await this.stock.report(auth);
    const t = r.totals;
    const cost = t.valueAtCost !== undefined;
    return {
      title: 'Stock value & low stock',
      period: 'As of today',
      made: await this.files.made(by),
      kpis: [
        ...(cost ? [{ label: 'Stock value (at cost)', value: m(t.valueAtCost!) }] : []),
        { label: 'At selling price', value: m(t.valueAtPrice) },
        { label: 'Low stock items', value: t.lowStock },
        { label: 'Reserved for orders', value: cost ? m(t.reservedAtCost!) : t.reservedUnits },
      ],
      sections: [
        {
          title: 'By category',
          columns: [
            { label: 'Category' },
            { label: 'Variants', num: true },
            { label: 'Showroom', num: true },
            { label: 'Warehouse', num: true },
            { label: 'Units on hand', num: true },
            { label: 'Damaged', num: true },
            ...(cost ? [{ label: 'Value at cost', num: true }] : []),
            { label: 'Low stock', num: true },
          ],
          rows: r.byCategory.map((c) => [
            c.category,
            c.variants,
            c.showroom,
            c.warehouse,
            c.units,
            c.damaged,
            ...(cost ? [m(c.valueAtCost!)] : []),
            c.lowStock,
          ]),
          total: [
            'Total',
            t.variants,
            t.showroom,
            t.warehouse,
            t.units,
            t.damaged,
            ...(cost ? [m(t.valueAtCost!)] : []),
            t.lowStock,
          ],
        },
        {
          title: 'Low stock — reorder list',
          columns: [
            { label: 'SKU' },
            { label: 'Product' },
            { label: 'Available', num: true },
            { label: 'Minimum', num: true },
            { label: 'On order', num: true },
          ],
          rows: r.reorder.map((x) => [x.code, x.item, x.available, x.minimum, x.onOrder ?? '—']),
        },
      ],
    };
  }
}

@Module({
  imports: [SalesModule, InventoryModule],
  controllers: [ReportsController],
  providers: [StockReportService, ReportsService, ReportFilesService],
  exports: [ReportsService, ReportFilesService],
})
export class ReportsModule {}
