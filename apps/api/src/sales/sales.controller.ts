import { shopDate } from '@hcf/core';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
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
import { zodDto } from '../common/zod-validation.pipe.js';
import { AppConfigService } from '../config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { suggestAddresses } from './address-suggest.js';
import { CustomerSchema, CustomersService } from './customers.service.js';
import {
  DeliveriesService,
  DoneSchema,
  ScheduleSchema,
  UpdateDeliverySchema,
} from './deliveries.service.js';
import { DocumentsService, type DocumentKind } from './documents/documents.service.js';
import { EmailSchema, EmailService } from './email.service.js';
import {
  CancelPiecesPreviewSchema,
  CancelPiecesSchema,
  CancelPiecesService,
} from './cancel-pieces.service.js';
import { EditOrderPreviewSchema, EditOrderSchema, EditOrderService } from './edit-order.service.js';
import { CancelSchema, InvoicesService, type ListFilter } from './invoices.service.js';
import { PaymentSchema, PaymentsService, SplitSchema } from './payments.service.js';
import { ServiceSchema, ServicesService } from './services.service.js';
import { FinanceCompanySchema, FinanceReceivedSchema, FinanceService } from './finance.service.js';
import { ExchangeSchema, PreviewSchema, ReturnSchema, ReturnsService } from './returns.service.js';
import { CartSchema } from './pricing.js';
import {
  ConfirmSchema,
  QuotationSchema,
  SalesService,
  type EstimateFilter,
} from './sales.service.js';

class CustomerDto extends zodDto(CustomerSchema) {}
class CartDto extends zodDto(CartSchema) {}
class ConfirmDto extends zodDto(ConfirmSchema) {}
class QuotationDto extends zodDto(QuotationSchema) {}
class PaymentDto extends zodDto(
  PaymentSchema.extend({
    /** Paid in full: hand over the "Customer pickup" pieces now (owner testing A1). */
    takeNow: z.boolean().default(false),
  }),
) {}
class SplitDto extends zodDto(
  SplitSchema.extend({
    takeNow: z.boolean().default(false),
  }),
) {}
class CancelDto extends zodDto(CancelSchema) {}
class CancelPiecesPreviewDto extends zodDto(CancelPiecesPreviewSchema) {}
class CancelPiecesDto extends zodDto(CancelPiecesSchema) {}
class EditOrderPreviewDto extends zodDto(EditOrderPreviewSchema) {}
class EditOrderDto extends zodDto(EditOrderSchema) {}
class FinanceCompanyDto extends zodDto(FinanceCompanySchema) {}
class ServiceDto extends zodDto(ServiceSchema) {}
class FinanceReceivedDto extends zodDto(FinanceReceivedSchema) {}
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
    invoiceNote: ConfirmSchema.shape.invoiceNote,
    paymentDueDate: ConfirmSchema.shape.paymentDueDate,
  }),
) {}
/** The estimate steps (client 2026-12-12): Approve draft, Mark as sent, Mark as accepted / rejected. */
class QuoteStatusDto extends zodDto(
  z.object({ status: z.enum(['APPROVED', 'SENT', 'ACCEPTED', 'REJECTED']) }),
) {}
class QuoteSendDto extends zodDto(EmailSchema.pick({ to: true })) {}
class ValidUntilDto extends zodDto(z.object({ validUntil: z.iso.date() })) {}
const STATUS_STEP = {
  APPROVED: 'approve',
  SENT: 'markSent',
  ACCEPTED: 'accept',
  REJECTED: 'reject',
} as const;
const ESTIMATE_FILTERS: EstimateFilter[] = ['all', 'draft', 'sent', 'accepted'];

