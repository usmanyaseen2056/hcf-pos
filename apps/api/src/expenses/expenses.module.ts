import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Module,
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
import { sendImage } from '../assets/send-image.js';
import { RequirePermission } from '../auth/access.js';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { zodDto } from '../common/zod-validation.pipe.js';
import {
  CategorySchema,
  ExpenseSchema,
  ExpensesService,
  MAX_RECEIPT_BYTES,
  VoidSchema,
} from './expenses.service.js';

class ExpenseDto extends zodDto(ExpenseSchema) {}
class VoidDto extends zodDto(VoidSchema) {}
class CategoryDto extends zodDto(CategorySchema) {}
class GstDto extends zodDto(
  z.object({
    amountTotal: z
      .string()
      .trim()
      .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Use an amount like 27.35'),
    date: z.iso.date(),
  }),
) {}

/** Phase 09: expenses (SRS 8). */
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @RequirePermission('EXPENSE_ADD', 'REPORTS_ALL')
  @Get()
  list(@Query() q: { from?: string; to?: string }, @Auth() auth: AuthContext) {
    return this.expenses.list(q, auth);
  }

  @RequirePermission('EXPENSE_ADD')
  @Get('form')
  form() {
    return this.expenses.form();
  }

  @RequirePermission('EXPENSE_ADD')
  @Post('gst')
  @HttpCode(200)
  gst(@Body() body: GstDto) {
    return this.expenses.gstFor(body.amountTotal, body.date);
  }

  @RequirePermission('EXPENSE_ADD')
  @Post()
  create(@Body() body: ExpenseDto, @Auth() auth: AuthContext) {
    return this.expenses.create(body, auth);
  }

  /** Never deleted: the Owner voids an expense with a reason. */
  @RequirePermission('SETTINGS_MANAGE')
  @Post(':id/void')
  @HttpCode(200)
  void(@Param('id', ParseUUIDPipe) id: string, @Body() body: VoidDto, @Auth() auth: AuthContext) {
    return this.expenses.void(id, body.reason, auth);
  }

  @RequirePermission('EXPENSE_ADD')
  @Post(':id/receipt')
  @UseInterceptors(
    FileInterceptor('receipt', { limits: { fileSize: MAX_RECEIPT_BYTES + 1, files: 1 } }),
  )
  receiptUpload(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Auth() auth: AuthContext,
  ) {
    if (!file)
      throw new AppError('RECEIPT_MISSING', 'Choose the receipt photo.', HttpStatus.BAD_REQUEST);
    return this.expenses.attachReceipt(id, file.buffer, auth);
  }

  @RequirePermission('EXPENSE_ADD', 'REPORTS_ALL')
  @Get(':id/receipt')
  async receipt(
    @Param('id', ParseUUIDPipe) id: string,
    @Auth() auth: AuthContext,
    @Res() res: Response,
  ) {
    sendImage(res, await this.expenses.receipt(id, auth));
  }

  // ── Categories (Owner; Settings → Categories) ────────────────────────
  @RequirePermission('SETTINGS_MANAGE')
  @Get('categories/all')
  categories() {
    return this.expenses.categories();
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Post('categories')
  addCategory(@Body() body: CategoryDto, @Auth() auth: AuthContext) {
    return this.expenses.saveCategory(null, body, auth);
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Put('categories/:id')
  saveCategory(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CategoryDto,
    @Auth() auth: AuthContext,
  ) {
    return this.expenses.saveCategory(id, body, auth);
  }
}

@Module({
  controllers: [ExpensesController],
  providers: [ExpensesService],
})
export class ExpensesModule {}
