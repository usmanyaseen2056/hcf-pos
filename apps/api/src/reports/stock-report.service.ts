import { Injectable } from '@nestjs/common';
import { money, round2, sum, shopDateTime } from '@hcf/core';
import ExcelJS from 'exceljs';
import type { AuthContext } from '../auth/auth-context.js';
import { Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadInventory } from '../inventory/stock-view.js';
import { onOrderBySku } from '../inventory/restock.service.js';

/** Stock value & low stock (StockReport mock-up), as of now. Values at cost need SEE_COST_PROFIT. */
@Injectable()
export class StockReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  async report(viewer: AuthContext) {
    const seeCost = viewer.permissions.has('SEE_COST_PROFIT');
    const rows = (await loadInventory(this.prisma, { isActive: true }, 100_000)).filter(
      (r) => r.active,
    );
    const skus = rows.flatMap((r) =>
      r.skus.filter((s) => s.isActive).map((s) => ({ ...s, row: r })),
    );
    const units = (s: { showroom: number; warehouse: number }) => s.showroom + s.warehouse;

    const categories = [...new Set(rows.map((r) => r.category))].sort();
    const byCategory = categories.map((category) => {
      const list = skus.filter((s) => s.row.category === category);
      return {
        category,
        variants: rows.filter((r) => r.category === category).length,
        showroom: list.reduce((t, s) => t + s.showroom, 0),
        warehouse: list.reduce((t, s) => t + s.warehouse, 0),
        units: list.reduce((t, s) => t + units(s), 0),
        damaged: list.reduce((t, s) => t + s.damaged, 0),
        lowStock: list.filter((s) => s.state !== 'ok').length,
        ...(seeCost
          ? {
              valueAtCost: round2(sum(list.map((s) => money(s.avgCost).times(units(s))))).toFixed(
                2,
              ),
            }
          : {}),
      };
    });
    const onOrder = await onOrderBySku(this.prisma);
    const reservedAtCost = round2(sum(skus.map((s) => money(s.avgCost).times(s.reserved))));
    return {
      asOf: this.clock.now().toISOString(),
      totals: {
        variants: rows.length,
        showroom: byCategory.reduce((t, c) => t + c.showroom, 0),
        warehouse: byCategory.reduce((t, c) => t + c.warehouse, 0),
        units: byCategory.reduce((t, c) => t + c.units, 0),
        damaged: byCategory.reduce((t, c) => t + c.damaged, 0),
        lowStock: byCategory.reduce((t, c) => t + c.lowStock, 0),
        valueAtPrice: round2(sum(skus.map((s) => money(s.price).times(units(s))))).toFixed(2),
        reservedUnits: skus.reduce((t, s) => t + s.reserved, 0),
        ...(seeCost
          ? {
              valueAtCost: round2(sum(skus.map((s) => money(s.avgCost).times(units(s))))).toFixed(
                2,
              ),
              reservedAtCost: reservedAtCost.toFixed(2),
            }
          : {}),
      },
      byCategory,
      reorder: skus
        .filter((s) => s.state !== 'ok')
        .sort((a, b) => a.available - b.available || a.code.localeCompare(b.code))
        .map((s) => ({
          skuId: s.skuId,
          code: s.code,
          item: `${s.row.product} · ${s.row.variant}`,
          available: s.available,
          minimum: s.lowStockLevel,
          showroom: s.showroom,
          warehouse: s.warehouse,
          /** Ordered and not received yet on open purchase orders (Phase 08). */
          onOrder: onOrder.get(s.skuId) ?? null,
        })),
    };
  }

  async excel(viewer: AuthContext): Promise<Buffer> {
    const r = await this.report(viewer);
    const seeCost = viewer.permissions.has('SEE_COST_PROFIT');
    const settings = await this.prisma.businessSettings.findUnique({ where: { id: 1 } });
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Home Comfort POS';
    const sheet = wb.addWorksheet('Stock value');
    sheet.addRow([
      'Stock value & low stock',
      `As of ${shopDateTime(new Date(r.asOf), settings?.timeZone)}`,
    ]);
    sheet.addRow([]);
    const head = [
      'Category',
      'Variants',
      'Showroom',
      'Warehouse',
      'Units on hand',
      'Damaged',
      'Low stock',
    ];
    sheet.addRow(seeCost ? [...head, 'Value at cost'] : head).font = { bold: true };
    for (const c of r.byCategory) {
      const row = [c.category, c.variants, c.showroom, c.warehouse, c.units, c.damaged, c.lowStock];
      // Excel keeps numbers as its own floating point; amounts are only shown there, never added up here.
      sheet.addRow(seeCost ? [...row, Number(c.valueAtCost)] : row);
    }
    const t = r.totals;
    const total = ['Total', t.variants, t.showroom, t.warehouse, t.units, t.damaged, t.lowStock];
    sheet.addRow(seeCost ? [...total, Number(t.valueAtCost)] : total).font = { bold: true };
    sheet.getColumn(8).numFmt = '$#,##0.00';
    sheet.addRow([]);
    sheet.addRow(['Low stock — reorder list']).font = { bold: true };
    sheet.addRow([
      'SKU',
      'Item',
      'Available',
      'Minimum',
      'Showroom',
      'Warehouse',
      'On order',
    ]).font = { bold: true };
    for (const x of r.reorder) {
      sheet.addRow([
        x.code,
        x.item,
        x.available,
        x.minimum,
        x.showroom,
        x.warehouse,
        x.onOrder ?? '—',
      ]);
    }
    sheet.columns.forEach((col, i) => (col.width = i === 1 ? 40 : 14));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
