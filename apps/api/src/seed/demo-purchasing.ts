/**
 * DEMO seed, part 3 (Phase 08) — sample purchasing so the Purchases and Suppliers screens are not
 * empty. [Supplier A] is left clean for the owner's checklist (Milano Charcoal).
 *  - PO-29 [Supplier B]: 2 × Nordic Bed Queen Oak @ 640.00, received 10 days ago into the Warehouse
 *    (GR-1); bill PI-2201 1,280.00 + GST 64.00 = 1,344.00, 500.00 paid by e-Transfer → owes 844.00.
 *  - PO-30 [Supplier C]: 4 × Oslo Coffee Table Walnut @ 190.00, sent, not received → "On order 4"
 *    on the Re-stock list.
 * Only "pnpm db:seed" runs it, after the counters are set two lower, so the next PO is still PO-31.
 * Runs once. Every stock change goes through StockService (CLAUDE.md rule 8).
 */
import { purchaseTotals, weightedAverageCost } from '@hcf/core';
import type { PrismaClient } from '../generated/prisma/client.js';
import { nextNumber } from '../db/document-numbers.js';
import { StockService } from '../stock/stock.service.js';
import { DemoSeedRefusedError } from './demo.js';

const DAY = 24 * 60 * 60 * 1000;
const NOTE = 'Sample purchase order (demo data)';

/** PO-29 and PO-30 take the two numbers before the usual next number (PO-31). */
export const DEMO_PURCHASING_COUNTER_OFFSET = { PURCHASE_ORDER: 2 } as const;

const dateOnly = (ms: number) => new Date(`${new Date(ms).toISOString().slice(0, 10)}T00:00:00Z`);

export async function seedDemoPurchasing(
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
) {
  if (env.NODE_ENV === 'production') throw new DemoSeedRefusedError();
  if (await prisma.purchaseOrder.findFirst({ where: { notes: NOTE } })) return;
  const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } });
  const warehouse = await prisma.location.findUniqueOrThrow({ where: { name: 'Warehouse' } });
  const supplierB = await prisma.supplier.findUniqueOrThrow({ where: { name: '[Supplier B]' } });
  const supplierC = await prisma.supplier.findUniqueOrThrow({ where: { name: '[Supplier C]' } });
  const bed = await prisma.sku.findUniqueOrThrow({ where: { code: 'NOR-BQ-OAK' } });
  const oslo = await prisma.sku.findUniqueOrThrow({ where: { code: 'OSL-CT-WAL' } });
  const now = Date.now();
  const stock = new StockService();

  await prisma.$transaction(async (tx) => {
    // PO-29: received and billed, partly paid.
    const po29 = await nextNumber(tx, 'PURCHASE_ORDER');
    const order = await tx.purchaseOrder.create({
      data: {
        number: po29.number,
        supplierId: supplierB.id,
        status: 'RECEIVED',
        orderedAt: dateOnly(now - 24 * DAY),
        expectedAt: dateOnly(now - 10 * DAY),
        notes: NOTE,
        createdById: owner.id,
        lines: { create: { skuId: bed.id, quantity: 2, unitCost: '640.00', receivedQty: 2 } },
      },
      include: { lines: true },
    });
    const gr = await nextNumber(tx, 'GOODS_RECEIPT');
    const receipt = await tx.goodsReceipt.create({
      data: {
        number: gr.number,
        supplierId: supplierB.id,
        poId: order.id,
        locationId: warehouse.id,
        receivedAt: new Date(now - 10 * DAY),
        receivedById: owner.id,
        lines: {
          create: {
            poLineId: order.lines[0]!.id,
            skuId: bed.id,
            quantity: 2,
            damagedQty: 0,
            unitCost: '640.00',
          },
        },
      },
    });
    const levels = await tx.stockLevel.findMany({ where: { skuId: bed.id } });
    const avg = weightedAverageCost({
      onHandAll: levels.reduce((n, l) => n + l.onHand, 0),
      oldAvgCost: bed.avgCost.toString(),
      receivedQuantity: 2,
      unitCost: '640.00',
    });
    await tx.sku.update({ where: { id: bed.id }, data: { avgCost: avg.toFixed(4) } });
    await stock.apply(
      tx,
      [
        {
          skuId: bed.id,
          locationId: warehouse.id,
          status: 'SELLABLE',
          qty: 2,
          reason: 'GOODS_RECEIPT',
          unitCost: '640.00',
        },
      ],
      {
        userId: owner.id,
        sourceType: 'GOODS_RECEIPT',
        sourceId: receipt.id,
        note: `${gr.label} for ${po29.label} (demo data)`,
      },
    );
    const t = purchaseTotals([{ quantity: 2, unitCost: '640.00' }], '5');
    const bill = await tx.supplierBill.create({
      data: {
        supplierId: supplierB.id,
        supplierBillNo: 'PI-2201',
        goodsReceiptId: receipt.id,
        billDate: dateOnly(now - 10 * DAY),
        dueDate: dateOnly(now + 20 * DAY),
        subtotal: t.subtotal.toFixed(2),
        taxTotal: t.gst.toFixed(2),
        total: t.total.toFixed(2),
        amountPaid: '500.00',
        status: 'PARTIALLY_PAID',
      },
    });
    const payment = await tx.supplierPayment.create({
      data: {
        supplierId: supplierB.id,
        paidAt: dateOnly(now - 5 * DAY),
        method: 'ETRANSFER',
        amount: '500.00',
        reference: 'Sample',
        createdById: owner.id,
      },
    });
    await tx.supplierPaymentAllocation.create({
      data: { paymentId: payment.id, billId: bill.id, amount: '500.00' },
    });

    // PO-30: sent, nothing received yet.
    const po30 = await nextNumber(tx, 'PURCHASE_ORDER');
    await tx.purchaseOrder.create({
      data: {
        number: po30.number,
        supplierId: supplierC.id,
        status: 'SENT',
        orderedAt: dateOnly(now - 3 * DAY),
        expectedAt: dateOnly(now + 5 * DAY),
        notes: NOTE,
        createdById: owner.id,
        lines: { create: { skuId: oslo.id, quantity: 4, unitCost: '190.00' } },
      },
    });
  });
}
