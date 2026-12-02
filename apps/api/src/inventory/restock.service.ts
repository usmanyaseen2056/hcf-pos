/**
 * The Re-stock list (Inventory → Re-stock): every active SKU that is out, at or below its low-stock
 * alert, or blocking a set, with the suggested quantity (calculations.md §15), grouped by supplier.
 * Last purchase cost only with SEE_COST_PROFIT.
 */
import { Injectable } from '@nestjs/common';
import { restockSuggestion, type RestockReason } from '@hcf/core';
import ExcelJS from 'exceljs';
import type { AuthContext } from '../auth/auth-context.js';
import { Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadInventory, type InventoryRow, type SkuStock } from './stock-view.js';

const SOLD_DAYS = 30;

export interface RestockLine {
  skuId: string;
  code: string;
  productId: string;
  product: string;
  variant: string;
  /** Set pieces only ("Chair"); null for single items. */
  piece: string | null;
  supplier: string | null;
  /** Units at each location, damaged ones included (as on the Inventory list). */
  showroom: number;
  warehouse: number;
  /** Damaged units: there, but never for sale. */
  damaged: number;
  reserved: number;
  available: number;
  lowStockLevel: number;
  restockLevel: number;
  target: number;
  soldLast30Days: number;
  /** Ordered from the supplier and not received yet (open purchase orders, Phase 08). */
  onOrder: number;
  suggested: number;
  reasons: RestockReason[];
  /** "Set blocked: Chair (Grey) out of stock". */
  blocked: string[];
  /** Only with SEE_COST_PROFIT: the latest goods-in cost, or the product's purchase cost. */
  lastCost?: string;
}

export interface RestockGroup {
  supplier: string | null;
  lines: RestockLine[];
}

/** Why a set size cannot be sold, written on the piece that blocks it. */
function blockedMessages(row: InventoryRow, sku: SkuStock): string[] {
  if (row.sellAs !== 'SET') return [];
  const name = `${sku.piece} (${row.variant})`;
  return row.setSizes.flatMap((size) => {
    const c = size.components.find((x) => x.pieceId === sku.pieceId);
    if (!c || sku.available >= c.quantity) return [];
    const prefix = row.setSizes.length > 1 ? `${size.name} blocked` : 'Set blocked';
    if (sku.available <= 0) return [`${prefix}: ${name} out of stock`];
    return [`${prefix}: needs ${c.quantity} × ${name}, only ${sku.available} available`];
  });
}

/**
 * Units on purchase orders not received yet (calculations.md §15 "onOrder"): ordered − received on
 * every line of a Draft, Sent or Partly received order. A draft counts, so a list turned into draft
 * orders is not suggested a second time.
 */
export async function onOrderBySku(
  db: Pick<PrismaService, '$queryRaw'>,
  skuIds?: string[],
): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<{ skuId: string; qty: number }[]>`
    SELECT l."skuId", sum(l.quantity - l."receivedQty")::int AS qty
    FROM "PurchaseOrderLine" l JOIN "PurchaseOrder" o ON o.id = l."poId"
    WHERE o.status IN ('DRAFT', 'SENT', 'PARTIALLY_RECEIVED')
      AND (${skuIds ?? null}::uuid[] IS NULL OR l."skuId" = ANY(${skuIds ?? null}::uuid[]))
    GROUP BY l."skuId"
    HAVING sum(l.quantity - l."receivedQty") > 0`;
  return new Map(rows.map((r) => [r.skuId, r.qty]));
}

