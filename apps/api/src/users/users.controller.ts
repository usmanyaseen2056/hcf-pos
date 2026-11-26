import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { z } from 'zod';
import { RequirePermission } from '../auth/access.js';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { zodDto } from '../common/zod-validation.pipe.js';
import { UsersService } from './users.service.js';

const role = z.enum(['Owner', 'Manager', 'Cashier']);
const percent = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Use a number like 10 or 12.5')
  .refine((v) => Number(v) <= 100, 'At most 100');

class CreateUserDto extends zodDto(
  z.object({
    fullName: z.string().trim().min(1).max(100),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9._-]{2,40}$/, '2–40 letters, digits, . _ -'),
    role,
    temporaryPassword: z.string().max(200),
    pin: z.string().max(10).optional(),
    discountLimitPct: percent,
    canAccessRemote: z.boolean().default(false),
    email: z.email().nullable().optional(),
  }),
) {}
class UpdateUserDto extends zodDto(
  z.object({
    fullName: z.string().trim().min(1).max(100).optional(),
    role: role.optional(),
    discountLimitPct: percent.optional(),
    canAccessRemote: z.boolean().optional(),
    email: z.email().nullable().optional(),
  }),
) {}
class PasswordDto extends zodDto(z.object({ temporaryPassword: z.string().max(200) })) {}
class PinDto extends zodDto(z.object({ pin: z.string().max(10) })) {}
class PermissionsDto extends zodDto(
  z.object({ overrides: z.record(z.string(), z.boolean().nullable()) }),
) {}

/** Users screen — Owner only (Settings & users permission). */
@RequirePermission('SETTINGS_MANAGE')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list() {
    return this.users.list();
  }

  @Post()
  create(@Body() body: CreateUserDto, @Auth() auth: AuthContext) {
    return this.users.create(body, auth);
  }

  @Patch(':id')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateUserDto,
    @Auth() auth: AuthContext,
  ) {
    await this.users.update(id, body, auth);
    return { saved: true };
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  async deactivate(@Param('id', ParseUUIDPipe) id: string, @Auth() auth: AuthContext) {
    await this.users.setActive(id, false, auth);
    return { saved: true };
  }

  @Post(':id/activate')
  @HttpCode(200)
  async activate(@Param('id', ParseUUIDPipe) id: string, @Auth() auth: AuthContext) {
    await this.users.setActive(id, true, auth);
    return { saved: true };
  }

  @Post(':id/reset-password')
  @HttpCode(200)
  async resetPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PasswordDto,
    @Auth() auth: AuthContext,
  ) {
    await this.users.resetPassword(id, body.temporaryPassword, auth);
    return { saved: true };
  }

  @Post(':id/pin')
  @HttpCode(200)
  async setPin(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PinDto,
    @Auth() auth: AuthContext,
  ) {
    await this.users.setPin(id, body.pin, auth);
    return { saved: true };
  }

  @Post(':id/unlock')
  @HttpCode(200)
  async unlock(@Param('id', ParseUUIDPipe) id: string, @Auth() auth: AuthContext) {
    await this.users.unlock(id, auth);
    return { saved: true };
  }

  @Put(':id/permissions')
  async permissions(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PermissionsDto,
    @Auth() auth: AuthContext,
  ) {
    await this.users.setPermissions(id, body.overrides, auth);
    return { saved: true };
  }
}
