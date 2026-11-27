import { Controller, Get, Module, Res } from '@nestjs/common';
import type { Response } from 'express';
import { RequirePermission } from '../auth/access.js';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { StockReportService } from './stock-report.service.js';

@Controller('reports')
export class ReportsController {
  constructor(private readonly stock: StockReportService) {}

  @RequirePermission('REPORTS_ALL')
  @Get('stock')
  stockReport(@Auth() auth: AuthContext) {
    return this.stock.report(auth);
  }

  @RequirePermission('REPORTS_ALL')
  @Get('stock.xlsx')
  async stockExcel(@Auth() auth: AuthContext, @Res() res: Response) {
    const bytes = await this.stock.excel(auth);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="stock-value.xlsx"');
    res.send(bytes);
  }
}

@Module({ controllers: [ReportsController], providers: [StockReportService] })
export class ReportsModule {}
