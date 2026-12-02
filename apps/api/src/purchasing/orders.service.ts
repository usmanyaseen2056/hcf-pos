/**
 * Purchase orders and goods in (SRS 7, calculations.md §10, §15, §16).
 *  - A purchase order is Draft → Sent → Partly received → Received; Draft/Sent can be cancelled and a
 *    partly received one closed (the rest will not come). It can be changed until goods arrive.
 *  - Goods in (GR-n) adds good units to Showroom or Warehouse and damaged units to Damaged stock, and
 *    updates each SKU's weighted average cost from the good units only.
 *  - "On order" on the Re-stock list = ordered − received on open orders.
 * Costs are shown to anyone with PURCHASING (owner 2026-12-02).
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  checkReceive,
  money,
  purchaseTotals,
  round2,
  taxRateOn,
  weightedAverageCost,
} from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { DEFAULT_TIME_ZONE, shopDate } from '../common/shop-time.js';
import { nextNumber } from '../db/document-numbers.js';
import { runInTransaction, type Tx } from '../db/transaction.js';
import type { PurchaseOrderStatus } from '../generated/prisma/enums.js';
import { RestockService } from '../inventory/restock.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StockService, type StockChange } from '../stock/stock.service.js';

export const costText = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Use an amount like 720 or 720.00');
const note = z
  .string()
  .trim()
  .max(1000)
  .nullish()
  .transform((v) => v || null);

export const OrderSchema = z.object({
  supplierId: z.uuid(),
  orderedAt: z.iso.date().nullish(),
  expectedAt: z.iso.date().nullish(),
  notes: note,
  lines: z
    .array(
      z.object({
        skuId: z.uuid(),
        quantity: z.number().int().min(1).max(10_000),
        unitCost: costText,
        /** A special order: the customer's invoice piece these units are for. */
        forComponentId: z.uuid().nullish(),
      }),
    )
    .min(1, 'Add at least one item.')
    .max(200),
});
export type OrderInput = z.output<typeof OrderSchema>;

export const ReceiveSchema = z.object({
  locationId: z.uuid(),
  note,
  lines: z
    .array(
      z.object({
        poLineId: z.uuid(),
        good: z.number().int().min(0).max(10_000),
        damaged: z.number().int().min(0).max(10_000),
        unitCost: costText,
      }),
    )
    .min(1)
    .max(200),
});
export type ReceiveInput = z.output<typeof ReceiveSchema>;

export const FromRestockSchema = z.object({
  /** skuId → order quantity, as changed on the Re-stock screen. */
  quantities: z.record(z.uuid(), z.number().int().min(0).max(10_000)),
});

const notFound = (what: string) =>
  new AppError('NOT_FOUND', `${what} not found.`, HttpStatus.NOT_FOUND);
const refuse = (code: string, message: string) => new AppError(code, message, HttpStatus.CONFLICT);

export const STATUS_LABEL: Record<PurchaseOrderStatus, string> = {
  DRAFT: 'Draft',
  SENT: 'Sent',
  PARTIALLY_RECEIVED: 'Partly received',
  RECEIVED: 'Received',
  CLOSED: 'Closed',
  CANCELLED: 'Cancelled',
};

const dateOnly = (d: string | null | undefined) => (d ? new Date(`${d}T00:00:00Z`) : null);
const dayText = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

/** "Milano Sofa 3-Seater", "Modern Sofa Set — Chair". */
export function itemName(sku: {
  product: { name: string; sellAs: string };
  piece: { name: string };
}): string {
  return sku.product.sellAs === 'SET'
    ? `${sku.product.name} — ${sku.piece.name}`
    : sku.product.name;
}