const FILTERS: ListFilter[] = [
  'all',
  'estimates',
  'older',
  'delivery',
  'balance',
  'completed',
  'cancelled',
];
const DOCS: DocumentKind[] = [
  'invoice',
  'invoice-version',
  'refund',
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
    private readonly cancelPieces: CancelPiecesService,
    private readonly editOrder: EditOrderService,
    private readonly finance: FinanceService,
    private readonly services: ServicesService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
  ) {}

  // ── Customers ──────────────────────────────────────────────────────────────
  @RequirePermission('CUSTOMER_MANAGE', 'SALE_CREATE')
  @Get('customers')
  searchCustomers(@Query('search') search?: string, @Query('address') address?: string) {
    return this.customers.search((search ?? '').slice(0, 80), { addresses: address === '1' });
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
  suggest(@Query('q') q?: string) {
    return suggestAddresses(this.config.values.ADDRESS_SUGGEST_URL, q);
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

  /** Estimates list (Draft / Sent / Accepted / All). */
  @RequirePermission('SALE_CREATE')
  @Get('quotations')
  listEstimates(
    @Query('filter') filter?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
  ) {
    return this.sales.listEstimates({
      filter: ESTIMATE_FILTERS.includes(filter as EstimateFilter)
        ? (filter as EstimateFilter)
        : 'all',
      search: (search ?? '').slice(0, 80),
      page: Math.max(1, Math.min(10_000, Number(page) || 1)),
    });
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
    return this.sales.estimateStep(id, STATUS_STEP[body.status], auth);
  }

  /** "Edit estimate": same E-number, back to Draft. */
  @RequirePermission('SALE_CREATE')
  @Put('quotations/:id')
  updateQuotation(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: QuotationDto,
    @Auth() auth: AuthContext,
  ) {
    return this.sales.updateQuotation(id, body, auth);
  }

  /** "Send estimate" / "Resend estimate": email the PDF, then the estimate is Sent. */
  @RequirePermission('SALE_CREATE')
  @Post('quotations/:id/send')
  @HttpCode(200)
  async sendQuotation(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: QuoteSendDto,
    @Auth() auth: AuthContext,
  ) {
    await this.sales.assertCanEmail(id);
    const email = await this.email.queue({ kind: 'quotation', id, to: body.to }, auth);
    const step = await this.sales.estimateStep(id, 'email', auth, { to: body.to });
    return { ...step, email };
  }

  @RequirePermission('SALE_CREATE')
  @Patch('quotations/:id/valid-until')
  validUntil(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ValidUntilDto,
    @Auth() auth: AuthContext,
  ) {
    return this.sales.setValidUntil(id, body.validUntil, auth);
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
      {
        fulfilment: body.fulfilment,
        delivery: body.delivery ?? null,
        notes: body.notes ?? null,
        invoiceNote: body.invoiceNote ?? null,
        paymentDueDate: body.paymentDueDate ?? null,
      },
      auth,
    );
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

  /** Split payment (calculations §19): every row in one transaction, one receipt. */
  @RequirePermission('SALE_CREATE')
  @Post('invoices/:id/payments/split')
  paySplit(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SplitDto,
    @Auth() auth: AuthContext,
  ) {
    const { takeNow, ...split } = body;
    return this.deliveries.payAndTakeNow(id, split, takeNow, auth);
  }

  // ── Services (client 2026-12-13) ──────────────────────────────────────────
  /** Active services for "+ Add service" on the sale screen. */
  @RequirePermission('SALE_CREATE')
  @Get('sales/services')
  activeServices() {
    return this.services.list(true);
  }

  /** Settings → Services: all of them, active first. */
  @RequirePermission('SETTINGS_MANAGE')
  @Get('settings/services')
  allServices() {
    return this.services.list(false);
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Post('settings/services')
  addService(@Body() body: ServiceDto, @Auth() auth: AuthContext) {
    return this.services.save(null, body, auth);
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Put('settings/services/:id')
  saveService(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ServiceDto,
    @Auth() auth: AuthContext,
  ) {
    return this.services.save(id, body, auth);
  }

  // ── Finance (client 2026-12-11) ───────────────────────────────────────────
  /** Active finance companies for the payment screen. */
  @RequirePermission('SALE_CREATE')
  @Get('finance/companies')
  financeCompanies() {
    return this.finance.companies(true);
  }

  /** Settings → Finance companies: all of them, active first. */
  @RequirePermission('SETTINGS_MANAGE')
  @Get('settings/finance-companies')
  allFinanceCompanies() {
    return this.finance.companies(false);
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Post('settings/finance-companies')
  addFinanceCompany(@Body() body: FinanceCompanyDto, @Auth() auth: AuthContext) {
    return this.finance.saveCompany(null, body, auth);
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Put('settings/finance-companies/:id')
  saveFinanceCompany(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: FinanceCompanyDto,
    @Auth() auth: AuthContext,
  ) {
    return this.finance.saveCompany(id, body, auth);
  }

  /** "Finance to collect" (Sales & Invoices): open or received. */
  @RequirePermission('PAYMENT_CONFIRM')
  @Get('finance/to-collect')
  financeToCollect(@Query('show') show?: string) {
    return this.finance.toCollect(show === 'RECEIVED' ? 'RECEIVED' : 'OPEN');
  }

  @RequirePermission('PAYMENT_CONFIRM')
  @Post('finance/:id/received')
  @HttpCode(200)
  financeReceived(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: FinanceReceivedDto,
    @Auth() auth: AuthContext,
  ) {
    return this.finance.markReceived(id, body, auth);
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

  // ── Edit order (client 2026-12-29, calculations §23). Anyone who sells may start; saving needs
  // the PIN of someone with "Edit order" (checked in the service). ──
  @RequirePermission('EDIT_ORDER', 'SALE_CREATE')
  @Get('invoices/:id/edit-order')
  editOrderOptions(@Param('id', ParseUUIDPipe) id: string) {
    return this.editOrder.options(id);
  }

  @RequirePermission('EDIT_ORDER', 'SALE_CREATE')
  @Post('invoices/:id/edit-order/preview')
  @HttpCode(200)
  editOrderPreview(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: EditOrderPreviewDto,
    @Auth() auth: AuthContext,
  ) {
    return this.editOrder.preview(id, body, auth);
  }

  @RequirePermission('EDIT_ORDER', 'SALE_CREATE')
  @Post('invoices/:id/edit-order')
  @HttpCode(200)
  editOrderSave(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: EditOrderDto,
    @Auth() auth: AuthContext,
  ) {
    return this.editOrder.save(id, body, auth);
  }

  // ── Cancel some pieces (client 2026-12-28, calculations §22): Manager/Owner PIN in the body. ──
  @RequirePermission('RETURNS')
  @Get('invoices/:id/cancel-pieces')
  cancelPiecesOptions(@Param('id', ParseUUIDPipe) id: string) {
    return this.cancelPieces.options(id);
  }

  @RequirePermission('RETURNS')
  @Post('invoices/:id/cancel-pieces/preview')
  @HttpCode(200)
  cancelPiecesPreview(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CancelPiecesPreviewDto,
  ) {
    return this.cancelPieces.preview(id, body);
  }

  @RequirePermission('RETURNS')
  @Post('invoices/:id/cancel-pieces')
  @HttpCode(200)
  cancelPiecesConfirm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CancelPiecesDto,
    @Auth() auth: AuthContext,
  ) {
    return this.cancelPieces.cancel(id, body, auth);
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
  async sendEmail(@Body() body: EmailDto, @Auth() auth: AuthContext) {
    // An estimate leaves the shop only after "Approve draft", also through this address.
    if (body.kind === 'quotation') await this.sales.assertCanEmail(body.id);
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
    const today = shopDate(this.clock.now(), s?.timeZone);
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
}
