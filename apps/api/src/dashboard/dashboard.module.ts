import { Module } from '@nestjs/common';
import { ActivityController } from '../activity/activity.controller.js';
import { BackupModule } from '../backup/backup.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { SalesModule } from '../sales/sales.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { DashboardController } from './dashboard.controller.js';

@Module({
  imports: [InventoryModule, ReportsModule, TasksModule, BackupModule, SalesModule],
  controllers: [DashboardController, ActivityController],
})
export class DashboardModule {}
