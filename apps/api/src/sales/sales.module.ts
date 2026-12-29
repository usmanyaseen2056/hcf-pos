import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { StockModule } from '../stock/stock.module.js';
import { CustomersService } from './customers.service.js';
import { DeliveriesService } from './deliveries.service.js';
import { DocumentsService } from './documents/documents.service.js';
import { PdfService } from './documents/pdf.service.js';
import { EmailService } from './email.service.js';
import { FinanceService } from './finance.service.js';
import { CancelPiecesService } from './cancel-pieces.service.js';
import { EditOrderService } from './edit-order.service.js';
import { InvoicesService } from './invoices.service.js';
import { JobsService } from './jobs.service.js';
import { PaymentsService } from './payments.service.js';
import { ReturnsService } from './returns.service.js';
import { SalesController } from './sales.controller.js';
import { SalesService } from './sales.service.js';
import { ServicesService } from './services.service.js';

/** Phases 05–06: customers, the sale screen, payments, invoices, documents, deliveries, email. */
@Module({
  imports: [StockModule, ApprovalsModule, SettingsModule],
  controllers: [SalesController],
  providers: [
    CustomersService,
    PaymentsService,
    DeliveriesService,
    SalesService,
    InvoicesService,
    CancelPiecesService,
    EditOrderService,
    PdfService,
    DocumentsService,
    EmailService,
    JobsService,
    ReturnsService,
    FinanceService,
    ServicesService,
  ],
  exports: [EmailService, PdfService, DocumentsService, FinanceService, DeliveriesService],
})
export class SalesModule {}
