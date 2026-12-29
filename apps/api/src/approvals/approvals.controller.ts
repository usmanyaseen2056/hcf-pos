import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { SignedIn } from '../auth/access.js';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { zodDto } from '../common/zod-validation.pipe.js';
import { ApprovalsService } from './approvals.service.js';

class ApproveDto extends zodDto(
  z.object({
    approverId: z.uuid(),
    pin: z.string().max(10),
    action: z.string().min(1).max(60),
    details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  }),
) {}

@SignedIn()
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  /** ?for=STOCK_MANAGE lists who may approve stock changes; default: discounts and returns. */
  @Get('approvers')
  approvers(@Query('for') permission?: string, @Query('ownerOnly') ownerOnly?: string) {
    return this.approvals.approvers(
      permission === 'STOCK_MANAGE' || permission === 'RETURNS' || permission === 'EDIT_ORDER'
        ? permission
        : 'APPROVE_DISCOUNT',
      ownerOnly === '1',
    );
  }

  @Post()
  @HttpCode(200)
  approve(@Body() body: ApproveDto, @Auth() auth: AuthContext) {
    return this.approvals.approve(body, auth);
  }
}
