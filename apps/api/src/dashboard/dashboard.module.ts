import { Module } from '@nestjs/common';
import { ActivityController } from '../activity/activity.controller.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { DashboardController } from './dashboard.controller.js';

@Module({ imports: [InventoryModule], controllers: [DashboardController, ActivityController] })
export class DashboardModule {}
