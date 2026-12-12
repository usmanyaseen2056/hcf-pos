import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { RequirePermission } from '../auth/access.js';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { zodDto } from '../common/zod-validation.pipe.js';
import { DocumentsService } from '../sales/documents/documents.service.js';
import { EmailService } from '../sales/email.service.js';
import { FromRestockSchema, OrderSchema, OrdersService, ReceiveSchema } from './orders.service.js';
import {
  MAX_SUPPLIER_FILE_BYTES,
  SupplierFilesService,
  opensInBrowser,
} from './supplier-files.service.js';
import {
  BillSchema,
  SupplierPaymentSchema,
  SupplierReturnSchema,
  SupplierSchema,
  SuppliersService,
} from './suppliers.service.js';

class OrderDto extends zodDto(OrderSchema) {}
class ReceiveDto extends zodDto(ReceiveSchema) {}
class FromRestockDto extends zodDto(FromRestockSchema) {}
class SupplierDto extends zodDto(SupplierSchema) {}
class BillDto extends zodDto(BillSchema) {}
class SupplierPaymentDto extends zodDto(SupplierPaymentSchema) {}
class SupplierReturnDto extends zodDto(SupplierReturnSchema) {}
class StatusDto extends zodDto(z.object({ action: z.enum(['send', 'cancel', 'close']) })) {}
class VoidDto extends zodDto(
  z.object({ reason: z.string().trim().min(3, 'Write why the bill is void.').max(300) }),
) {}
class FileActiveDto extends zodDto(z.object({ isActive: z.boolean() })) {}
class EmailToDto extends zodDto(
  z.object({ to: z.email('Write a valid email address').max(120) }),
) {}

const uuidOrUndefined = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);

/**
 * Phase 08 — purchases and suppliers (SRS 7). Everything needs PURCHASING; anyone who has it sees
 * the purchase costs (owner 2026-12-02).
 */
@RequirePermission('PURCHASING')
@Controller('purchasing')
export class PurchasingController {
  constructor(
    private readonly orders: OrdersService,
    private readonly suppliers: SuppliersService,
    private readonly documents: DocumentsService,
    private readonly email: EmailService,
    private readonly files: SupplierFilesService,
  ) {}

  // ── Purchase orders ──────────────────────────────────────────────────────
  @Get('orders')
  listOrders(@Query('status') status?: string, @Query('supplierId') supplierId?: string) {
    return this.orders.list({ status, supplierId: uuidOrUndefined(supplierId) });
  }

  @Get('orders/:id')
  order(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.detail(id);
  }

  @Post('orders')
  createOrder(@Body() body: OrderDto, @Auth() auth: AuthContext) {
    return this.orders.create(body, auth);
  }

  @Put('orders/:id')
  updateOrder(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: OrderDto,
    @Auth() auth: AuthContext,
  ) {
    return this.orders.update(id, body, auth);
  }

