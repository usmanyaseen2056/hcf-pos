import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { RequirePermission } from '../auth/access.js';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { DEFAULT_TIME_ZONE, shopDate } from '../common/shop-time.js';
import { zodDto } from '../common/zod-validation.pipe.js';
import { AppConfigService } from '../config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CustomerSchema, CustomersService } from './customers.service.js';
import {
  DeliveriesService,
  DoneSchema,
  ScheduleSchema,
  UpdateDeliverySchema,
} from './deliveries.service.js';
import { DocumentsService, type DocumentKind } from './documents/documents.service.js';
import { EmailSchema, EmailService } from './email.service.js';
import { CancelSchema, InvoicesService, type ListFilter } from './invoices.service.js';
import { PaymentSchema, PaymentsService } from './payments.service.js';
import { ExchangeSchema, PreviewSchema, ReturnSchema, ReturnsService } from './returns.service.js';
import { CartSchema } from './pricing.js';
import { ConfirmSchema, EstimateSchema, QuotationSchema, SalesService } from './sales.service.js';

class CustomerDto extends zodDto(CustomerSchema) {}
class CartDto extends zodDto(CartSchema) {}
class ConfirmDto extends zodDto(ConfirmSchema) {}
class QuotationDto extends zodDto(QuotationSchema) {}
class EstimateDto extends zodDto(EstimateSchema) {}
class PaymentDto extends zodDto(
  PaymentSchema.extend({
    /** Paid in full: hand over the "Customer pickup" pieces now (owner testing A1). */
    takeNow: z.boolean().default(false),
  }),
) {}
class CancelDto extends zodDto(CancelSchema) {}
class ScheduleDto extends zodDto(ScheduleSchema) {}
class UpdateDeliveryDto extends zodDto(UpdateDeliverySchema) {}
class DoneDto extends zodDto(DoneSchema) {}
class EmailDto extends zodDto(EmailSchema) {}
class ReturnDto extends zodDto(ReturnSchema) {}
class ReturnPreviewDto extends zodDto(PreviewSchema) {}
class ExchangeDto extends zodDto(ExchangeSchema) {}
class ConvertDto extends zodDto(
  z.object({
    fulfilment: z
      .array(z.enum(['DELIVERY', 'PICKUP']))
      .max(100)
      .default([]),
    delivery: ConfirmSchema.shape.delivery,
    notes: z.string().trim().max(1000).nullish(),
  }),
) {}
class QuoteStatusDto extends zodDto(
  z.object({ status: z.enum(['SENT', 'ACCEPTED', 'REJECTED']) }),
) {}

const FILTERS: ListFilter[] = [
  'all',
  'estimates',
  'quotations',
  'delivery',
  'balance',
  'completed',
  'cancelled',
];
const DOCS: DocumentKind[] = [
  'invoice',
  'receipt',
  'thermal',
  'estimate',
  'quotation',
  'delivery-note',
  'credit-note',
];

function sendPdf(res: Response, file: { bytes: Buffer; fileName: string }) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${file.fileName}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(file.bytes);
}

@Controller()
export class SalesController {
  constructor(
    private readonly customers: CustomersService,
    private readonly sales: SalesService,
    private readonly payments: PaymentsService,
    private readonly invoices: InvoicesService,
    private readonly deliveries: DeliveriesService,
    private readonly documents: DocumentsService,
    private readonly email: EmailService,
    private readonly returns: ReturnsService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
  ) {}

  // ── Customers ──────────────────────────────────────────────────────────────
  @RequirePermission('CUSTOMER_MANAGE', 'SALE_CREATE')
  @Get('customers')
  searchCustomers(@Query('search') search?: string) {
    return this.customers.search((search ?? '').slice(0, 80));
  }

  @RequirePermission('CUSTOMER_MANAGE', 'SALE_CREATE')
  @Get('customers/duplicates')
  duplicates(
    @Query('phone') phone?: string,
    @Query('email') email?: string,
    @Query('except') except?: string,
  ) {
    return this.customers.duplicates(
      phone?.slice(0, 30) || null,
      email?.toLowerCase().slice(0, 120) || null,
      except,
    );
  }

