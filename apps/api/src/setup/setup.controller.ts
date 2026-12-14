import { Body, Controller, Get, Post } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../auth/access.js';
import { zodDto } from '../common/zod-validation.pipe.js';
import { SetupService } from './setup.service.js';

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

class CreateFirstOwnerDto extends zodDto(
  z.object({
    fullName: z.string().trim().min(1).max(100),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9._-]{2,40}$/, '2–40 letters, digits, . _ -'),
    password: z.string().min(8).max(200),
    workstationName: z.string().trim().min(1).max(40).default('PC-1'),
    /** Printed on every document. */
    business: z.object({
      businessName: text(120),
      addressLine: text(200),
      city: text(80),
      province: z.string().trim().toUpperCase().length(2),
      postalCode: text(20),
      gstNumber: text(40),
      phone: optionalText(40),
      email: optionalText(120),
      website: optionalText(200),
    }),
    /** The shop's first invoice number; left out = the one given to the installer. */
    startingInvoiceNumber: z.number().int().min(1).max(999_999_999).optional(),
  }),
) {}

@Public()
@Controller('setup')
export class SetupController {
  constructor(private readonly setup: SetupService) {}

  @Get('status')
  status() {
    return this.setup.status();
  }

  @Post('owner')
  async owner(@Body() body: CreateFirstOwnerDto) {
    await this.setup.createOwner(body);
    return { created: true };
  }
}
