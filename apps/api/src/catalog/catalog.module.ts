import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module.js';
import { CatalogController } from './catalog.controller.js';
import { CategoriesService } from './categories.service.js';
import { ImportService } from './import/import.service.js';
import { ProductsService } from './products.service.js';
import { SetsService } from './sets.service.js';

@Module({
  imports: [StockModule],
  controllers: [CatalogController],
  providers: [CategoriesService, ProductsService, SetsService, ImportService],
  exports: [SetsService],
})
export class CatalogModule {}
