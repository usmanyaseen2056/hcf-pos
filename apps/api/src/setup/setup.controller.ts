import { Body, Controller, Get, Post } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../auth/access.js';
import { zodDto } from '../common/zod-validation.pipe.js';
import { SetupService } from './setup.service.js';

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