  @RequirePermission('CUSTOMER_MANAGE', 'SALE_CREATE')
  @Get('customers/:id')
  customer(@Param('id', ParseUUIDPipe) id: string) {
    return this.customers.profile(id);
  }

  @RequirePermission('CUSTOMER_MANAGE')
  @Post('customers')
  addCustomer(@Body() body: CustomerDto, @Auth() auth: AuthContext) {
    return this.customers.save(null, body, auth);
  }

  @RequirePermission('CUSTOMER_MANAGE')
  @Put('customers/:id')
  saveCustomer(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CustomerDto,
    @Auth() auth: AuthContext,
  ) {
    return this.customers.save(id, body, auth);
  }

  /** Address suggestions (optional, internet only). Never needed: typing by hand always works. */
  @RequirePermission('CUSTOMER_MANAGE', 'SALE_CREATE')
  @Get('addresses/suggest')
  async suggest(@Query('q') q?: string) {
    const base = this.config.values.ADDRESS_SUGGEST_URL;
    const text = (q ?? '').trim().slice(0, 120);
    if (!base) return { enabled: false, suggestions: [] };
    if (text.length < 4) return { enabled: true, suggestions: [] };
    try {
      const url = new URL('/api/', base);
      url.searchParams.set('q', text);
      url.searchParams.set('limit', '5');
      url.searchParams.set('lang', 'en');
      // Around Calgary first.
      url.searchParams.set('lat', '51.0447');
      url.searchParams.set('lon', '-114.0719');
      const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return { enabled: true, offline: true, suggestions: [] };
      const data = (await res.json()) as {
        features?: { properties?: Record<string, string | undefined> }[];
      };
      const suggestions = (data.features ?? [])
        .map((f) => f.properties ?? {})
        .filter((p) => p.countrycode === 'CA' || p.country === 'Canada')
        .map((p) => ({
          line1: [p.housenumber, p.street ?? p.name].filter(Boolean).join(' '),
          city: p.city ?? p.town ?? p.village ?? '',
          province: p.state === 'Alberta' ? 'AB' : (p.state ?? '').slice(0, 2).toUpperCase(),
          postalCode: p.postcode ?? '',
        }))
        .filter((s) => s.line1);
      return { enabled: true, suggestions, attribution: '© OpenStreetMap contributors' };
    } catch {
      return { enabled: true, offline: true, suggestions: [] };
    }
  }

  // ── Selling ────────────────────────────────────────────────────────────────
  /** Live price of the sale screen (same calculation as the invoice). */
  @RequirePermission('SALE_CREATE')
  @Post('sales/price')
  @HttpCode(200)
  price(@Body() body: CartDto, @Auth() auth: AuthContext) {
    return this.sales.price(body, auth);
  }

  /** The products a sale can use: every active colour with its price and what is available. */
  @RequirePermission('SALE_CREATE')
  @Get('sales/catalog')
  catalog(@Auth() auth: AuthContext) {
    return this.sales.catalog(auth);
  }

  @RequirePermission('SALE_CREATE')
  @Post('sales')
  confirm(@Body() body: ConfirmDto, @Auth() auth: AuthContext) {
    return this.sales.confirm(body, auth);
  }

  @RequirePermission('SALE_CREATE')
  @Post('quotations')
  saveQuotation(@Body() body: QuotationDto, @Auth() auth: AuthContext) {
    return this.sales.saveQuotation(body, auth);
  }

  @RequirePermission('SALE_CREATE')
  @Get('quotations/:id')
  quotation(@Param('id', ParseUUIDPipe) id: string) {
    return this.sales.quotationDetail(id);
  }

  @RequirePermission('SALE_CREATE')
  @Get('quotations/:id/cart')
  quotationCart(@Param('id', ParseUUIDPipe) id: string) {
    return this.sales.quotationCart(id);
  }