  @Post('orders/:id/status')
  orderStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StatusDto,
    @Auth() auth: AuthContext,
  ) {
    return this.orders.setStatus(id, body.action, auth);
  }

  @Post('orders/:id/receive')
  receive(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReceiveDto,
    @Auth() auth: AuthContext,
  ) {
    return this.orders.receive(id, body, auth);
  }

  @Post('orders/from-restock')
  fromRestock(@Body() body: FromRestockDto, @Auth() auth: AuthContext) {
    return this.orders.fromRestock(body.quantities, auth);
  }

  @Get('orders/:id/pdf')
  async orderPdf(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const file = await this.documents.pdfOf('purchase-order', id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.bytes);
  }

  @Post('orders/:id/email')
  emailOrder(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: EmailToDto,
    @Auth() auth: AuthContext,
  ) {
    return this.email.queue({ kind: 'purchase-order', id, to: body.to }, auth);
  }

  @Get('orders/:id/email')
  emailStatus(@Param('id', ParseUUIDPipe) id: string) {
    return this.email.statusOf(id);
  }

  /** Today's GST rate, to pre-fill purchase orders, bills and supplier credits on screen. */
  @Get('gst')
  async gst() {
    return { gstPct: await this.orders.gstPct() };
  }

  @Get('items')
  items(@Query('supplierId') supplierId?: string, @Query('search') search?: string) {
    return this.orders.items(uuidOrUndefined(supplierId), search?.slice(0, 80));
  }

  @Get('low-stock')
  lowStock(@Query('supplierId', ParseUUIDPipe) supplierId: string, @Auth() auth: AuthContext) {
    return this.orders.lowStock(supplierId, auth);
  }

  @Get('special-orders')
  specialOrders(@Query('skuId', ParseUUIDPipe) skuId: string) {
    return this.orders.specialOrderChoices(skuId);
  }

  // ── Suppliers ────────────────────────────────────────────────────────────
  @Get('suppliers')
  listSuppliers(@Query('search') search?: string) {
    return this.suppliers.list(search?.slice(0, 80));
  }

  @Post('suppliers')
  addSupplier(@Body() body: SupplierDto, @Auth() auth: AuthContext) {
    return this.suppliers.create(body, auth);
  }

  @Put('suppliers/:id')
  updateSupplier(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SupplierDto,
    @Auth() auth: AuthContext,
  ) {
    return this.suppliers.update(id, body, auth);
  }

  @Get('suppliers/:id/ledger')
  ledger(@Param('id', ParseUUIDPipe) id: string) {
    return this.suppliers.ledger(id);
  }

  @Get('suppliers/:id/receipts-to-bill')
  receiptsToBill(@Param('id', ParseUUIDPipe) id: string) {
    return this.suppliers.receiptsToBill(id);
  }

  @Get('suppliers/:id/payments')
  supplierPayments(@Param('id', ParseUUIDPipe) id: string) {
    return this.suppliers.supplierPayments(id);
  }

  // ── Supplier files (client request 6) ───────────────────────────────────
  @Get('suppliers/:id/files')
  supplierFiles(@Param('id', ParseUUIDPipe) id: string) {
    return this.files.list(id);
  }

  @Post('suppliers/:id/files')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_SUPPLIER_FILE_BYTES + 1, files: 1 } }),
  )
  addSupplierFile(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined,
    @Body() body: { note?: unknown },
    @Auth() auth: AuthContext,
  ) {
    if (!file) throw new AppError('FILE_MISSING', 'Choose the file.', HttpStatus.BAD_REQUEST);
    const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 300) || null : null;
    return this.files.add(id, { bytes: file.buffer, originalName: file.originalname }, note, auth);
  }

  @Get('supplier-files/:fileId')
  async supplierFile(
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Query('download') download: string | undefined,
    @Res() res: Response,
  ) {
    const f = await this.files.read(fileId);
    const inline = download !== '1' && opensInBrowser(f.mimeType);
    const ascii = f.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '');
    res.setHeader('Content-Type', f.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-cache');
    if (f.mimeType.startsWith('image/'))
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
      );
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
    );
    res.send(f.bytes);
  }

  @Post('supplier-files/:fileId/active')
  setSupplierFileActive(
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Body() body: FileActiveDto,
    @Auth() auth: AuthContext,
  ) {
    return this.files.setActive(fileId, body.isActive, auth);
  }

  @Get('suppliers/:id/returnable')
  returnable(@Param('id', ParseUUIDPipe) id: string) {
    return this.suppliers.returnable(id);
  }

  // ── Bills, payments, returns ─────────────────────────────────────────────
  @Post('bills')
  addBill(@Body() body: BillDto, @Auth() auth: AuthContext) {
    return this.suppliers.addBill(body, auth);
  }

  @Post('bills/:id/void')
  voidBill(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: VoidDto,
    @Auth() auth: AuthContext,
  ) {
    return this.suppliers.voidBill(id, body.reason, auth);
  }

  @Get('payments')
  payments(@Query('supplierId') supplierId?: string) {
    return this.suppliers.payments(uuidOrUndefined(supplierId));
  }

  @Post('payments')
  pay(@Body() body: SupplierPaymentDto, @Auth() auth: AuthContext) {
    return this.suppliers.pay(body, auth);
  }

  @Get('returns')
  returns(@Query('supplierId') supplierId?: string) {
    return this.suppliers.returns(uuidOrUndefined(supplierId));
  }

  @Post('returns')
  createReturn(@Body() body: SupplierReturnDto, @Auth() auth: AuthContext) {
    return this.suppliers.createReturn(body, auth);
  }
}
