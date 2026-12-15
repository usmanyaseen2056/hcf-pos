/**
 * What every sales report is made from: the invoices and credit notes issued in a period, the
 * payments received and the refunds paid, each with its shop day. Money stays Decimal (strings from
 * the database), never JavaScript numbers.
 *
 * Rules (calculations.md §14, §17): sales are recognised on the invoice date; a credit note (return,
 * exchange, cancellation, correction) lowers sales, GST and cost on the day it is issued. A cancelled
 * invoice therefore still counts on its own day and its cancellation credit note takes it away again.
 */
import { money, round2, sum, type MoneyInput, shopDate } from '@hcf/core';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { PaymentMethod } from '../generated/prisma/enums.js';
import type { Tx } from '../db/transaction.js';
import { SERVICE_PREFIX } from '../sales/services.service.js';
import { utcRange, type Period } from './period.js';

type Decimal = ReturnType<typeof money>;

type Db = PrismaClient | Tx;

export interface SoldComponent {
  skuId: string;
  quantity: number;
  unitCost: string;
  allocatedAmount: string;
  category: string;
}

export interface InvoiceRow {
  id: string;
  number: number;
  day: string;
  customer: string;
  createdById: string;
  createdBy: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  discountTotal: string;
  deliveryCharge: string;
  status: string;
  lines: {
    lineType: string;
    product: string;
    quantity: number;
    lineTotal: string;
    components: SoldComponent[];
  }[];
}

export interface CreditRow {
  id: string;
  number: number;
  day: string;
  reason: string;
  invoiceNumber: number;
  /** Returns count for the person who made the invoice. */
  invoiceCreatedById: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  lines: { quantity: number; amount: string; unitCost: string; category: string | null }[];
}

export interface MoneyRow {
  day: string;
  method: PaymentMethod;
  amount: string;
  cashRounding: string;
  userId: string;
}

export interface SalesData {
  invoices: InvoiceRow[];
  creditNotes: CreditRow[];
  payments: MoneyRow[];
  refunds: MoneyRow[];
}

const name = (c: { firstName: string; lastName: string | null }) =>
  [c.firstName, c.lastName].filter(Boolean).join(' ');

/**
 * Load the period. `onlyUserId` ("Reports of own sales"): only invoices that person made (and the
 * credit notes on them), payments they took and refunds they paid out.
 */
export async function loadSales(
  db: Db,
  period: Period,
  timeZone: string,
  onlyUserId?: string,
): Promise<SalesData> {
  const range = utcRange(period, timeZone);
  const [invoices, creditNotes, payments, refunds] = await Promise.all([
    db.invoice.findMany({
      where: { issuedAt: range, ...(onlyUserId ? { createdById: onlyUserId } : {}) },
      include: {
        customer: { select: { firstName: true, lastName: true } },
        createdBy: { select: { fullName: true } },
        lines: {
          orderBy: { lineNo: 'asc' },
          include: {
            components: {
              include: { sku: { include: { product: { include: { category: true } } } } },
            },
          },
        },
      },
      orderBy: { number: 'asc' },
    }),
    db.creditNote.findMany({
      where: {
        issuedAt: range,
        ...(onlyUserId ? { invoice: { createdById: onlyUserId } } : {}),
      },
      include: {
        invoice: { select: { number: true, createdById: true } },
        lines: {
          include: {
            component: {
              include: { sku: { include: { product: { include: { category: true } } } } },
            },
          },
        },
      },
      orderBy: { number: 'asc' },
    }),
    db.payment.findMany({
      where: {
        receivedAt: range,
        status: 'CONFIRMED',
        ...(onlyUserId ? { receivedById: onlyUserId } : {}),
      },
      orderBy: { receivedAt: 'asc' },
    }),
    db.refund.findMany({
      where: { at: range, ...(onlyUserId ? { processedById: onlyUserId } : {}) },
      orderBy: { at: 'asc' },
    }),
  ]);

  return {
    invoices: invoices.map((i) => ({
      id: i.id,
      number: i.number,
      day: shopDate(i.issuedAt, timeZone),
      customer: name(i.customer),
      createdById: i.createdById,
      createdBy: i.createdBy.fullName,
      subtotal: i.subtotal.toFixed(2),
      taxTotal: i.taxTotal.toFixed(2),
      total: i.total.toFixed(2),
      discountTotal: i.discountTotal.toFixed(2),
      deliveryCharge: i.deliveryCharge.toFixed(2),
      status: i.status,
      lines: i.lines.map((l) => ({
        lineType: l.lineType,
        product: l.components[0]?.sku.product.name ?? l.description,
        quantity: l.quantity,
        lineTotal: l.lineTotal.toFixed(2),
        components: l.components.map((c) => ({
          skuId: c.skuId,
          quantity: c.quantity,
          unitCost: c.unitCost.toFixed(4),
          allocatedAmount: c.allocatedAmount.toFixed(2),
          category: c.sku.product.category.name,
        })),
      })),
    })),
    creditNotes: creditNotes.map((n) => ({
      id: n.id,
      number: n.number,
      day: shopDate(n.issuedAt, timeZone),
      reason: n.reason,
      invoiceNumber: n.invoice.number,
      invoiceCreatedById: n.invoice.createdById,
      subtotal: n.subtotal.toFixed(2),
      taxTotal: n.taxTotal.toFixed(2),
      total: n.total.toFixed(2),
      lines: n.lines.map((l) => ({
        quantity: l.quantity,
        amount: l.amount.toFixed(2),
        unitCost: l.component ? l.component.unitCost.toFixed(4) : '0',
        category: l.component
          ? l.component.sku.product.category.name
          : l.description.startsWith(SERVICE_PREFIX)
            ? 'Services'
            : null,
      })),
    })),
    payments: payments.map((p) => ({
      day: shopDate(p.receivedAt, timeZone),
      method: p.method,
      amount: p.amount.toFixed(2),
      cashRounding: p.cashRounding.toFixed(2),
      userId: p.receivedById,
    })),
    refunds: refunds.map((r) => ({
      day: shopDate(r.at, timeZone),
      method: r.method,
      amount: r.amount.toFixed(2),
      cashRounding: r.cashRounding.toFixed(2),
      userId: r.processedById,
    })),
  };
}

/** Items sold on an invoice for the cost of goods sold: unitCost × quantity per piece. */
export const soldItems = (i: InvoiceRow) =>
  i.lines.flatMap((l) => l.components.map((c) => ({ unitCost: c.unitCost, quantity: c.quantity })));

export const returnedItems = (n: CreditRow) =>
  n.lines.map((l) => ({ unitCost: l.unitCost, quantity: l.quantity }));

/** Money totals as Decimals. */
export const total = (values: readonly MoneyInput[]): Decimal => round2(sum(values));

export const METHODS: PaymentMethod[] = ['CARD', 'ETRANSFER', 'CASH', 'STORE_CREDIT', 'FINANCE'];

/** Payments received (or refunds paid out) per method, after cash rounding. */
export function byMethod(rows: readonly MoneyRow[]): Record<PaymentMethod, Decimal> {
  const out = Object.fromEntries(METHODS.map((m) => [m, money('0')])) as Record<
    PaymentMethod,
    Decimal
  >;
  // Money that really changed hands: a cash payment of 329.81 rounded to 329.80 is stored as
  // amount 329.81 + cashRounding −0.01 (calculations.md §4), so 329.80 counts as cash received.
  for (const r of rows) out[r.method] = out[r.method].plus(r.amount).plus(r.cashRounding);
  return out;
}
