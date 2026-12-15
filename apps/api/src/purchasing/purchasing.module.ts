import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import { SalesModule } from '../sales/sales.module.js';
import { StockModule } from '../stock/stock.module.js';
import { OrdersService } from './orders.service.js';
import { PurchasingController } from './purchasing.controller.js';
import { SupplierFilesService } from './supplier-files.service.js';
import { SuppliersService } from './suppliers.service.js';

/** Phase 08: suppliers, purchase orders, goods in, supplier bills, payments and returns. */
@Module({
  imports: [StockModule, InventoryModule, SalesModule],
  controllers: [PurchasingController],
  providers: [OrdersService, SuppliersService, SupplierFilesService],
})
export class PurchasingModule {}
