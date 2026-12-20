import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { Public, RequirePermission } from '../auth/access.js';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { zodDto } from '../common/zod-validation.pipe.js';
import { MAX_LOGO_BYTES } from './logo.js';
import { sendImage } from '../assets/send-image.js';
import { SettingsService, type LogoKind } from './settings.service.js';

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v ? v : null));

class BusinessDto extends zodDto(
  z.object({
    businessName: text(120),
    addressLine: text(200),
    city: text(80),
    province: z.string().trim().length(2),
    postalCode: text(20),
    phone: optionalText(40),
    email: optionalText(120),
    // Printed on every invoice: the shop charges GST, so it may not be empty.
    gstNumber: text(40),
    returnPolicyText: text(2000),
    returnWindowDays: z.number().int().min(0).max(365).optional(),
    thankYouText: optionalText(500),
    // One line under the invoice totals; empty = not printed.
    invoiceNote: z.string().trim().max(200).optional(),
    timeZone: text(60),
    website: optionalText(200).optional(),
    paymentDueDays: z.number().int().min(0).max(365).optional(),
    thermalReceiptEnabled: z.boolean().optional(),
  }),
) {}
class TaxRateDto extends zodDto(
  z.object({
    ratePct: z.string().regex(/^\d{1,2}(\.\d{1,4})?$/, 'Use a number like 5 or 5.5'),
    effectiveFrom: z.iso.date(),
  }),
) {}
class DiscountsDto extends zodDto(
  z.object({
    minProfitPct: z
      .string()
      .regex(/^\d{1,3}(\.\d{1,2})?$/)
      .refine((v) => Number(v) <= 100, 'At most 100'),
    belowFloorAction: z.enum(['BLOCK', 'REQUIRE_PIN']),
    /** Who may approve a price below the minimum profit; older screens leave it unchanged. */
    belowFloorApprover: z.enum(['OWNER_ONLY', 'MANAGER_OR_OWNER']).optional(),
  }),
) {}
class DeliveryPersonDto extends zodDto(
  z.object({
    name: text(80),
    phone: optionalText(40),
    kind: z.enum(['IN_HOUSE', 'COMPANY']),
    // Delivery companies (client request 8); optional for our own drivers too.
    email: z
      .union([z.email('Write a valid email address').max(120), z.literal('')])
      .nullish()
      .transform((v) => (v === undefined ? undefined : v || null)),
    address: optionalText(200).optional(),
    notes: optionalText(500).optional(),
    defaultPay: z
      .string()
      .regex(/^\d{1,7}(\.\d{1,2})?$/)
      .nullable(),
    isActive: z.boolean(),
  }),
) {}

@Controller()
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  /** Business name, time zone and logo flag — needed before anyone signs in. */
  @Public()
  @Get('settings/public')
  publicInfo() {
    return this.settings.publicInfo();
  }

  /** The logo, served as an image only: no scripts may run even if it is an SVG. */
  @Public()
  @Get('assets/logo')
  async logo(@Res() res: Response) {
    await this.sendLogo(res, 'screen');
  }

  /** The logo for printed documents (PNG/JPG; the screen logo if none was uploaded). */
  @Public()
  @Get('assets/print-logo')
  async printLogo(@Res() res: Response) {
    await this.sendLogo(res, 'print');
  }

  private async sendLogo(res: Response, kind: LogoKind) {
    const logo = await this.settings.logo(kind);
    if (!logo) throw new AppError('NOT_FOUND', 'No logo has been uploaded.', HttpStatus.NOT_FOUND);
    sendImage(res, logo);
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Get('settings/business')
  business() {
    return this.settings.business();
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Put('settings/business')
  async saveBusiness(@Body() body: BusinessDto, @Auth() auth: AuthContext) {
    await this.settings.saveBusiness(body, auth);
    return { saved: true };
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Get('settings/counters')
  counters() {
    return this.settings.counters();
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Post('settings/logo')
  @UseInterceptors(FileInterceptor('logo', { limits: { fileSize: MAX_LOGO_BYTES + 1, files: 1 } }))
  async uploadLogo(
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Auth() auth: AuthContext,
  ) {
    if (!file) throw new AppError('LOGO_MISSING', 'Choose a logo file.', HttpStatus.BAD_REQUEST);
    await this.settings.uploadLogo(file.buffer, 'screen', auth);
    return { saved: true };
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Post('settings/print-logo')
  @UseInterceptors(FileInterceptor('logo', { limits: { fileSize: MAX_LOGO_BYTES + 1, files: 1 } }))
  async uploadPrintLogo(
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Auth() auth: AuthContext,
  ) {
    if (!file) throw new AppError('LOGO_MISSING', 'Choose a logo file.', HttpStatus.BAD_REQUEST);
    await this.settings.uploadLogo(file.buffer, 'print', auth);
    return { saved: true };
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Get('settings/tax-rates')
  taxRates() {
    return this.settings.taxRates();
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Post('settings/tax-rates')
  async addTaxRate(@Body() body: TaxRateDto, @Auth() auth: AuthContext) {
    await this.settings.addTaxRate(body, auth);
    return { saved: true };
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Get('settings/discounts')
  discounts() {
    return this.settings.discounts();
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Put('settings/discounts')
  async saveDiscounts(@Body() body: DiscountsDto, @Auth() auth: AuthContext) {
    await this.settings.saveDiscounts(body, auth);
    return { saved: true };
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Get('settings/delivery-people')
  deliveryPeople() {
    return this.settings.deliveryPeople();
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Post('settings/delivery-people')
  async addDeliveryPerson(@Body() body: DeliveryPersonDto, @Auth() auth: AuthContext) {
    // The id lets the sale screen select the company it has just added.
    const { id } = await this.settings.saveDeliveryPerson(null, body, auth);
    return { saved: true, id };
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Put('settings/delivery-people/:id')
  async saveDeliveryPerson(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DeliveryPersonDto,
    @Auth() auth: AuthContext,
  ) {
    await this.settings.saveDeliveryPerson(id, body, auth);
    return { saved: true };
  }
}