const skuInclude = { product: true, variant: true, piece: true } as const;

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly activity: ActivityService,
    private readonly restock: RestockService,
    private readonly clock: Clock,
  ) {}

  /** The GST rate today (effective-dated, calculations.md §3). */
  async gstPct(db: Tx | PrismaService = this.prisma): Promise<string> {
    const settings = await db.businessSettings.findUnique({ where: { id: 1 } });
    const rates = await db.taxRate.findMany({ where: { code: 'GST' } });
    return taxRateOn(
      rates.map((r) => ({
        ratePct: r.ratePct.toString(),
        effectiveFrom: r.effectiveFrom.toISOString().slice(0, 10),
        effectiveTo: r.effectiveTo?.toISOString().slice(0, 10) ?? null,
      })),
      shopDate(this.clock.now(), settings?.timeZone || DEFAULT_TIME_ZONE),
    ).toString();
  }

  // ── Reading ────────────────────────────────────────────────────────────

  async list(query: { status?: string; supplierId?: string }) {
    const open = query.status === 'open';
    const orders = await this.prisma.purchaseOrder.findMany({
      where: {
        ...(query.supplierId ? { supplierId: query.supplierId } : {}),
        ...(open ? { status: { in: ['DRAFT', 'SENT', 'PARTIALLY_RECEIVED'] } } : {}),
      },
      orderBy: { number: 'desc' },
      include: { supplier: true, lines: true },
    });
    const gst = await this.gstPct();
    return orders.map((o) => {
      const t = purchaseTotals(
        o.lines.map((l) => ({ quantity: l.quantity, unitCost: l.unitCost.toString() })),
        gst,
      );
      return {
        id: o.id,
        number: o.number,
        label: `PO-${o.number}`,
        supplier: o.supplier.name,
        supplierId: o.supplierId,
        date: dayText(o.orderedAt),
        expectedAt: dayText(o.expectedAt),
        status: o.status,
        statusLabel: STATUS_LABEL[o.status],
        subtotal: t.subtotal.toFixed(2),
        total: t.total.toFixed(2),
        ordered: o.lines.reduce((n, l) => n + l.quantity, 0),
        received: o.lines.reduce((n, l) => n + l.receivedQty, 0),
      };
    });
  }

  async detail(id: string) {
    const o = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        supplier: true,
        createdBy: { select: { fullName: true } },
        lines: {
          orderBy: { id: 'asc' },
          include: {
            sku: { include: skuInclude },
            forComponent: {
              include: { line: { include: { invoice: { include: { customer: true } } } } },
            },
          },
        },
        receipts: {
          orderBy: { number: 'asc' },
          include: {
            location: true,
            receivedBy: { select: { fullName: true } },
            lines: true,
            bills: { select: { id: true, supplierBillNo: true, status: true } },
          },
        },
      },
    });
    if (!o) throw notFound('Purchase order');
    const gst = await this.gstPct();
    const t = purchaseTotals(
      o.lines.map((l) => ({ quantity: l.quantity, unitCost: l.unitCost.toString() })),
      gst,
    );
    const anyReceived = o.lines.some((l) => l.receivedQty > 0);
    return {
      id: o.id,
      number: o.number,
      label: `PO-${o.number}`,
      supplier: {
        id: o.supplier.id,
        name: o.supplier.name,
        email: o.supplier.email,
        phone: o.supplier.phone,
      },
      status: o.status,
      statusLabel: STATUS_LABEL[o.status],
      orderedAt: dayText(o.orderedAt),
      expectedAt: dayText(o.expectedAt),
      notes: o.notes,
      createdBy: o.createdBy.fullName,
      /** The lines may still be changed (nothing has arrived yet). */
      editable: (o.status === 'DRAFT' || o.status === 'SENT') && !anyReceived,
      canReceive: ['DRAFT', 'SENT', 'PARTIALLY_RECEIVED'].includes(o.status),
      gstPct: gst,
      subtotal: t.subtotal.toFixed(2),
      gst: t.gst.toFixed(2),
      total: t.total.toFixed(2),
      lines: o.lines.map((l) => ({
        id: l.id,
        skuId: l.skuId,
        code: l.sku.code,
        item: itemName(l.sku),
        variant: l.sku.variant.name,
        quantity: l.quantity,
        receivedQty: l.receivedQty,
        unitCost: l.unitCost.toFixed(2),
        lineTotal: round2(money(l.unitCost.toString()).times(l.quantity)).toFixed(2),
        forComponentId: l.forComponentId,
        specialOrder: l.forComponent
          ? {
              invoiceId: l.forComponent.line.invoiceId,
              invoiceNumber: l.forComponent.line.invoice.number,
              customer: [
                l.forComponent.line.invoice.customer.firstName,
                l.forComponent.line.invoice.customer.lastName,
              ]
                .filter(Boolean)
                .join(' '),
            }
          : null,
      })),
      receipts: o.receipts.map((r) => ({
        id: r.id,
        label: `GR-${r.number}`,
        at: r.receivedAt.toISOString(),
        location: r.location.name,
        receivedBy: r.receivedBy.fullName,
        good: r.lines.reduce((n, l) => n + l.quantity, 0),
        damaged: r.lines.reduce((n, l) => n + l.damagedQty, 0),
        amount: r.lines
          .reduce(
            (t2, l) => t2.plus(money(l.unitCost.toString()).times(l.quantity + l.damagedQty)),
            money('0'),
          )
          .toFixed(2),
        bills: r.bills.filter((b) => b.status !== 'VOID').map((b) => b.supplierBillNo),
      })),
    };
  }

  /** Items to order from one supplier: its products' SKUs, with the last purchase cost. */
  async items(supplierId: string | undefined, search: string | undefined) {
    const q = search?.trim();
    const skus = await this.prisma.sku.findMany({
      where: {
        isActive: true,
        product: { isActive: true, ...(supplierId ? { supplierId } : {}) },
        ...(q
          ? {
              OR: [
                { code: { contains: q, mode: 'insensitive' } },
                { product: { name: { contains: q, mode: 'insensitive' } } },
                { variant: { name: { contains: q, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      include: skuInclude,
      orderBy: [{ product: { name: 'asc' } }, { code: 'asc' }],
      take: 50,
    });
    const costs = await this.restock.lastCosts(skus.map((s) => s.id));
    return skus.map((s) => ({
      skuId: s.id,
      code: s.code,
      item: itemName(s),
      variant: s.variant.name,
      unitCost: round2(costs.get(s.id) ?? s.avgCost.toString()).toFixed(2),
    }));
  }

  /** "Add low-stock items": the supplier's lines on the Re-stock list, with the suggestion. */
  async lowStock(supplierId: string, viewer: AuthContext) {
    const supplier = await this.prisma.supplier.findUnique({ where: { id: supplierId } });
    if (!supplier) throw notFound('Supplier');
    const list = await this.restock.list(viewer);
    const lines = list.groups.find((g) => g.supplier === supplier.name)?.lines ?? [];
    const wanted = lines.filter((l) => l.suggested > 0);
    const costs = await this.restock.lastCosts(wanted.map((l) => l.skuId));
    const avg = await this.prisma.sku.findMany({
      where: { id: { in: wanted.map((l) => l.skuId) } },
      select: { id: true, avgCost: true },
    });
    return wanted.map((l) => ({
      skuId: l.skuId,
      code: l.code,
      item: l.piece ? `${l.product} — ${l.piece}` : l.product,
      variant: l.variant,
      quantity: l.suggested,
      unitCost: round2(
        costs.get(l.skuId) ?? avg.find((a) => a.id === l.skuId)?.avgCost.toString() ?? '0',
      ).toFixed(2),
    }));
  }

  /** Invoice pieces not delivered yet: what a special-order line can be for. */
  async specialOrderChoices(skuId: string) {
    const comps = await this.prisma.invoiceLineComponent.findMany({
      where: {
        skuId,
        line: { invoice: { status: { notIn: ['CANCELLED', 'COMPLETED'] } } },
      },
      include: { line: { include: { invoice: { include: { customer: true } } } } },
      orderBy: { line: { invoice: { number: 'desc' } } },
      take: 30,
    });
    return comps
      .filter((c) => c.deliveredQty < c.quantity - c.returnedQty)
      .map((c) => ({
        componentId: c.id,
        invoiceNumber: c.line.invoice.number,
        customer: [c.line.invoice.customer.firstName, c.line.invoice.customer.lastName]
          .filter(Boolean)
          .join(' '),
        quantity: c.quantity - c.deliveredQty - c.returnedQty,
      }));
  }

  // ── Writing ────────────────────────────────────────────────────────────

  private async checkLines(tx: Tx, input: OrderInput) {
    const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId } });
    if (!supplier) throw notFound('Supplier');
    if (!supplier.isActive)
      throw refuse('SUPPLIER_INACTIVE', `${supplier.name} is inactive. Turn it back on first.`);
    const ids = [...new Set(input.lines.map((l) => l.skuId))];
    if (ids.length !== input.lines.length)
      throw refuse(
        'DUPLICATE_LINE',
        'Each item can be on the order only once: change its quantity.',
      );
    const skus = await tx.sku.findMany({ where: { id: { in: ids } } });
    if (skus.length !== ids.length) throw notFound('Item');
    for (const l of input.lines) {
      if (!l.forComponentId) continue;
      const c = await tx.invoiceLineComponent.findUnique({ where: { id: l.forComponentId } });
      if (!c || c.skuId !== l.skuId)
        throw refuse('SPECIAL_ORDER_MISMATCH', 'The customer order is for a different item.');
    }
    return supplier;
  }

  async create(input: OrderInput, by: AuthContext) {
    return runInTransaction(this.prisma, (tx) => this.createInTx(tx, input, by));
  }

  private async createInTx(tx: Tx, input: OrderInput, by: AuthContext) {
    {
      await this.checkLines(tx, input);
      const n = await nextNumber(tx, 'PURCHASE_ORDER');
      const po = await tx.purchaseOrder.create({
        data: {
          number: n.number,
          supplierId: input.supplierId,
          orderedAt: dateOnly(input.orderedAt),
          expectedAt: dateOnly(input.expectedAt),
          notes: input.notes,
          createdById: by.userId,
          lines: {
            create: input.lines.map((l) => ({
              skuId: l.skuId,
              quantity: l.quantity,
              unitCost: l.unitCost,
              forComponentId: l.forComponentId ?? null,
            })),
          },
        },
      });
      await this.log(tx, by, 'PO_CREATED', po.id, { po: n.label, lines: input.lines.length });
      return { id: po.id, number: po.number, label: n.label };
    }
  }

  /** Change an order until goods arrive. */
  async update(id: string, input: OrderInput, by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const po = await this.lock(tx, id);
      if (
        !(po.status === 'DRAFT' || po.status === 'SENT') ||
        po.lines.some((l) => l.receivedQty > 0)
      )
        throw refuse(
          'PO_LOCKED',
          `PO-${po.number} can no longer be changed (goods have arrived or it is closed).`,
        );
      if (input.supplierId !== po.supplierId)
        throw refuse('PO_SUPPLIER', 'The supplier of an order cannot change. Make a new order.');
      await this.checkLines(tx, input);
      await tx.purchaseOrderLine.deleteMany({ where: { poId: id } });
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          orderedAt: dateOnly(input.orderedAt),
          expectedAt: dateOnly(input.expectedAt),
          notes: input.notes,
          lines: {
            create: input.lines.map((l) => ({
              skuId: l.skuId,
              quantity: l.quantity,
              unitCost: l.unitCost,
              forComponentId: l.forComponentId ?? null,
            })),
          },
        },
      });
      await this.log(tx, by, 'PO_CHANGED', id, {
        po: `PO-${po.number}`,
        lines: input.lines.length,
      });
      return { id, number: po.number, label: `PO-${po.number}` };
    });
  }

  /** Mark as sent / cancel / close. */
  async setStatus(id: string, action: 'send' | 'cancel' | 'close', by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const po = await this.lock(tx, id);
      const label = `PO-${po.number}`;
      let status: PurchaseOrderStatus;
      if (action === 'send') {
        if (po.status !== 'DRAFT') throw refuse('PO_STATUS', `${label} is not a draft.`);
        status = 'SENT';
      } else if (action === 'cancel') {
        if (
          !(po.status === 'DRAFT' || po.status === 'SENT') ||
          po.lines.some((l) => l.receivedQty > 0)
        )
          throw refuse(
            'PO_STATUS',
            `${label} has goods in already. Close it instead (the rest will not come).`,
          );
        status = 'CANCELLED';
      } else {
        if (po.status !== 'PARTIALLY_RECEIVED')
          throw refuse('PO_STATUS', `Only a partly received order can be closed.`);
        status = 'CLOSED';
      }
      const today = shopDate(this.clock.now(), await this.timeZone(tx));
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          status,
          ...(action === 'send' && !po.orderedAt ? { orderedAt: dateOnly(today) } : {}),
        },
      });
      const actionCode = { send: 'PO_SENT', cancel: 'PO_CANCELLED', close: 'PO_CLOSED' }[action];
      await this.log(tx, by, actionCode, id, { po: label });
      return { id, status, statusLabel: STATUS_LABEL[status] };
    });
  }

  /** Goods in: good units to the chosen location, damaged ones to Damaged stock; average cost updated. */
  async receive(id: string, input: ReceiveInput, by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const po = await this.lock(tx, id);
      const label = `PO-${po.number}`;
      if (!['DRAFT', 'SENT', 'PARTIALLY_RECEIVED'].includes(po.status))
        throw refuse(
          'PO_STATUS',
          `${label} is ${STATUS_LABEL[po.status].toLowerCase()}: nothing more can arrive.`,
        );
      const location = await tx.location.findUnique({ where: { id: input.locationId } });
      if (!location || !location.isActive) throw notFound('Location');
      const lines = input.lines.filter((l) => l.good + l.damaged > 0);
      if (lines.length === 0) throw refuse('NOTHING_RECEIVED', 'Type how many arrived.');
      if (new Set(lines.map((l) => l.poLineId)).size !== lines.length)
        throw refuse('DUPLICATE_LINE', 'Each order line once, please.');

      const gr = await nextNumber(tx, 'GOODS_RECEIPT');
      const receipt = await tx.goodsReceipt.create({
        data: {
          number: gr.number,
          supplierId: po.supplierId,
          poId: po.id,
          locationId: location.id,
          receivedAt: this.clock.now(),
          receivedById: by.userId,
          note: input.note,
        },
      });

      const changes: StockChange[] = [];
      const costs: string[] = [];
      for (const r of lines) {
        const line = po.lines.find((l) => l.id === r.poLineId);
        if (!line) throw notFound('Order line');
        checkReceive({
          ordered: line.quantity,
          receivedBefore: line.receivedQty,
          good: r.good,
          damaged: r.damaged,
        });
        await tx.goodsReceiptLine.create({
          data: {
            receiptId: receipt.id,
            poLineId: line.id,
            skuId: line.skuId,
            quantity: r.good,
            damagedQty: r.damaged,
            unitCost: r.unitCost,
          },
        });
        await tx.purchaseOrderLine.update({
          where: { id: line.id },
          data: { receivedQty: line.receivedQty + r.good + r.damaged },
        });
        line.receivedQty += r.good + r.damaged;

        // Weighted average from the good units only (calculations.md §10, vector 10.3).
        if (r.good > 0) {
          const sku = await tx.sku.findUniqueOrThrow({ where: { id: line.skuId } });
          const levels = await tx.$queryRaw<{ onHand: number }[]>`
            SELECT "onHand" FROM "StockLevel" WHERE "skuId" = ${line.skuId}::uuid FOR UPDATE`;
          const onHandAll = levels.reduce((n, l) => n + l.onHand, 0);
          const avg = weightedAverageCost({
            onHandAll,
            oldAvgCost: sku.avgCost.toString(),
            receivedQuantity: r.good,
            unitCost: r.unitCost,
          });
          await tx.sku.update({ where: { id: sku.id }, data: { avgCost: avg.toFixed(4) } });
          costs.push(`${sku.code}: ${sku.avgCost.toFixed(4)} → ${avg.toFixed(4)}`);
          changes.push({
            skuId: line.skuId,
            locationId: location.id,
            status: 'SELLABLE',
            qty: r.good,
            reason: 'GOODS_RECEIPT',
            unitCost: r.unitCost,
          });
        }
        if (r.damaged > 0) {
          changes.push({
            skuId: line.skuId,
            locationId: location.id,
            status: 'DAMAGED',
            qty: r.damaged,
            reason: 'GOODS_RECEIPT',
            unitCost: r.unitCost,
            note: `Damaged on arrival (${gr.label})`,
          });
          await tx.damagedItem.create({
            data: {
              skuId: line.skuId,
              locationId: location.id,
              quantity: r.damaged,
              source: `Goods receipt ${gr.label}`,
              note: input.note ?? `Damaged on arrival from ${label}`,
              createdById: by.userId,
            },
          });
        }
      }
      await this.stock.apply(tx, changes, {
        userId: by.userId,
        sourceType: 'GOODS_RECEIPT',
        sourceId: receipt.id,
        note: `${gr.label} for ${label}`,
      });

      const done = po.lines.every((l) => l.receivedQty >= l.quantity);
      const status: PurchaseOrderStatus = done ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
      const today = shopDate(this.clock.now(), await this.timeZone(tx));
      await tx.purchaseOrder.update({
        where: { id: po.id },
        data: { status, ...(po.orderedAt ? {} : { orderedAt: dateOnly(today) }) },
      });
      await this.log(tx, by, 'GOODS_RECEIVED', receipt.id, {
        receipt: gr.label,
        po: label,
        location: location.name,
        good: lines.reduce((n, l) => n + l.good, 0),
        damaged: lines.reduce((n, l) => n + l.damaged, 0),
        averageCost: costs,
      });
      return { id: receipt.id, label: gr.label, status, statusLabel: STATUS_LABEL[status] };
    });
  }

  /** One draft order per supplier from the Re-stock list (quantities as changed on screen). */
  async fromRestock(quantities: Record<string, number>, by: AuthContext) {
    const list = await this.restock.list(by);
    return runInTransaction(this.prisma, async (tx) => {
      const created: { id: string; label: string; supplier: string; lines: number }[] = [];
      const skipped: string[] = [];
      for (const g of list.groups) {
        const lines = g.lines
          .map((l) => ({ l, qty: quantities[l.skuId] ?? l.suggested }))
          .filter((x) => x.qty > 0);
        if (lines.length === 0) continue;
        if (!g.supplier) {
          skipped.push(...lines.map((x) => x.l.code));
          continue;
        }
        const supplier = await tx.supplier.findUniqueOrThrow({ where: { name: g.supplier } });
        const costs = await this.restock.lastCosts(lines.map((x) => x.l.skuId));
        const avg = await tx.sku.findMany({
          where: { id: { in: lines.map((x) => x.l.skuId) } },
          select: { id: true, avgCost: true },
        });
        const po = await this.createInTx(
          tx,
          {
            supplierId: supplier.id,
            orderedAt: null,
            expectedAt: null,
            notes: 'Made from the Re-stock list',
            lines: lines.map(({ l, qty }) => ({
              skuId: l.skuId,
              quantity: qty,
              unitCost: round2(
                costs.get(l.skuId) ?? avg.find((a) => a.id === l.skuId)?.avgCost.toString() ?? '0',
              ).toFixed(2),
              forComponentId: null,
            })),
          },
          by,
        );
        created.push({ id: po.id, label: po.label, supplier: supplier.name, lines: lines.length });
      }
      if (created.length === 0)
        throw refuse(
          'NOTHING_TO_ORDER',
          skipped.length
            ? 'The items to order have no supplier. Set the supplier on the product first.'
            : 'Nothing to order: every order quantity is 0.',
        );
      return { created, skipped };
    });
  }

  // ── Helpers ────────────────────────────────────────────────────────────

  private async lock(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT 1 FROM "PurchaseOrder" WHERE id = ${id}::uuid FOR UPDATE`;
    const po = await tx.purchaseOrder.findUnique({ where: { id }, include: { lines: true } });
    if (!po) throw notFound('Purchase order');
    return po;
  }

  private async timeZone(tx: Tx) {
    const s = await tx.businessSettings.findUnique({ where: { id: 1 } });
    return s?.timeZone || DEFAULT_TIME_ZONE;
  }

  private log(tx: Tx, by: AuthContext, action: string, entityId: string, details: object) {
    return this.activity.log(
      {
        action,
        userId: by.userId,
        workstationId: by.workstationId,
        entityType: action === 'GOODS_RECEIVED' ? 'GoodsReceipt' : 'PurchaseOrder',
        entityId,
        details,
      },
      tx,
    );
  }
}
