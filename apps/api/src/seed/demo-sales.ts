/**
 * DEMO seed, part 2 (Phase 07) — two finished sales so returns can be tried by clicking:
 *  - #182 Daniel: Oslo Coffee Table Walnut, picked up 20 days ago → past the 14-day return window
 *    (the Owner override can be tried);
 *  - #183 Sarah: vector 3.1 (Milano Sofa + Oslo Coffee Table 10% off + $79 delivery = 1,776.71),
 *    delivered 2 days ago, paid by card → the Oslo return (329.81) and the exchange (68.14).
 * Only "pnpm db:seed" runs it (not the tests), right after the counters are set one or two lower, so
 * the next invoice is still 184 and nothing is skipped. Runs once: it does nothing when #183 exists.
 * Every stock change has its StockMovement (CLAUDE.md rule 8).
 */
import { addDays, dayColumn, shopDate } from '@hcf/core';
import type { PrismaClient } from '../generated/prisma/client.js';
import { nextNumber } from '../db/document-numbers.js';
import { DemoSeedRefusedError } from './demo.js';

const DAY = 24 * 60 * 60 * 1000;

/** The counters one or two lower, so the two sample invoices end at the usual 184 / R-312 / DN-71. */
export const DEMO_SALES_COUNTER_OFFSET = { INVOICE: 2, RECEIPT: 2, DELIVERY_NOTE: 2 } as const;

interface SampleLine {
  code: string;
  description: string;
  unitPrice: string;
  discountPct: string | null;
  discountAmount: string;
  lineTotal: string;
}

interface SampleSale {
  customer: string;
  type: 'DELIVERY' | 'PICKUP';
  issuedDaysAgo: number;
  doneDaysAgo: number;
  lines: SampleLine[];
  itemsTotal: string;
  discountTotal: string;
  deliveryCharge: string;
  subtotal: string;
  taxTotal: string;
  total: string;
}

const SALES: SampleSale[] = [
  {
    customer: 'Daniel',
    type: 'PICKUP',
    issuedDaysAgo: 21,
    doneDaysAgo: 20,
    lines: [
      {
        code: 'OSL-CT-WAL',
        description: 'Oslo Coffee Table — Walnut',
        unitPrice: '349.00',
        discountPct: null,
        discountAmount: '0.00',
        lineTotal: '349.00',
      },
    ],
    itemsTotal: '349.00',
    discountTotal: '0.00',
    deliveryCharge: '0.00',
    subtotal: '349.00',
    taxTotal: '17.45',
    total: '366.45',
  },
  {
    customer: 'Sarah',
    type: 'DELIVERY',
    issuedDaysAgo: 4,
    doneDaysAgo: 2,
    lines: [
      {
        code: 'MIL-3-GRY',
        description: 'Milano Sofa 3-Seater — Grey',
        unitPrice: '1299.00',
        discountPct: null,
        discountAmount: '0.00',
        lineTotal: '1299.00',
      },
      {
        code: 'OSL-CT-WAL',
        description: 'Oslo Coffee Table — Walnut',
        unitPrice: '349.00',
        discountPct: '10',
        discountAmount: '34.90',
        lineTotal: '314.10',
      },
    ],
    itemsTotal: '1648.00',
    discountTotal: '34.90',
    deliveryCharge: '79.00',
    subtotal: '1692.10',
    taxTotal: '84.61',
    total: '1776.71',
  },
];

