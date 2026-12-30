/**
 * "Edit order" revises the invoice IN PLACE (client decision 2026-12-30, calculations §25): the
 * invoice keeps its number; lines not delivered or picked up yet change, new items are added, and
 * the totals are worked out again with GST once on the invoice. In ONE transaction:
 *  1. an `InvoiceRevision` row stores the version it replaces and the version it makes (never changed,
 *     never deleted) — the reports book the difference on the revision day;
 *  2. the lines change: a line or set piece taken off is kept and marked removed (hidden), changed
 *     lines are updated, new lines are added; the database allows this only inside the revision;
 *  3. stock: units taken off come off scheduled deliveries and are no longer reserved; new units are
 *     reserved and join the invoice's scheduled delivery (or pickup);
 *  4. money: more than before → balance due; less than paid → back the way it was paid (§22 order;
 *     the Owner may keep it as store credit; a Finance sale: store credit only), taken off the newest
 *     payments on the invoice (owner Q2); Activity log ORDER_EDITED.
 * Orders edited the old way (§23: credit note + new invoice) stay as they are; Edit order on one of
 * their invoices revises only that invoice (Q4). Who: as before — "Edit order" or selling permission
 * to start; a PIN of someone with "Edit order" to save; a Finance sale: the Owner's PIN.
 */
import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  documentTotals,
  formatMoney,
  money,
  partialCancelRefund,
  revisedItemLine,
  revisedSetLine,
  revisionMoney,
  revisionUnallocate,
  chosenRevisionRefund,
  round2,
} from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { PermissionsService } from '../auth/permissions.service.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { runInTransaction, type Tx } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';

/** A stored version as a JSON column value. */
const asJson = (v: unknown) => v as Prisma.InputJsonValue;
import {
  CancelPiecesService,
  cancellable,
  deliveryName,
  type Loaded,
} from './cancel-pieces.service.js';
import { customerName, methodLabel } from './customers.service.js';
import { DeliveriesService } from './deliveries.service.js';
import { longDate } from './documents/documents.service.js';
import { isFinanceLocked } from './finance-lock.js';
import {
  delta,
  VERSION_INCLUDE,
  versionCost,
  versionOf,
  type InvoiceVersion,
  type VersionLine,
} from './invoice-version.js';
import { orderHistory } from './order-chain.js';
import {
  CartLineSchema,
  CartSchema,
  priceCart,
  type CartLine,
  type FixedPrice,
  type PricedCart,
  type PricedLine,
} from './pricing.js';

export const EDIT_ORDER_REASONS = [
  'Customer changed the order',
  'Item not available',
  'Price or discount change',
  'Other',
] as const;

export const EditOrderPreviewSchema = z.object({
  /** Pieces whose number of units still to come changes: how many the customer keeps. */
  pieces: z
    .array(z.object({ componentId: z.uuid(), keep: z.number().int().min(0).max(1000) }))
    .max(300)
    .default([]),
  /** Single-item lines with a new discount (their units still to come). */
  discounts: z
    .array(z.object({ lineId: z.uuid(), discount: CartSchema.shape.billDiscount }))
    .max(100)
    .default([]),
  /** New items (the POS cart). */
  lines: z.array(CartLineSchema).max(100).default([]),
  /** Q7: the delivery charge stays as it is; anything but 0 is refused. */
  deliveryCharge: CartSchema.shape.deliveryCharge,
  /** The Owner's choice: what goes back stays as store credit. */
  allToStoreCredit: z.boolean().default(false),
  /**
   * "Give refund" (client 2026-12-30): how the money back goes, chosen on the refund screen. Left
   * out → the §22 split (the way the customer paid).
   */
  refunds: z
    .array(
      z.object({
        method: z.enum(['CARD', 'ETRANSFER', 'CASH', 'STORE_CREDIT']),
        amount: z.string().regex(/^\d{1,10}\.\d{2}$/),
        reference: z
          .string()
          .trim()
          .max(100)
          .nullish()
          .transform((v) => v || null),
      }),
    )
    .min(1)
    .max(4)
    .nullish(),
});
export type EditOrderPreviewInput = z.output<typeof EditOrderPreviewSchema>;

const amountText = z.string().regex(/^-?\d{1,10}\.\d{2}$/);
export const EditOrderSchema = EditOrderPreviewSchema.extend({
  reason: z.enum(EDIT_ORDER_REASONS),
  note: z
    .string()
    .trim()
    .max(300)
    .nullish()
    .transform((v) => v || null),
  /** What the screen showed: refused when something changed since. */
  shown: z.object({ toPay: amountText, back: amountText }).nullish(),
  approverId: z.uuid().nullish(),
  pin: z.string().max(10).nullish(),
});
export type EditOrderInput = z.output<typeof EditOrderSchema>;

const refuse = (code: string, message: string) => new AppError(code, message, HttpStatus.CONFLICT);
const forbid = (code: string, message: string) => new AppError(code, message, HttpStatus.FORBIDDEN);

type Discount = { type: 'PERCENT' | 'AMOUNT'; value: string };
type Line = Loaded['lines'][number];
type Component = Line['components'][number];

const discountOf = (l: {
  discountType: Discount['type'] | null;
  discountValue: { toString(): string } | null;
}): Discount | null =>
  l.discountType && l.discountValue && money(l.discountValue.toString()).greaterThan(0)
    ? { type: l.discountType, value: money(l.discountValue.toString()).toFixed(2) }
    : null;

/** Q4: the line's own discount for `units` units (a $ discount shared per unit). */
function carriedDiscount(l: Line, units: number): Discount | null {
  const d = discountOf(l);
  if (!d || d.type === 'PERCENT') return d;
  const v = round2(money(d.value).times(units).dividedBy(l.quantity));
  return v.greaterThan(0) ? { type: 'AMOUNT', value: v.toFixed(2) } : null;
}

