/**
 * Invoice revisions (client decision 2026-12-30, calculations §25): Edit order changes the invoice in
 * place and keeps its number. A line or set piece a revision takes off is never deleted — it is
 * marked `removedInRevisionId` and hidden: every reader of invoice lines uses `LIVE`.
 * Each revision stores the version it replaced and the version it made (`InvoiceVersion`), so every
 * version can be shown and printed again and the reports can book the difference on the revision day.
 */
import { money, round2, sum } from '@hcf/core';

/** Only the lines and pieces of the current version. */
export const LIVE = { removedInRevisionId: null };

export interface VersionComponent {
  id: string;
  skuId: string;
  code: string;
  pieceName: string;
  colour: string;
  product: string;
  category: string;
  quantity: number;
  individualPrice: string;
  allocatedAmount: string;
  unitCost: string;
}

export interface VersionLine {
  id: string;
  lineNo: number;
  lineType: 'ITEM' | 'SET' | 'SERVICE' | 'DELIVERY_CHARGE';
  description: string;
  quantity: number;
  unitPrice: string;
  discountType: 'PERCENT' | 'AMOUNT' | null;
  discountValue: string | null;
  discountAmount: string;
  lineTotal: string;
  fulfilment: 'DELIVERY' | 'PICKUP' | null;
  isTaxable: boolean;
  note: string | null;
  components: VersionComponent[];
}

export interface InvoiceVersion {
  /** 0 = as issued. */
  revisionNo: number;
  /** When this version became the invoice (issued, or revised). */
  at: string;
  itemsTotal: string;
  discountTotal: string;
  deliveryCharge: string;
  subtotal: string;
  taxRatePct: string;
  taxTotal: string;
  total: string;
  amountPaid: string;
  amountCredited: string;
  payments: {
    paymentId: string;
    number: number;
    method: string;
    receivedAt: string;
    amount: string;
  }[];
  lines: VersionLine[];
}

type D = { toFixed(n?: number): string; toString(): string };

/** The shape `versionOf` reads: an invoice with its live lines, pieces (SKU, product) and payments. */
export interface VersionSource {
  revisionNo: number;
  issuedAt: Date;
  revisedAt: Date | null;
  itemsTotal: D;
  discountTotal: D;
  deliveryCharge: D;
  subtotal: D;
  taxRatePct: D;
  taxTotal: D;
  total: D;
  amountPaid: D;
  amountCredited: D;
  allocations: {
    amount: D;
    payment: { id: string; number: number; method: string; receivedAt: Date; status: string };
  }[];
  lines: {
    id: string;
    lineNo: number;
    lineType: VersionLine['lineType'];
    description: string;
    quantity: number;
    unitPrice: D;
    discountType: VersionLine['discountType'];
    discountValue: D | null;
    discountAmount: D;
    lineTotal: D;
    fulfilment: VersionLine['fulfilment'];
    isTaxable: boolean;
    note: string | null;
    removedInRevisionId: string | null;
    components: {
      id: string;
      skuId: string;
      pieceName: string;
      quantity: number;
      individualPrice: D;
      allocatedAmount: D;
      unitCost: D;
      removedInRevisionId: string | null;
      sku: {
        code: string;
        variant: { name: string };
        product: { name: string; category: { name: string } };
      };
    }[];
  }[];
}

/** What an include must load for `versionOf`. */
export const VERSION_INCLUDE = {
  allocations: { include: { payment: true } },
  lines: {
    where: LIVE,
    orderBy: { lineNo: 'asc' as const },
    include: {
      components: {
        where: LIVE,
        include: { sku: { include: { variant: true, product: { include: { category: true } } } } },
      },
    },
  },
};

export function versionOf(i: VersionSource): InvoiceVersion {
  return {
    revisionNo: i.revisionNo,
    at: (i.revisedAt ?? i.issuedAt).toISOString(),
    itemsTotal: i.itemsTotal.toFixed(2),
    discountTotal: i.discountTotal.toFixed(2),
    deliveryCharge: i.deliveryCharge.toFixed(2),
    subtotal: i.subtotal.toFixed(2),
    taxRatePct: i.taxRatePct.toFixed(4),
    taxTotal: i.taxTotal.toFixed(2),
    total: i.total.toFixed(2),
    amountPaid: i.amountPaid.toFixed(2),
    amountCredited: i.amountCredited.toFixed(2),
    payments: i.allocations
      .filter((a) => a.payment.status === 'CONFIRMED' && money(a.amount.toString()).greaterThan(0))
      .sort((a, b) => a.payment.number - b.payment.number)
      .map((a) => ({
        paymentId: a.payment.id,
        number: a.payment.number,
        method: a.payment.method,
        receivedAt: a.payment.receivedAt.toISOString(),
        amount: a.amount.toFixed(2),
      })),
    lines: i.lines
      .filter((l) => !l.removedInRevisionId)
      .map((l) => ({
        id: l.id,
        lineNo: l.lineNo,
        lineType: l.lineType,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice.toFixed(2),
        discountType: l.discountType,
        discountValue: l.discountValue?.toFixed(2) ?? null,
        discountAmount: l.discountAmount.toFixed(2),
        lineTotal: l.lineTotal.toFixed(2),
        fulfilment: l.fulfilment,
        isTaxable: l.isTaxable,
        note: l.note,
        components: l.components
          .filter((c) => !c.removedInRevisionId)
          .map((c) => ({
            id: c.id,
            skuId: c.skuId,
            code: c.sku.code,
            pieceName: c.pieceName,
            colour: c.sku.variant.name,
            product: c.sku.product.name,
            category: c.sku.product.category.name,
            quantity: c.quantity,
            individualPrice: c.individualPrice.toFixed(2),
            allocatedAmount: c.allocatedAmount.toFixed(2),
            unitCost: c.unitCost.toFixed(4),
          })),
      })),
  };
}

/** Cost of the goods on a version: unit cost × units of every piece. */
export const versionCost = (v: InvoiceVersion) =>
  sum(v.lines.flatMap((l) => l.components.map((c) => money(c.unitCost).times(c.quantity))));

/** A stored version (JSON) back as a version. */
export const asVersion = (value: unknown) => value as InvoiceVersion;

/** "Revised December 30, 2026 (revision 2)". */
export const revisedLabel = (date: string, revisionNo: number) =>
  `Revised ${date} (revision ${revisionNo})`;

export const delta = (a: string, b: string) => round2(money(b).minus(a));
