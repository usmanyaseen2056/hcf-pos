import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { RequirePermission, SignedIn } from '../auth/access.js';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { zodDto } from '../common/zod-validation.pipe.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ADJUSTMENT_REASONS, InventoryService, type InventoryFilter } from './inventory.service.js';

const qty = z.number().int().min(1).max(100_000);
const pin = {
  approverId: z.uuid().nullish(),
  pin: z.string().max(10).nullish(),
};
const note = z
  .string()
  .trim()
  .max(500)
  .nullish()
  .transform((v) => v || null);

class TransferDto extends zodDto(
  z.object({
    fromLocationId: z.uuid(),
    toLocationId: z.uuid(),
    lines: z
      .array(z.object({ skuId: z.uuid(), quantity: qty }))
      .min(1)
      .max(200),
    note,
  }),
) {}
class AdjustmentDto extends zodDto(
  z.object({
    skuId: z.uuid(),
    locationId: z.uuid(),
    type: z.enum(['ADD', 'REMOVE', 'TO_DAMAGED']),
    quantity: qty,
    reason: z.enum(ADJUSTMENT_REASONS),
    note,
    ...pin,
  }),
) {}
class DecisionsDto extends zodDto(
  z.object({
    decisions: z
      .array(
        z.object({
          id: z.uuid(),
          decision: z.enum(['BACK_TO_SELLABLE', 'CLEARANCE', 'RETURN_TO_SUPPLIER', 'WRITE_OFF']),
        }),
      )
      .min(1)
      .max(200),
    ...pin,
  }),
) {}
const countLines = z
  .array(z.object({ skuId: z.uuid(), countedQty: z.number().int().min(0).max(100_000) }))
  .max(20_000);
class StartCountDto extends zodDto(
  z.object({ locationId: z.uuid(), categoryIds: z.array(z.uuid()).max(100) }),
) {}
class SaveCountDto extends zodDto(z.object({ lines: countLines })) {}
class ApproveCountDto extends zodDto(z.object({ lines: countLines, ...pin })) {}

const FILTERS: InventoryFilter[] = ['all', 'low', 'out', 'damaged', 'inactive'];

@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly inventory: InventoryService,
    private readonly prisma: PrismaService,
  ) {}

  /** Everyone signed in may look at stock; purchase cost only with SEE_COST_PROFIT. */
  @SignedIn()
  @Get()
  list(
    @Query('search') search: string | undefined,
    @Query('filter') filter: string | undefined,
    @Auth() auth: AuthContext,
  ) {
    const f = FILTERS.find((x) => x === filter) ?? 'all';
    return this.inventory.list({ search: search?.slice(0, 100), filter: f }, auth);
  }

  @SignedIn()
  @Get('locations')
  locations() {
    return this.prisma.location.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
  }

  @SignedIn()
  @Get('skus/:id')
  sku(@Param('id', ParseUUIDPipe) id: string, @Auth() auth: AuthContext) {
    return this.inventory.skuHistory(id, auth);
  }

  @RequirePermission('STOCK_MANAGE')
  @Post('transfers')
  transfer(@Body() body: TransferDto, @Auth() auth: AuthContext) {
    return this.inventory.transfer(body, auth);
  }

  @RequirePermission('STOCK_MANAGE')
  @Post('adjustments')
  adjust(@Body() body: AdjustmentDto, @Auth() auth: AuthContext) {
    return this.inventory.adjust(body, auth);
  }

  @RequirePermission('STOCK_MANAGE')
  @Get('damaged')
  damaged() {
    return this.inventory.damaged();
  }

  @RequirePermission('STOCK_MANAGE')
  @Post('damaged/decisions')
  @HttpCode(200)
  decide(@Body() body: DecisionsDto, @Auth() auth: AuthContext) {
    return this.inventory.decideDamaged(body, auth);
  }

  @RequirePermission('STOCK_MANAGE')
  @Get('counts/current')
  current(@Query('locationId', ParseUUIDPipe) locationId: string) {
    return this.inventory.currentCount(locationId).then((c) => c ?? { id: null });
  }

  @RequirePermission('STOCK_MANAGE')
  @Post('counts')
  startCount(@Body() body: StartCountDto, @Auth() auth: AuthContext) {
    return this.inventory.startCount(body, auth);
  }

  @RequirePermission('STOCK_MANAGE')
  @Put('counts/:id')
  saveCount(@Param('id', ParseUUIDPipe) id: string, @Body() body: SaveCountDto) {
    return this.inventory.saveCount(id, body.lines);
  }

  @RequirePermission('STOCK_MANAGE')
  @Post('counts/:id/approve')
  @HttpCode(200)
  approveCount(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApproveCountDto,
    @Auth() auth: AuthContext,
  ) {
    return this.inventory.approveCount(id, body, auth);
  }

  @RequirePermission('STOCK_MANAGE')
  @Post('counts/:id/cancel')
  @HttpCode(200)
  cancelCount(@Param('id', ParseUUIDPipe) id: string, @Auth() auth: AuthContext) {
    return this.inventory.cancelCount(id, auth);
  }
}