const sameDiscount = (a: Discount | null, b: Discount | null) =>
  (!a && !b) || (!!a && !!b && a.type === b.type && money(a.value).equals(b.value));

const discountText = (d: Discount | null) =>
  !d
    ? 'no discount'
    : d.type === 'PERCENT'
      ? `${money(d.value).toString()}% off`
      : `${formatMoney(d.value)} off`;

const lineName = (l: Line, c: Component) =>
  `${l.lineType === 'SET' ? `${l.description} — ${c.pieceName}` : l.description} — ${c.sku.variant.name}`;

/** What happens to a line already on the invoice. */
interface LineWork {
  line: Line;
  removed: boolean;
  /** New values of the line (when it changes and stays). */
  update: {
    quantity: number;
    unitPrice: string;
    discountType: Discount['type'] | null;
    discountValue: string | null;
    discountAmount: string;
    lineTotal: string;
  } | null;
  pieces: Map<string, { quantity: number; allocatedAmount: string; removed: boolean }>;
}

/** The role of each line of the cart priced for the revision. */
type CartRole =
  { kind: 'extra' } | { kind: 'inplace'; lineId: string } | { kind: 'new'; added: boolean };

type SkuInfo = Map<string, { colour: string; product: string; category: string }>;

@Injectable()
export class EditOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly approvals: ApprovalsService,
    private readonly permissions: PermissionsService,
    private readonly cancelPieces: CancelPiecesService,
    private readonly deliveries: DeliveriesService,
    private readonly clock: Clock,
  ) {}

  /** The invoice with what a revision needs: live lines, pieces, deliveries, payments, notes. */
  private async loadInvoice(db: Tx | PrismaService, invoiceId: string) {
    const i = await this.cancelPieces.load(db, invoiceId);
    if (i.status === 'CANCELLED') throw refuse('INVOICE_CANCELLED', 'This invoice is cancelled.');
    return i;
  }

  /** The scheduled delivery (and pickup) new units join: of this invoice, or carrying its pieces. */
  private async scheduledOf(db: Tx | PrismaService, invoiceId: string) {
    const open = await db.delivery.findMany({
      where: {
        status: 'SCHEDULED',
        OR: [{ invoiceId }, { items: { some: { component: { line: { invoiceId } } } } }],
      },
      orderBy: [{ scheduledDate: { sort: 'desc', nulls: 'last' } }, { number: 'desc' }],
    });
    return {
      DELIVERY: open.find((d) => d.type === 'DELIVERY') ?? null,
      PICKUP: open.find((d) => d.type === 'PICKUP') ?? null,
    };
  }

  /** The Edit order screen: the invoice's pieces (locked when delivered or on the truck). */
  async options(invoiceId: string) {
    const i = await this.loadInvoice(this.prisma, invoiceId);
    const lines = i.lines
      .filter(
        (l) =>
          l.components.some((c) => c.quantity - c.cancelledQty > 0) || l.lineType === 'SERVICE',
      )
      .map((l) => {
        const pieces = l.components.map((c) => {
          const { open, outForDelivery, scheduled } = cancellable(c);
          return {
            componentId: c.id,
            pieceName: c.pieceName,
            code: c.sku.code,
            colour: c.sku.variant.name,
            quantity: c.quantity,
            deliveredQty: c.deliveredQty,
            cancelledQty: c.cancelledQty,
            returnedQty: c.returnedQty,
            /** Units that can still change. */
            open,
            outForDelivery,
            onDelivery: scheduled.map((d) => `On ${deliveryName(d.delivery)}`),
          };
        });
        const editable = l.lineType !== 'SERVICE' && pieces.some((p) => p.open > 0);
        return {
          invoiceId: i.id,
          invoiceNumber: i.number,
          lineId: l.id,
          kind: l.lineType,
          description: l.description,
          colour: l.components[0]?.sku.variant.name ?? null,
          code: l.lineType === 'ITEM' ? (l.components[0]?.sku.code ?? null) : null,
          quantity: l.quantity,
          unitPrice: l.unitPrice.toFixed(2),
          discount: discountOf(l),
          lineTotal: l.lineTotal.toFixed(2),
          fulfilment: l.fulfilment,
          note: l.note,
          pieces,
          editable,
          locked: editable
            ? null
            : l.lineType === 'SERVICE'
              ? 'Services stay as they are'
              : pieces.some((p) => p.outForDelivery > 0)
                ? 'Out for delivery — finish or fail the delivery first'
                : 'Delivered or picked up — use Return / Exchange',
        };
      });
    const planned = await this.scheduledOf(this.prisma, i.id);
    return {
      startedFrom: { id: i.id, number: i.number },
      orderInvoiceId: i.id,
      customer: { id: i.customerId, name: customerName(i.customer) },
      invoices: [{ id: i.id, number: i.number }],
      revisionNo: i.revisionNo,
      subtotal: i.subtotal.toFixed(2),
      taxTotal: i.taxTotal.toFixed(2),
      taxRatePct: money(i.taxRatePct.toString()).toString(),
      total: i.total.toFixed(2),
      paid: money(i.amountPaid.toString()).plus(i.amountCredited.toString()).toFixed(2),
      lines,
      fulfilment: lines.some((l) => l.fulfilment === 'DELIVERY') ? 'DELIVERY' : 'PICKUP',
      newItemsDelivery: planned.DELIVERY ? this.plannedText(planned.DELIVERY) : null,
      financeSale: await isFinanceLocked(this.prisma, i.id),
      canEdit: true,
      history: await orderHistory(this.prisma, invoiceId),
    };
  }

  private plannedText(d: {
    number: number;
    type: string;
    scheduledDate: Date | null;
    windowStart: string | null;
    windowEnd: string | null;
  }) {
    const when = d.scheduledDate ? longDate(d.scheduledDate, 'UTC') : 'no date yet';
    const window = d.windowStart ? `, ${d.windowStart}–${d.windowEnd ?? ''}` : '';
    return `New items join ${d.type === 'PICKUP' ? 'pickup' : 'delivery'} DN-${d.number} (${when}${window}).`;
  }

  /** Everything worked out, nothing written: the new version, the stock moves and the money. */
  private async compute(
    db: Tx | PrismaService,
    i: Loaded,
    input: EditOrderPreviewInput,
    viewer: AuthContext,
  ) {
    if (money(input.deliveryCharge).greaterThan(0))
      throw refuse(
        'DELIVERY_CHARGE_STAYS',
        'The delivery charge stays as it is on a revised invoice.',
      );
    const all = i.lines.flatMap((l) => l.components.map((c) => ({ l, c })));
    if (new Set(input.pieces.map((p) => p.componentId)).size !== input.pieces.length)
      throw refuse('DUPLICATE_LINE', 'Each piece once, please.');
    if (new Set(input.discounts.map((d) => d.lineId)).size !== input.discounts.length)
      throw refuse('DUPLICATE_LINE', 'Each line once, please.');
    const wanted = new Map(input.pieces.map((p) => [p.componentId, p.keep]));
    for (const d of input.discounts) {
      const l = i.lines.find((x) => x.id === d.lineId);
      if (!l) throw refuse('BAD_ITEM', 'A line is not on this invoice.');
      if (l.lineType !== 'ITEM')
        throw refuse('ITEM_DISCOUNT_ONLY', 'Only a single item’s discount can be changed.');
      const c = l.components[0]!;
      if (!wanted.has(c.id)) wanted.set(c.id, cancellable(c).open);
    }

    const work = new Map<string, LineWork>();
    const workOf = (l: Line) => {
      let w = work.get(l.id);
      if (!w) {
        w = { line: l, removed: false, update: null, pieces: new Map() };
        work.set(l.id, w);
      }
      return w;
    };
    const changes: string[] = [];
    /** Units taken off a piece (they leave scheduled deliveries and reservations). */
    const off: { componentId: string; skuId: string; quantity: number }[] = [];
    /** Extra units on a piece already sold (reserved, they join the delivery). */
    const extra: { componentId: string; skuId: string; quantity: number; fulfilment: string }[] =
      [];
    const alsoFree = new Map<string, number>();
    const takeOff = (c: Component, n: number, priceOnly = false) => {
      if (n <= 0) return;
      if (!priceOnly) off.push({ componentId: c.id, skuId: c.skuId, quantity: n });
      alsoFree.set(c.skuId, (alsoFree.get(c.skuId) ?? 0) + n);
    };
    const cartLines: CartLine[] = [];
    const fixed: (FixedPrice | undefined)[] = [];
    const roles: CartRole[] = [];
    const setRemoves = new Map<string, Map<string, number>>();
    const itemLine = (c: Component, l: Line, quantity: number, discount: Discount | null) => ({
      kind: 'ITEM' as const,
      skuId: c.skuId,
      quantity,
      discount,
      fulfilment: l.fulfilment ?? ('PICKUP' as const),
      note: l.note,
    });

    for (const [componentId, keep] of wanted) {
      const found = all.find((x) => x.c.id === componentId);
      if (!found) throw refuse('BAD_ITEM', 'A piece is not on this invoice.');
      const { l, c } = found;
      const name = lineName(l, c);
      if (l.lineType === 'SERVICE')
        throw refuse('SERVICES_STAY', `${l.description}: services stay as they are.`);
      const { open, outForDelivery } = cancellable(c);
      const newDiscount = input.discounts.find((d) => d.lineId === l.id);
      const rediscount = !!newDiscount && !sameDiscount(newDiscount.discount, discountOf(l));
      if (l.lineType === 'SET' && keep > open)
        throw refuse(
          'SET_NO_ADD',
          `${name}: a sold set’s pieces can only be taken off. Add more as separate items.`,
        );
      if (open === 0 && (keep < open || rediscount || keep === 0))
        throw refuse(
          'NOT_CHANGEABLE',
          `${name}: nothing left to change${outForDelivery ? ' (out for delivery: finish or fail the delivery first)' : ' (delivered: use Return)'}.`,
        );
      if (l.lineType === 'SET') {
        if (keep < open) {
          const m = setRemoves.get(l.id) ?? new Map<string, number>();
          m.set(c.id, open - keep);
          setRemoves.set(l.id, m);
          takeOff(c, open - keep);
          changes.push(`Removed ${open - keep} × ${name}`);
        }
        continue;
      }
      // A single item: its units change in place. Units delivered, cancelled or on the truck stay.
      const history = c.quantity - open;
      if (rediscount) {
        const discount = newDiscount.discount ?? null;
        if (history === 0 && keep > 0) {
          // Nothing else on the line: re-priced in place with the new discount (approval as usual).
          cartLines.push(itemLine(c, l, keep, discount));
          fixed.push({ unitPrice: l.unitPrice.toFixed(2), discount, approved: false });
          roles.push({ kind: 'inplace', lineId: l.id });
          takeOff(c, open, true);
          if (keep < open) off.push({ componentId: c.id, skuId: c.skuId, quantity: open - keep });
          if (keep > open)
            extra.push({
              componentId: c.id,
              skuId: c.skuId,
              quantity: keep - open,
              fulfilment: l.fulfilment ?? 'PICKUP',
            });
        } else {
          // Units already delivered keep their price: the open units become a new line.
          this.itemUnits(workOf(l), c, l.quantity - open);
          takeOff(c, open);
          if (keep > 0) {
            cartLines.push(itemLine(c, l, keep, discount));
            fixed.push({ unitPrice: l.unitPrice.toFixed(2), discount, approved: false });
            roles.push({ kind: 'new', added: false });
          }
        }
        changes.push(
          keep === 0
            ? `Removed ${open} × ${name}`
            : `${name}: ${discountText(discountOf(l))} → ${discountText(discount)}${keep !== open ? ` (${open} → ${keep})` : ''}`,
        );
      } else if (keep < open) {
        this.itemUnits(workOf(l), c, l.quantity - (open - keep));
        takeOff(c, open - keep);
        changes.push(
          keep === 0 && history === 0
            ? `Removed ${open} × ${name}`
            : `${name}: ${l.quantity} → ${l.quantity - (open - keep)}`,
        );
      } else if (keep > open) {
        const units = keep - open;
        this.itemUnits(workOf(l), c, l.quantity + units);
        extra.push({
          componentId: c.id,
          skuId: c.skuId,
          quantity: units,
          fulfilment: l.fulfilment ?? 'PICKUP',
        });
        // Priced only to check the stock (Q4: same price and discount, no new approval).
        const discount = carriedDiscount(l, units);
        cartLines.push(itemLine(c, l, units, discount));
        fixed.push({ unitPrice: l.unitPrice.toFixed(2), discount, approved: true });
        roles.push({ kind: 'extra' });
        changes.push(`${name}: ${l.quantity} → ${l.quantity + units} (same price)`);
      }
    }

    // Pieces off a set: its price drops by their share (§25, like §22).
    for (const [lineId, removes] of setRemoves) {
      const l = i.lines.find((x) => x.id === lineId)!;
      const r = revisedSetLine({
        quantity: l.quantity,
        unitPrice: l.unitPrice.toFixed(2),
        discountAmount: l.discountAmount.toFixed(2),
        lineTotal: l.lineTotal.toFixed(2),
        components: l.components.map((c) => ({
          quantity: c.quantity,
          allocatedAmount: c.allocatedAmount.toFixed(2),
          remove: removes.get(c.id) ?? 0,
        })),
      });
      const w = workOf(l);
      if (r.removedAll) {
        w.removed = true;
        continue;
      }
      w.update = {
        quantity: l.quantity,
        unitPrice: r.unitPrice.toFixed(2),
        discountType: l.discountType,
        discountValue: l.discountValue?.toFixed(2) ?? null,
        discountAmount: r.discountAmount.toFixed(2),
        lineTotal: r.lineTotal.toFixed(2),
      };
      l.components.forEach((c, k) => {
        const p = r.components[k]!;
        if (p.removed)
          w.pieces.set(c.id, { quantity: c.quantity, allocatedAmount: '0', removed: true });
        else if (
          p.quantity !== c.quantity ||
          !p.allocatedAmount.equals(c.allocatedAmount.toString())
        )
          w.pieces.set(c.id, {
            quantity: p.quantity,
            allocatedAmount: p.allocatedAmount.toFixed(2),
            removed: false,
          });
      });
    }

    for (const l of input.lines) {
      cartLines.push(l);
      fixed.push(undefined);
      roles.push({ kind: 'new', added: true });
    }
    if (!cartLines.length && work.size === 0)
      throw refuse(
        'NOTHING_CHANGED',
        'Nothing changed: take pieces off, change them or add items.',
      );
    const priced: PricedCart | null = cartLines.length
      ? await priceCart(
          db,
          { customerId: i.customerId, lines: cartLines, billDiscount: null, deliveryCharge: '0' },
          viewer,
          this.clock.now(),
          { fixed, alsoFree },
        )
      : null;
    const newLines: PricedLine[] = [];
    priced?.lines.forEach((p, k) => {
      const role = roles[k]!;
      if (role.kind === 'new') {
        newLines.push(p);
        if (role.added)
          changes.push(
            `Added ${p.quantity} × ${p.description}${p.detail ? ` — ${p.detail.split(' · ')[0]}` : ''}`,
          );
      } else if (role.kind === 'inplace') {
        const w = workOf(i.lines.find((x) => x.id === role.lineId)!);
        w.update = {
          quantity: p.quantity,
          unitPrice: p.unitPrice,
          discountType: p.discount?.type ?? null,
          discountValue: p.discount ? money(p.discount.value).toFixed(2) : null,
          discountAmount: p.discountAmount,
          lineTotal: p.lineTotal,
        };
        w.pieces.set(w.line.components[0]!.id, {
          quantity: p.quantity,
          allocatedAmount: p.components[0]!.allocatedAmount,
          removed: false,
        });
      }
    });

    // The new version, its totals (GST once on the invoice) and the money.
    const before = versionOf(
      await db.invoice.findUniqueOrThrow({ where: { id: i.id }, include: VERSION_INCLUDE }),
    );
    const maxLineNo =
      (await db.invoiceLine.aggregate({ where: { invoiceId: i.id }, _max: { lineNo: true } }))._max
        .lineNo ?? 0;
    const next = EditOrderService.nextVersion(
      before,
      work,
      newLines,
      maxLineNo,
      await this.skuInfo(db, newLines),
    );
    if (!next.lines.length)
      throw refuse(
        'NOTHING_LEFT',
        'Nothing would be left on the invoice: use “Cancel order” instead.',
      );
    const totals = documentTotals({
      lines: next.lines
        .filter((l) => l.lineType !== 'SERVICE')
        .map((l) => ({
          lineGross: round2(money(l.unitPrice).times(l.quantity)),
          discountAmount: l.discountAmount,
        })),
      services: next.lines
        .filter((l) => l.lineType === 'SERVICE')
        .map((l) => ({ amount: l.lineTotal, taxable: l.isTaxable })),
      deliveryCharge: i.deliveryCharge.toFixed(2),
      taxRatePct: i.taxRatePct.toString(),
    });
    next.itemsTotal = totals.itemsTotal.toFixed(2);
    next.discountTotal = totals.discountTotal.toFixed(2);
    next.subtotal = totals.subtotal.toFixed(2);
    next.taxTotal = totals.taxTotal.toFixed(2);
    next.total = totals.total.toFixed(2);
    next.revisionNo = i.revisionNo + 1;
    next.at = this.clock.now().toISOString();

    const m = revisionMoney({
      newTotal: totals.total,
      amountPaid: i.amountPaid.toString(),
      amountCredited: i.amountCredited.toString(),
    });
    // Also an invoice paid with a Finance sale's value (Q5): store credit only.
    const finance = await isFinanceLocked(db, i.id);
    const available = await this.cancelPieces.available(db, i);
    const split = (allToStoreCredit: boolean) =>
      partialCancelRefund({
        amount: m.back,
        available,
        allToStoreCredit: allToStoreCredit || finance,
      });
    const normal = split(false);
    // "Give refund": the rows chosen on the refund screen (checked against the §22 split).
    const picked =
      input.refunds && m.back.greaterThan(0)
        ? chosenRevisionRefund({
            back: m.back,
            rows: input.refunds,
            suggested: normal,
            finance,
          })
        : null;
    const chosen = picked ?? split(input.allToStoreCredit);
    const unallocated = m.back.greaterThan(0)
      ? revisionUnallocate({
          allocations: i.allocations
            .filter((a) => a.payment.status === 'CONFIRMED')
            .map((a) => ({
              key: a.paymentId,
              method: a.payment.method,
              number: a.payment.number,
              amount: a.amount.toString(),
            })),
          // The payments come off the way they were paid (§22), whatever method the money goes
          // back by; with the Owner's "all to store credit", store credit first (Q2).
          refunds: (picked ? normal : chosen).refunds.map((r) => ({
            method: r.method,
            paid: r.paid,
          })),
          storeCredit: (picked ? normal : chosen).storeCredit,
        })
      : [];
    next.amountPaid = round2(money(i.amountPaid.toString()).minus(m.back)).toFixed(2);
    next.payments = before.payments
      .map((p) => {
        const low = unallocated.find((u) => u.key === p.paymentId);
        return low ? { ...p, amount: money(p.amount).minus(low.amount).toFixed(2) } : p;
      })
      .filter((p) => money(p.amount).greaterThan(0));

    return {
      before,
      next,
      work,
      newLines,
      off,
      extra,
      priced,
      m,
      finance,
      split: chosen,
      refundOwnerNeeded: picked?.ownerNeeded ?? false,
      unallocated,
      changes,
      ownerChoiceMatters: !finance && normal.refunds.length > 0,
      costDelta: versionCost(next).minus(versionCost(before)),
    };
  }

  /** A single item's line for `quantity` units (fewer: taken off; more: Q4 same price). */
  private itemUnits(w: LineWork, c: Component, quantity: number) {
    const l = w.line;
    if (quantity === 0) {
      w.removed = true;
      return;
    }
    const r = revisedItemLine({
      quantity: l.quantity,
      newQuantity: quantity,
      unitPrice: l.unitPrice.toFixed(2),
      discount: discountOf(l),
      discountAmount: l.discountAmount.toFixed(2),
      lineTotal: l.lineTotal.toFixed(2),
      allocatedAmount: c.allocatedAmount.toFixed(2),
    });
    w.update = {
      quantity,
      unitPrice: l.unitPrice.toFixed(2),
      discountType: r.discount?.type ?? null,
      discountValue: r.discount ? money(r.discount.value).toFixed(2) : null,
      discountAmount: r.discountAmount.toFixed(2),
      lineTotal: r.lineTotal.toFixed(2),
    };
    w.pieces.set(c.id, { quantity, allocatedAmount: r.allocatedAmount.toFixed(2), removed: false });
  }

  /** Colour, product and category of the SKUs on new lines (kept in the stored version). */
  private async skuInfo(db: Tx | PrismaService, lines: PricedLine[]): Promise<SkuInfo> {
    const ids = [...new Set(lines.flatMap((l) => l.components.map((c) => c.skuId)))];
    if (!ids.length) return new Map();
    const skus = await db.sku.findMany({
      where: { id: { in: ids } },
      include: { variant: true, product: { include: { category: true } } },
    });
    return new Map(
      skus.map((s) => [
        s.id,
        { colour: s.variant.name, product: s.product.name, category: s.product.category.name },
      ]),
    );
  }

  /** The version after the changes (totals filled in by the caller); new lines get their ids now. */
  private static nextVersion(
    before: InvoiceVersion,
    work: Map<string, LineWork>,
    newLines: PricedLine[],
    maxLineNo: number,
    info: SkuInfo,
  ): InvoiceVersion {
    const lines: VersionLine[] = before.lines.flatMap((v) => {
      const w = work.get(v.id);
      if (!w) return [v];
      if (w.removed) return [];
      return [
        {
          ...v,
          ...(w.update ?? {}),
          components: v.components.flatMap((c) => {
            const p = w.pieces.get(c.id);
            if (!p) return [c];
            if (p.removed) return [];
            return [{ ...c, quantity: p.quantity, allocatedAmount: p.allocatedAmount }];
          }),
        },
      ];
    });
    newLines.forEach((p, k) => {
      lines.push({
        id: randomUUID(),
        lineNo: maxLineNo + k + 1,
        lineType: p.kind,
        description: p.description,
        quantity: p.quantity,
        unitPrice: p.unitPrice,
        discountType: p.discount?.type ?? null,
        discountValue: p.discount ? money(p.discount.value).toFixed(2) : null,
        discountAmount: p.discountAmount,
        lineTotal: p.lineTotal,
        fulfilment: p.service ? null : p.fulfilment,
        isTaxable: p.service?.taxable ?? true,
        note: p.note,
        components: p.components.map((c) => ({
          id: randomUUID(),
          skuId: c.skuId,
          code: c.code,
          pieceName: c.pieceName,
          colour: info.get(c.skuId)?.colour ?? '',
          product: info.get(c.skuId)?.product ?? p.description,
          category: info.get(c.skuId)?.category ?? '',
          quantity: c.quantity,
          individualPrice: c.individualPrice,
          allocatedAmount: c.allocatedAmount,
          unitCost: c.unitCost ?? '0.0000',
        })),
      });
    });
    return { ...before, lines };
  }

  private static out(c: Awaited<ReturnType<EditOrderService['compute']>>) {
    const priced = c.priced;
    return {
      revisionNo: c.next.revisionNo,
      changes: c.changes,
      before: { subtotal: c.before.subtotal, taxTotal: c.before.taxTotal, total: c.before.total },
      after: {
        itemsTotal: c.next.itemsTotal,
        discountTotal: c.next.discountTotal,
        deliveryCharge: c.next.deliveryCharge,
        subtotal: c.next.subtotal,
        taxTotal: c.next.taxTotal,
        total: c.next.total,
      },
      difference: delta(c.before.total, c.next.total).toFixed(2),
      lines: c.next.lines.map((l) => ({
        /** The invoice line it is (a new line: a new id). */
        lineId: l.id,
        description: l.description,
        detail:
          l.lineType === 'SET'
            ? `${l.components[0]?.colour ?? ''} · ${l.components.map((x) => `${x.quantity} × ${x.pieceName}`).join(', ')}`
            : l.lineType === 'ITEM'
              ? `${l.components[0]?.colour ?? ''} · ${l.components[0]?.code ?? ''}`
              : (l.note ?? ''),
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        discountAmount: l.discountAmount,
        lineTotal: l.lineTotal,
        status: !c.before.lines.some((b) => b.id === l.id)
          ? 'new'
          : c.work.has(l.id)
            ? 'changed'
            : 'same',
      })),
      removed: c.before.lines
        .filter((b) => !c.next.lines.some((l) => l.id === b.id))
        .map((b) => ({ description: b.description, quantity: b.quantity, lineTotal: b.lineTotal })),
      problems: priced?.problems ?? [],
      needsApproval: priced?.needsApproval ?? false,
      ownerApprovalOnly: priced?.ownerApprovalOnly ?? false,
      paid: money(c.before.amountPaid).plus(c.before.amountCredited).toFixed(2),
      toPay: c.m.toPay.toFixed(2),
      back: c.m.back.toFixed(2),
      ...CancelPiecesService.splitOut(c.split),
      financeSale: c.finance,
      ownerChoiceMatters: c.ownerChoiceMatters,
      refundOwnerNeeded: c.refundOwnerNeeded,
    };
  }

  async preview(invoiceId: string, input: EditOrderPreviewInput, by: AuthContext) {
    const i = await this.loadInvoice(this.prisma, invoiceId);
    return EditOrderService.out(await this.compute(this.prisma, i, input, by));
  }

  async save(invoiceId: string, input: EditOrderInput, by: AuthContext) {
    const first = await this.prisma.invoice.findUnique({ where: { id: invoiceId } });
    if (!first) throw new AppError('NOT_FOUND', 'Invoice not found.', HttpStatus.NOT_FOUND);
    const approvedBy = await this.approvals.verifyPin(
      input,
      'EDIT_ORDER',
      'EDIT_ORDER',
      { invoice: first.number },
      by,
    );
    const isOwner = await this.approvals.isOwner(approvedBy);
    const approver = await this.prisma.user.findUniqueOrThrow({ where: { id: approvedBy } });
    const canApproveDiscount = (await this.permissions.effective(approvedBy)).has(
      'APPROVE_DISCOUNT',
    );

    return runInTransaction(this.prisma, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${invoiceId}::uuid FOR UPDATE`;
      const i = await this.loadInvoice(tx, invoiceId);
      const pending = await tx.payment.count({
        where: { forInvoiceId: i.id, status: 'PENDING_VERIFICATION' },
      });
      if (pending)
        throw refuse(
          'PENDING_PAYMENT',
          'An e-Transfer for this invoice is still pending: confirm it or mark it not received first.',
        );
      const planned = await this.scheduledOf(tx, i.id);
      const c = await this.compute(tx, i, input, by);
      const { m, priced } = c;
      if (input.shown && (!m.toPay.equals(input.shown.toPay) || !m.back.equals(input.shown.back)))
        throw refuse(
          'CHANGED',
          `The order changed: to pay ${formatMoney(m.toPay)}, back ${formatMoney(m.back)} now. Check it again.`,
        );
      if (c.finance && !isOwner)
        throw forbid(
          'FINANCE_NO_RETURNS',
          'Finance sale — only the Owner (PIN) can edit this order, and money back is store credit only.',
        );
      if (c.refundOwnerNeeded && !isOwner)
        throw forbid(
          'OWNER_ONLY_REFUND_METHOD',
          'Another way than the customer paid, or store credit, needs the Owner (PIN).',
        );
      if (input.refunds && m.back.isZero())
        throw refuse('NOTHING_BACK', 'Nothing goes back to the customer on this change.');
      if (input.allToStoreCredit && c.ownerChoiceMatters && !isOwner)
        throw forbid(
          'OWNER_ONLY_STORE_CREDIT',
          'Only the Owner (PIN) may keep the money as store credit. Otherwise it goes back the way it was paid.',
        );
      if (priced?.problems.length) throw refuse('CANNOT_SELL', priced.problems.join(' '));
      if (priced?.needsApproval && !canApproveDiscount)
        throw forbid(
          'APPROVAL_NEEDED',
          'A new price or discount needs approval: the person entering the PIN must be able to approve discounts.',
        );
      if (priced?.ownerApprovalOnly && !isOwner)
        throw forbid(
          'OWNER_APPROVAL_NEEDED',
          'Only the Owner can approve a price below the minimum profit (Settings → Discounts & profit).',
        );
      await this.checkStock(tx, c);

      // 1. The revision first: the database allows the changes below only inside it.
      const revision = await tx.invoiceRevision.create({
        data: {
          invoiceId: i.id,
          revisionNo: c.next.revisionNo,
          at: new Date(c.next.at),
          reason: input.reason,
          note: input.note,
          changes: c.changes,
          previous: asJson(c.before),
          next: asJson(c.next),
          previousTotal: c.before.total,
          newTotal: c.next.total,
          subtotalDelta: delta(c.before.subtotal, c.next.subtotal).toFixed(2),
          taxDelta: delta(c.before.taxTotal, c.next.taxTotal).toFixed(2),
          costDelta: c.costDelta.toFixed(4),
          toPay: m.toPay.toFixed(2),
          back: m.back.toFixed(2),
          unallocated: c.unallocated.map((u) => ({
            paymentId: u.key,
            amount: u.amount.toFixed(2),
          })),
          createdById: by.userId,
          approvedById: approvedBy,
        },
      });
      await tx.$queryRaw`SELECT set_config('hcf.revision', ${revision.id}, true)`;

      // 2. Units off come off scheduled deliveries and are no longer reserved.
      const added = c.next.lines.filter((l) => !c.before.lines.some((b) => b.id === l.id));
      const newTypes = new Set<string>([
        ...added.flatMap((l) => (l.fulfilment && l.components.length ? [l.fulfilment] : [])),
        ...c.extra.map((x) => x.fulfilment),
      ]);
      const keepOpen = new Set(
        (['DELIVERY', 'PICKUP'] as const)
          .filter((t) => newTypes.has(t) && planned[t])
          .map((t) => planned[t]!.id),
      );
      const note = `Invoice #${i.number} revised (revision ${c.next.revisionNo})`;
      const taken = await this.cancelPieces.takeOffDeliveriesInTx(tx, i, c.off, {
        note,
        by,
        keepOpen,
      });
      for (const o of c.off) await this.cancelPieces.releaseInTx(tx, o.componentId, o.quantity);

      // 3. The lines: removed ones are kept and hidden; changed ones updated; new ones added.
      for (const w of c.work.values()) {
        if (w.removed) {
          await tx.invoiceLine.update({
            where: { id: w.line.id },
            data: { removedInRevisionId: revision.id },
          });
          for (const comp of w.line.components)
            await tx.invoiceLineComponent.update({
              where: { id: comp.id },
              data: { removedInRevisionId: revision.id },
            });
          continue;
        }
        if (w.update) await tx.invoiceLine.update({ where: { id: w.line.id }, data: w.update });
        for (const [componentId, p] of w.pieces)
          await tx.invoiceLineComponent.update({
            where: { id: componentId },
            data: p.removed
              ? { removedInRevisionId: revision.id }
              : { quantity: p.quantity, allocatedAmount: p.allocatedAmount },
          });
      }
      for (const x of c.extra)
        await tx.stockReservation.create({
          data: { componentId: x.componentId, skuId: x.skuId, quantity: x.quantity },
        });
      const addedUnits: { componentId: string; quantity: number; fulfilment: string | null }[] = [];
      for (const [k, v] of added.entries()) {
        const p = c.newLines[k]!;
        await tx.invoiceLine.create({
          data: {
            id: v.id,
            invoiceId: i.id,
            lineNo: v.lineNo,
            lineType: v.lineType,
            description: v.description,
            variantId: p.variantId,
            priceRule: p.priceRule,
            quantity: v.quantity,
            unitPrice: v.unitPrice,
            discountType: v.discountType,
            discountValue: v.discountValue,
            discountAmount: v.discountAmount,
            lineTotal: v.lineTotal,
            fulfilment: v.fulfilment,
            serviceId: p.service?.id ?? null,
            isTaxable: v.isTaxable,
            note: v.note,
            approvedById: p.check.result === 'needsPin' ? approvedBy : null,
            addedInRevisionId: revision.id,
          },
        });
        for (const comp of v.components) {
          await tx.invoiceLineComponent.create({
            data: {
              id: comp.id,
              lineId: v.id,
              skuId: comp.skuId,
              pieceName: comp.pieceName,
              quantity: comp.quantity,
              individualPrice: comp.individualPrice,
              allocatedAmount: comp.allocatedAmount,
              unitCost: comp.unitCost,
            },
          });
          await tx.stockReservation.create({
            data: { componentId: comp.id, skuId: comp.skuId, quantity: comp.quantity },
          });
          addedUnits.push({
            componentId: comp.id,
            quantity: comp.quantity,
            fulfilment: v.fulfilment,
          });
        }
      }

      // New units join the invoice's scheduled delivery / pickup (one delivery for the order).
      const joined: string[] = [];
      for (const type of ['DELIVERY', 'PICKUP'] as const) {
        const d = planned[type];
        const items = [
          ...addedUnits.filter((x) => x.fulfilment === type),
          ...c.extra.filter((x) => x.fulfilment === type),
        ].map((x) => ({ componentId: x.componentId, quantity: x.quantity }));
        if (!d || !items.length) continue;
        const j = await this.deliveries.addItemsInTx(
          tx,
          d.id,
          items,
          `Invoice #${i.number} revised: ${items.reduce((t, x) => t + x.quantity, 0)} piece(s) added`,
          by,
        );
        joined.push(j.label);
      }

      // 4. The invoice: new totals, revision number, status; the money back.
      const status = await this.statusAfter(tx, i.id, i.status);
      await tx.invoice.update({
        where: { id: i.id },
        data: {
          itemsTotal: c.next.itemsTotal,
          discountTotal: c.next.discountTotal,
          subtotal: c.next.subtotal,
          taxTotal: c.next.taxTotal,
          total: c.next.total,
          revisionNo: c.next.revisionNo,
          revisedAt: new Date(c.next.at),
          status,
          ...(m.back.greaterThan(0) ? { amountPaid: c.next.amountPaid } : {}),
        },
      });
      for (const u of c.unallocated)
        await tx.paymentAllocation.update({
          where: { paymentId_invoiceId: { paymentId: u.key, invoiceId: i.id } },
          data: { amount: { decrement: u.amount.toFixed(2) } },
        });
      for (const f of c.split.refunds)
        await tx.refund.create({
          data: {
            customerId: i.customerId,
            invoiceRevisionId: revision.id,
            method: f.method,
            amount: f.refund.toFixed(2),
            cashRounding: f.cashRounding.toFixed(2),
            reference: input.refunds?.find((r) => r.method === f.method)?.reference ?? null,
            processedById: by.userId,
          },
        });
      if (c.split.storeCredit.greaterThan(0))
        await tx.storeCreditTransaction.create({
          data: {
            customerId: i.customerId,
            amount: c.split.storeCredit.toFixed(2),
            source: 'INVOICE_REVISED',
            sourceId: revision.id,
            note,
          },
        });

      const backText = [
        ...c.split.refunds.map(
          (f) =>
            `${methodLabel(f.method)} ${f.refund.toFixed(2)}${f.cashRounding.isZero() ? '' : ` (cash rounding ${f.cashRounding.toFixed(2)})`}`,
        ),
        ...(c.split.storeCredit.greaterThan(0)
          ? [`Store credit ${c.split.storeCredit.toFixed(2)}`]
          : []),
      ].join(' · ');
      await this.activity.log(
        {
          action: 'ORDER_EDITED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Invoice',
          entityId: i.id,
          details: {
            invoice: `#${i.number}`,
            revision: c.next.revisionNo,
            changes: c.changes,
            totalBefore: c.before.total,
            totalAfter: c.next.total,
            toPay: m.toPay.toFixed(2),
            ...(backText ? { back: backText } : {}),
            reason: input.reason,
            ...(input.note ? { note: input.note } : {}),
            approvedBy: approver.fullName,
            ...(c.finance ? { financeSale: 'Allowed by the Owner, store credit only' } : {}),
            ...(input.allToStoreCredit && c.ownerChoiceMatters
              ? { ownerChose: 'All to store credit' }
              : {}),
            ...(c.refundOwnerNeeded ? { ownerChose: `Refund: ${backText}` } : {}),
            ...(taken.removed.length ? { removedFromDeliveries: taken.removed } : {}),
            ...(taken.deliveriesCancelled.length
              ? { deliveriesCancelled: taken.deliveriesCancelled.join(', ') }
              : {}),
            ...(joined.length ? { addedToDeliveries: joined.join(', ') } : {}),
          },
        },
        tx,
      );
      return {
        revisionId: revision.id,
        revisionNo: c.next.revisionNo,
        invoice: { id: i.id, number: i.number },
        total: c.next.total,
        toPay: m.toPay.toFixed(2),
        back: m.back.toFixed(2),
        deliveries: joined,
      };
    });
  }

  /** Lock the stock of the SKUs that get more units and check what is free (like a sale). */
  private async checkStock(tx: Tx, c: Awaited<ReturnType<EditOrderService['compute']>>) {
    const need = new Map<string, number>();
    const add = (skuId: string, n: number) => need.set(skuId, (need.get(skuId) ?? 0) + n);
    for (const x of c.extra) add(x.skuId, x.quantity);
    for (const l of c.next.lines.filter((v) => !c.before.lines.some((b) => b.id === v.id)))
      for (const comp of l.components) add(comp.skuId, comp.quantity);
    const skuIds = [...need.keys()].sort();
    if (!skuIds.length) return;
    const levels = await tx.$queryRaw<{ skuId: string; onHand: number }[]>`
      SELECT "skuId", "onHand" FROM "StockLevel" WHERE "skuId" = ANY(${skuIds}::uuid[])
      ORDER BY "skuId", "locationId" FOR UPDATE`;
    const reserved = await tx.stockReservation.groupBy({
      by: ['skuId'],
      where: { skuId: { in: skuIds }, status: 'ACTIVE' },
      _sum: { quantity: true },
    });
    for (const skuId of skuIds) {
      const onHand = levels.filter((l) => l.skuId === skuId).reduce((t, l) => t + l.onHand, 0);
      const freed = c.off.filter((o) => o.skuId === skuId).reduce((t, o) => t + o.quantity, 0);
      const free = onHand - (reserved.find((r) => r.skuId === skuId)?._sum.quantity ?? 0) + freed;
      if (free < need.get(skuId)!)
        throw refuse(
          'NOT_ENOUGH_STOCK',
          `Not enough stock: only ${Math.max(0, free)} available, ${need.get(skuId)} needed.`,
        );
    }
  }

  /** Delivered / cancelled units against what is on the invoice now. */
  private async statusAfter(tx: Tx, invoiceId: string, status: string) {
    type Status = 'ISSUED' | 'PARTIALLY_FULFILLED' | 'COMPLETED';
    const comps = await tx.invoiceLineComponent.findMany({
      where: { removedInRevisionId: null, line: { invoiceId, removedInRevisionId: null } },
    });
    if (!comps.length) return status as Status;
    const left = comps.reduce(
      (t, x) => t + Math.max(0, x.quantity - x.deliveredQty - x.cancelledQty),
      0,
    );
    if (left <= 0) return 'COMPLETED' as Status;
    return (comps.some((x) => x.deliveredQty > 0) ? 'PARTIALLY_FULFILLED' : 'ISSUED') as Status;
  }
}