@Injectable()
export class RestockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  async list(
    viewer: AuthContext,
  ): Promise<{ asOf: string; count: number; groups: RestockGroup[] }> {
    const seeCost = viewer.permissions.has('SEE_COST_PROFIT');
    const rows = (await loadInventory(this.prisma, { isActive: true }, 100_000)).filter(
      (r) => r.active,
    );
    const ordered = await onOrderBySku(this.prisma);
    const candidates = rows.flatMap((row) =>
      row.skus
        .filter((s) => s.isActive)
        .map((sku) => ({
          row,
          sku,
          r: restockSuggestion({
            available: sku.available,
            onOrder: ordered.get(sku.skuId) ?? 0,
            lowStockLevel: sku.lowStockLevel,
            restockLevel: sku.restockLevel,
            setNeed: sku.setNeed,
          }),
        }))
        .filter((x) => x.r.needed),
    );
    const ids = candidates.map((x) => x.sku.skuId);
    const [sold, costs] = await Promise.all([
      this.soldSince(ids),
      seeCost ? this.lastCosts(ids) : null,
    ]);

    const lines: RestockLine[] = candidates.map(({ row, sku, r }) => ({
      skuId: sku.skuId,
      code: sku.code,
      productId: row.productId,
      product: row.product,
      variant: row.variant,
      piece: row.sellAs === 'SET' ? sku.piece : null,
      supplier: row.supplier,
      showroom: sku.showroom + sku.showroomDamaged,
      warehouse: sku.warehouse + sku.warehouseDamaged,
      damaged: sku.damaged,
      reserved: sku.reserved,
      available: sku.available,
      lowStockLevel: sku.lowStockLevel,
      restockLevel: sku.restockLevel,
      target: r.target,
      soldLast30Days: sold.get(sku.skuId) ?? 0,
      onOrder: ordered.get(sku.skuId) ?? 0,
      suggested: r.suggested,
      reasons: r.reasons,
      blocked: blockedMessages(row, sku),
      ...(costs ? { lastCost: costs.get(sku.skuId) ?? sku.avgCost } : {}),
    }));

    const suppliers = [...new Set(lines.map((l) => l.supplier))].sort((a, b) =>
      a === null ? 1 : b === null ? -1 : a.localeCompare(b),
    );
    const groups = suppliers.map((supplier) => ({
      supplier,
      lines: lines
        .filter((l) => l.supplier === supplier)
        .sort(
          (a, b) =>
            a.product.localeCompare(b.product) ||
            a.variant.localeCompare(b.variant) ||
            (a.piece ?? '').localeCompare(b.piece ?? ''),
        ),
    }));
    return { asOf: this.clock.now().toISOString(), count: lines.length, groups };
  }

  /** Units sold in the last 30 days (returns taken off). 0 until invoices exist (Phase 05). */
  private async soldSince(skuIds: string[]): Promise<Map<string, number>> {
    if (skuIds.length === 0) return new Map();
    const since = new Date(this.clock.now().getTime() - SOLD_DAYS * 24 * 60 * 60 * 1000);
    const rows = await this.prisma.$queryRaw<{ skuId: string; sold: number }[]>`
      SELECT c."skuId", sum(c.quantity - c."returnedQty")::int AS sold
      FROM "InvoiceLineComponent" c
      JOIN "InvoiceLine" l ON l.id = c."lineId"
      JOIN "Invoice" i ON i.id = l."invoiceId"
      WHERE i."issuedAt" >= ${since} AND i.status <> 'CANCELLED'
        AND c."skuId" = ANY(${skuIds}::uuid[])
      GROUP BY c."skuId"`;
    return new Map(rows.map((r) => [r.skuId, r.sold]));
  }

  /** The cost on the latest goods-in line of each SKU. */
  async lastCosts(skuIds: string[]): Promise<Map<string, string>> {
    if (skuIds.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<{ skuId: string; cost: string }[]>`
      SELECT DISTINCT ON (gl."skuId") gl."skuId", gl."unitCost"::text AS cost
      FROM "GoodsReceiptLine" gl JOIN "GoodsReceipt" g ON g.id = gl."receiptId"
      WHERE gl."skuId" = ANY(${skuIds}::uuid[])
      ORDER BY gl."skuId", g."receivedAt" DESC, g.number DESC`;
    return new Map(rows.map((r) => [r.skuId, r.cost]));
  }

  /** The whole list as Excel; `quantities` are the suggestions as changed on screen. */
  async excel(viewer: AuthContext, quantities: Record<string, number> = {}): Promise<Buffer> {
    const r = await this.list(viewer);
    const seeCost = viewer.permissions.has('SEE_COST_PROFIT');
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Home Comfort POS';
    const sheet = wb.addWorksheet('Re-stock');
    sheet.addRow(['Re-stock list', `As of ${r.asOf.slice(0, 16).replace('T', ' ')} UTC`]).font = {
      bold: true,
    };
    sheet.addRow([`${r.count} item${r.count === 1 ? '' : 's'}`]);
    const head = [
      'SKU',
      'Item',
      'Showroom',
      'Warehouse',
      'Available',
      `Sold last ${SOLD_DAYS} days`,
      'On order',
      'Order qty',
      ...(seeCost ? ['Last purchase cost'] : []),
      'Note',
    ];
    for (const g of r.groups) {
      sheet.addRow([]);
      sheet.addRow([`Supplier: ${g.supplier ?? 'No supplier'}`]).font = { bold: true };
      sheet.addRow(head).font = { bold: true };
      for (const l of g.lines) {
        const qty = quantities[l.skuId] ?? l.suggested;
        sheet.addRow([
          l.code,
          [l.product, l.piece, l.variant].filter(Boolean).join(' · '),
          l.showroom,
          l.warehouse,
          l.available,
          l.soldLast30Days,
          l.onOrder,
          qty,
          // Excel keeps numbers as its own floating point; the cost is only shown there.
          ...(seeCost ? [Number(l.lastCost)] : []),
          l.blocked.join('; '),
        ]);
      }
    }
    if (seeCost) sheet.getColumn(9).numFmt = '$#,##0.00';
    sheet.columns.forEach((col, i) => (col.width = i === 1 ? 44 : i === head.length - 1 ? 50 : 13));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
