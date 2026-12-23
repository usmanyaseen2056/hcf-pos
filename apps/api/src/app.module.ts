import { Module } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { ApprovalsModule } from './approvals/approvals.module.js';
import { AuthModule } from './auth/auth.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';
import { ClockModule } from './common/clock.js';
import { ZodValidationPipe } from './common/zod-validation.pipe.js';
import { AppConfigModule } from './config.service.js';
import { loadConfig } from './config.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { DemoModule } from './demo/demo.module.js';
import { ExpensesModule } from './expenses/expenses.module.js';
import { TasksModule } from './tasks/tasks.module.js';
import { HealthModule } from './health/health.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { PurchasingModule } from './purchasing/purchasing.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { SalesModule } from './sales/sales.module.js';
import { SetupModule } from './setup/setup.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { UsersModule } from './users/users.module.js';

const config = loadConfig();

/** Never log secrets, even if a future change starts logging request bodies. */
export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'req.body.password',
  'req.body.currentPassword',
  'req.body.newPassword',
  'req.body.temporaryPassword',
  'req.body.pin',
];

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
        // Readable logs while developing; JSON lines in production.
        transport:
          config.NODE_ENV === 'development'
            ? { target: 'pino-pretty', options: { singleLine: true } }
            : undefined,
        redact: { paths: REDACTED_PATHS, remove: true },
      },
    }),
    AppConfigModule,
    ClockModule,
    PrismaModule,
    AuthModule,
    SetupModule,
    HealthModule,
    UsersModule,
    SettingsModule,
    ApprovalsModule,
    DashboardModule,
    CatalogModule,
    InventoryModule,
    ReportsModule,
    SalesModule,
    PurchasingModule,
    ExpensesModule,
    TasksModule,
    // The online demo (branch "demo"): its banner and "Reset demo data".
    DemoModule,
  ],
  providers: [
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
