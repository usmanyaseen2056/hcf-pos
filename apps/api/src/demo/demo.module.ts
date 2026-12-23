/**
 * The online demo's endpoints (branch "demo"): "is this the demo?" for the banner, and
 * "Reset demo data" for the demo Owner. With DEMO_MODE off the reset does not exist (404).
 */
import { Controller, Get, HttpCode, HttpStatus, Module, Post } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { Public, SignedIn } from '../auth/access.js';
import { AppError } from '../common/app-error.js';
import { AppConfigService } from '../config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { resetDemo } from './demo-database.js';

let resetting = false;

@Controller('demo')
export class DemoController {
  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {}

  @Public()
  @Get()
  status() {
    return { demo: this.config.values.DEMO_MODE === 'true' };
  }

  /** Everything back to the sample data; everyone is signed out. Demo Owner only. */
  @SignedIn()
  @Post('reset')
  @HttpCode(200)
  async reset(@Auth() auth: AuthContext) {
    if (this.config.values.DEMO_MODE !== 'true')
      throw new AppError('NOT_FOUND', 'Not found.', HttpStatus.NOT_FOUND);
    if (auth.roleName !== 'Owner')
      throw new AppError('FORBIDDEN', 'Only the Owner can reset the demo.', HttpStatus.FORBIDDEN);
    if (resetting)
      throw new AppError('BUSY', 'The demo is being reset. Wait a moment.', HttpStatus.CONFLICT);
    resetting = true;
    try {
      await resetDemo(this.prisma, this.config.values);
    } finally {
      resetting = false;
    }
    return { reset: true };
  }
}

@Module({ controllers: [DemoController] })
export class DemoModule {}

/** In the demo, backups and Google Drive only show their screens: no backup, no connecting. */
export function blockDemoOffFeatures(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  res.status(403).json({
    code: 'DEMO_OFF',
    message: 'Backups and Google Drive are turned off in the online demo.',
  });
}
