import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { StockModule } from '../stock/stock.module.js';
import { InventoryController } from './inventory.controller.js';
import { InventoryService } from './inventory.service.js';
import { RestockService } from './restock.service.js';

@Module({
  imports: [StockModule, ApprovalsModule],
  controllers: [InventoryController],
  providers: [InventoryService, RestockService],
  exports: [RestockService],
})
export class InventoryModule {}
