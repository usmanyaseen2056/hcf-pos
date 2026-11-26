import { Module } from '@nestjs/common';
import { ActivityController } from '../activity/activity.controller.js';
import { DashboardController } from './dashboard.controller.js';

@Module({ controllers: [DashboardController, ActivityController] })
export class DashboardModule {}