export async function seedDemoSales(prisma: PrismaClient, env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV === 'production') throw new DemoSeedRefusedError();
  if (await prisma.invoice.findFirst({ where: { notes: { startsWith: 'Sample sale' } } })) return;
  const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } });
  const cashier = await prisma.user.findUniqueOrThrow({ where: { username: 'ayesha' } });
  const warehouse = await prisma.location.findUniqueOrThrow({ where: { name: 'Warehouse' } });
  const showroom = await prisma.location.findUniqueOrThrow({ where: { name: 'Showroom' } });
  const now = Date.now();

  for (const s of SALES) {
    const customer = await prisma.customer.findFirstOrThrow({
      where: { firstName: s.customer },
      include: { addresses: true },
    });
    const from = s.type === 'DELIVERY' ? warehouse : showroom;
    await prisma.$transaction(async (tx) => {
      const inv = await nextNumber(tx, 'INVOICE');
      const issuedAt = new Date(now - s.issuedDaysAgo * DAY);
      const doneAt = new Date(now - s.doneDaysAgo * DAY);
      const invoice = await tx.invoice.create({
        data: {
          number: inv.number,
          issuedAt,
          paymentDueDate: dayColumn(addDays(shopDate(issuedAt), 30)),
          customerId: customer.id,
          status: 'COMPLETED',
          createdById: cashier.id,
          itemsTotal: s.itemsTotal,
          discountTotal: s.discountTotal,
          deliveryCharge: s.deliveryCharge,
          subtotal: s.subtotal,
          taxRatePct: '5',
          taxTotal: s.taxTotal,
          total: s.total,
          amountPaid: s.total,
          notes: 'Sample sale (demo data) for trying returns',
        },
      });
      const components: { id: string; skuId: string; unitCost: string }[] = [];
      for (const [k, l] of s.lines.entries()) {
        const sku = await tx.sku.findUniqueOrThrow({
          where: { code: l.code },
          include: { piece: true },
        });
        const line = await tx.invoiceLine.create({
          data: {
            invoiceId: invoice.id,
            lineNo: k + 1,
            lineType: 'ITEM',
            description: l.description,
            variantId: sku.variantId,
            quantity: 1,
            unitPrice: l.unitPrice,
            discountType: l.discountPct ? 'PERCENT' : null,
            discountValue: l.discountPct,
            discountAmount: l.discountAmount,
            lineTotal: l.lineTotal,
            fulfilment: s.type,
          },
        });
        const c = await tx.invoiceLineComponent.create({
          data: {
            lineId: line.id,
            skuId: sku.id,
            pieceName: sku.piece?.name ?? l.description.split(' — ')[0]!,
            quantity: 1,
            individualPrice: l.unitPrice,
            allocatedAmount: l.lineTotal,
            unitCost: sku.avgCost,
            deliveredQty: 1,
          },
        });
        components.push({ id: c.id, skuId: sku.id, unitCost: sku.avgCost.toString() });
      }
      const receipt = await nextNumber(tx, 'RECEIPT');
      const payment = await tx.payment.create({
        data: {
          number: receipt.number,
          receivedAt: issuedAt,
          customerId: customer.id,
          method: 'CARD',
          amount: s.total,
          reference: 'Sample',
          forInvoiceId: invoice.id,
          receivedById: cashier.id,
        },
      });
      await tx.paymentAllocation.create({
        data: { paymentId: payment.id, invoiceId: invoice.id, amount: s.total },
      });
      const note = await nextNumber(tx, 'DELIVERY_NOTE');
      const address = customer.addresses.find((a) => a.isDefault) ?? customer.addresses[0];
      const delivery = await tx.delivery.create({
        data: {
          number: note.number,
          invoiceId: invoice.id,
          type: s.type,
          status: 'DONE',
          scheduledDate: dayColumn(shopDate(doneAt)),
          addressId: s.type === 'DELIVERY' ? (address?.id ?? null) : null,
          addressText:
            s.type === 'DELIVERY' && address
              ? `${address.line1}, ${address.city}, ${address.province} ${address.postalCode}`
              : null,
          fromLocationId: from.id,
          doneAt,
          receivedByName: `${customer.firstName} ${customer.lastName ?? ''}`.trim(),
          items: { create: components.map((c) => ({ componentId: c.id, quantity: 1 })) },
        },
      });
      for (const c of components) {
        await tx.stockLevel.update({
          where: { skuId_locationId: { skuId: c.skuId, locationId: from.id } },
          data: { onHand: { decrement: 1 } },
        });
        await tx.stockMovement.create({
          data: {
            at: doneAt,
            skuId: c.skuId,
            locationId: from.id,
            status: 'SELLABLE',
            qtyChange: -1,
            unitCost: c.unitCost,
            reason: s.type,
            sourceType: 'DELIVERY',
            sourceId: delivery.id,
            userId: owner.id,
            note: `Sample sale #${inv.number} (demo data)`,
          },
        });
      }
    });
  }
}