  @RequirePermission('SALE_CREATE')
  @Post('quotations/:id/status')
  @HttpCode(200)
  quotationStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: QuoteStatusDto,
    @Auth() auth: AuthContext,
  ) {
    return this.sales.setQuotationStatus(id, body.status, auth);
  }

  @RequirePermission('SALE_CREATE')
  @Post('quotations/:id/convert')
  convertQuotation(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConvertDto,
    @Auth() auth: AuthContext,
  ) {
    return this.sales.convertQuotation(
      id,
      { fulfilment: body.fulfilment, delivery: body.delivery ?? null, notes: body.notes ?? null },
      auth,
    );
  }

  @RequirePermission('SALE_CREATE')
  @Post('estimates')
  saveEstimate(@Body() body: EstimateDto, @Auth() auth: AuthContext) {
    return this.sales.saveEstimate(body, auth);
  }

  @RequirePermission('SALE_CREATE')
  @Get('estimates/:id')
  estimate(@Param('id', ParseUUIDPipe) id: string) {
    return this.sales.estimateDetail(id);
  }

  // ── Invoices & payments ──────────────────────────────────────────────────────
  @RequirePermission('SALE_CREATE')
  @Get('invoices')
  list(
    @Query('search') search?: string,
    @Query('filter') filter?: string,
    @Query('page') page?: string,
  ) {
    return this.invoices.list({
      search: search?.slice(0, 80),
      filter: FILTERS.find((f) => f === filter) ?? 'all',
      page: Math.max(1, Math.min(1000, Number(page) || 1)),
    });
  }

  @RequirePermission('SALE_CREATE')
  @Get('invoices/:id')
  invoice(@Param('id', ParseUUIDPipe) id: string, @Auth() auth: AuthContext) {
    return this.invoices.detail(id, auth);
  }

  @RequirePermission('SALE_CREATE')
  @Post('invoices/:id/payments')
  pay(@Param('id', ParseUUIDPipe) id: string, @Body() body: PaymentDto, @Auth() auth: AuthContext) {
    const { takeNow, ...payment } = body;
    return this.deliveries.payAndTakeNow(id, payment, takeNow, auth);
  }

  @RequirePermission('PAYMENT_CONFIRM')
  @Post('payments/:id/confirm')
  @HttpCode(200)
  confirmPayment(@Param('id', ParseUUIDPipe) id: string, @Auth() auth: AuthContext) {
    return this.payments.confirm(id, auth);
  }

  @RequirePermission('PAYMENT_CONFIRM')
  @Post('payments/:id/not-received')
  @HttpCode(200)
  voidPayment(@Param('id', ParseUUIDPipe) id: string, @Auth() auth: AuthContext) {
    return this.payments.voidPending(id, auth);
  }

  @RequirePermission('RETURNS')
  @Post('invoices/:id/cancel')
  @HttpCode(200)
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CancelDto,
    @Auth() auth: AuthContext,
  ) {
    return this.invoices.cancel(id, body, auth);
  }

  // ── Returns & exchanges (Phase 07). A Cashier may start one; the approval token is the PIN. ──
  @RequirePermission('SALE_CREATE', 'RETURNS')
  @Get('invoices/:id/returnable')
  returnable(@Param('id', ParseUUIDPipe) id: string) {
    return this.returns.returnable(id);
  }

  @RequirePermission('SALE_CREATE', 'RETURNS')
  @Post('returns/preview')
  @HttpCode(200)
  returnPreview(@Body() body: ReturnPreviewDto) {
    return this.returns.preview(body);
  }

  @RequirePermission('SALE_CREATE', 'RETURNS')
  @Post('returns')
  createReturn(@Body() body: ReturnDto, @Auth() auth: AuthContext) {
    return this.returns.createReturn(body, auth);
  }

  @RequirePermission('SALE_CREATE')
  @Post('exchanges')
  exchange(@Body() body: ExchangeDto, @Auth() auth: AuthContext) {
    return this.returns.exchange(body, auth);
  }

  @RequirePermission('CUSTOMER_MANAGE', 'SALE_CREATE')
  @Get('customers/:id/store-credit')
  storeCredit(@Param('id', ParseUUIDPipe) id: string) {
    return this.returns.storeCreditLedger(id);
  }

  // ── Documents & email ───────────────────────────────────────────────────────
  @RequirePermission('SALE_CREATE', 'DELIVERY_MANAGE')
  @Get('documents/:kind/:id.pdf')
  async pdf(
    @Param('kind') kind: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Auth() auth: AuthContext,
    @Res() res: Response,
  ) {
    const k = DOCS.find((d) => d === kind);
    if (!k) throw new AppError('NOT_FOUND', 'Unknown document.', HttpStatus.NOT_FOUND);
    if (k !== 'delivery-note' && !auth.permissions.has('SALE_CREATE'))
      throw new AppError('FORBIDDEN', 'You may not open this document.', HttpStatus.FORBIDDEN);
    sendPdf(res, await this.documents.pdfOf(k, id));
  }

  @RequirePermission('SALE_CREATE')
  @Post('email')
  sendEmail(@Body() body: EmailDto, @Auth() auth: AuthContext) {
    return this.email.queue(body, auth);
  }

  @RequirePermission('SALE_CREATE')
  @Get('email/:documentId')
  emailStatus(@Param('documentId', ParseUUIDPipe) documentId: string) {
    return this.email.statusOf(documentId);
  }

  @RequirePermission('SALE_CREATE')
  @Post('email/send-now')
  @HttpCode(200)
  sendNow() {
    return this.email.sendQueued();
  }

  // ── Deliveries ──────────────────────────────────────────────────────────────
  @RequirePermission('DELIVERY_MANAGE', 'SALE_CREATE')
  @Post('invoices/:id/deliveries')
  schedule(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ScheduleDto,
    @Auth() auth: AuthContext,
  ) {
    return this.deliveries.schedule(id, body, auth);
  }

  @RequirePermission('DELIVERY_MANAGE')
  @Get('deliveries')
  async deliveriesList(@Query('from') from?: string, @Query('to') to?: string) {
    const s = await this.prisma.businessSettings.findUnique({ where: { id: 1 } });
    const today = shopDate(this.clock.now(), s?.timeZone ?? DEFAULT_TIME_ZONE);
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    return this.deliveries.list(
      from && iso.test(from) ? from : today,
      to && iso.test(to) ? to : from && iso.test(from) ? from : today,
    );
  }

  @RequirePermission('DELIVERY_MANAGE')
  @Get('deliveries/people')
  people() {
    return this.deliveries.people();
  }

  @RequirePermission('DELIVERY_MANAGE', 'SALE_CREATE')
  @Get('deliveries/:id')
  delivery(@Param('id', ParseUUIDPipe) id: string) {
    return this.deliveries.get(id);
  }

  @RequirePermission('DELIVERY_MANAGE')
  @Put('deliveries/:id')
  updateDelivery(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateDeliveryDto,
    @Auth() auth: AuthContext,
  ) {
    return this.deliveries.update(id, body, auth);
  }

  @RequirePermission('DELIVERY_MANAGE')
  @Post('deliveries/:id/done')
  @HttpCode(200)
  done(@Param('id', ParseUUIDPipe) id: string, @Body() body: DoneDto, @Auth() auth: AuthContext) {
    return this.deliveries.markDone(id, body, auth);
  }

  // ── Expenses (read-only here; adding expenses comes with Phase 07) ─────────
  @RequirePermission('EXPENSE_ADD', 'REPORTS_ALL')
  @Get('expenses')
  async expenses(@Query('page') page?: string) {
    const p = Math.max(1, Number(page) || 1);
    const rows = await this.prisma.expense.findMany({
      include: {
        category: true,
        invoice: { select: { id: true, number: true } },
        createdBy: { select: { fullName: true } },
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      skip: (p - 1) * 50,
      take: 51,
    });
    return {
      rows: rows.slice(0, 50).map((e) => ({
        id: e.id,
        date: e.date.toISOString().slice(0, 10),
        category: e.category.name,
        amount: e.amountTotal.toFixed(2),
        gst: e.gstAmount.toFixed(2),
        paidWith: e.paidWith,
        note: e.note,
        invoice: e.invoice ? { id: e.invoice.id, number: e.invoice.number } : null,
        by: e.createdBy.fullName,
        voided: !!e.voidedAt,
      })),
      hasMore: rows.length > 50,
    };
  }
}
