/**
 * "Edit order" (client 2026-12-29, calculations §23). It feels like editing, but the issued invoices
 * never change (rule 6). In ONE transaction:
 *  1. the pieces taken off (or changed) go on a credit note per invoice they were on — the §22 rules
 *     of "Cancel some pieces" (allocated share + GST, off scheduled deliveries, reservations freed);
 *  2. the new and changed items go on ONE new invoice (next number), same customer; extra units of a
 *     line already sold keep its price and discount (Q4); new items go on a delivery with the same
 *     day, time, address and driver as the order's scheduled delivery;
 *  3. money (§23): each credit first lowers its own invoice's balance (Q3), the rest pays the new
 *     invoice (store credit used at once), and what is still left goes back as in §22;
 *  4. OrderEdit links it all for the order history; Activity log ORDER_EDITED.
 * The ORDER is the first invoice + every invoice an edit made (order-chain.ts): an edit started
 * from any of them sees the not-yet-delivered pieces of all of them.
 * Who: "Edit order" or selling permission to start; a PIN of someone with "Edit order" to save; a
 * Finance sale (also one paid with a Finance sale's value, Q5): the Owner's PIN, store credit only.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { formatMoney, money, orderEditMoney, round2 } from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { PermissionsService } from '../auth/permissions.service.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { runInTransaction, type Tx } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CancelPiecesService,
  cancellable,
  deliveryName,
  label,
  type Loaded,
} from './cancel-pieces.service.js';
import { customerName, invoiceOwing, methodLabel } from './customers.service.js';
import { DeliveriesService } from './deliveries.service.js';
import { longDate } from './documents/documents.service.js';
import { isFinanceLocked } from './finance-lock.js';
import { orderChain, orderHistory } from './order-chain.js';
import { PaymentsService } from './payments.service.js';
import {
  CartLineSchema,
  CartSchema,
  priceCart,
  type CartLine,
  type FixedPrice,
  type PricedCart,
} from './pricing.js';
import { SalesService, type ConfirmInput } from './sales.service.js';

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
  /** Single-item lines re-sold with a new discount (their units still to come). */
  discounts: z
    .array(z.object({ lineId: z.uuid(), discount: CartSchema.shape.billDiscount }))
    .max(100)
    .default([]),
  /** New items (the POS cart). */
  lines: z.array(CartLineSchema).max(100).default([]),
  /** Q6: none unless the staff add one. */
  deliveryCharge: CartSchema.shape.deliveryCharge,
  /** The Owner's choice: what goes back stays as store credit. */
  allToStoreCredit: z.boolean().default(false),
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

/** A discount as the cart sends it. */
type Discount = { type: 'PERCENT' | 'AMOUNT'; value: string };

type Line = Loaded['lines'][number];
type Component = Line['components'][number];

const discountOf = (l: Line): Discount | null =>
  l.discountType && l.discountValue && money(l.discountValue.toString()).greaterThan(0)
    ? { type: l.discountType, value: l.discountValue.toFixed(2) }
    : null;

/** Q4: the line's own discount for `units` more units (a $ discount shared per unit). */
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

interface Plan {
  /** Per invoice: units taken off. */
  cancels: Map<string, { componentId: string; quantity: number }[]>;
  /** Lines of the new invoice made from lines already sold, and their fixed price. */
  carried: { line: CartLine; fixed: FixedPrice }[];
  changes: string[];
  alsoFree: Map<string, number>;
}

@Injectable()
export class EditOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly approvals: ApprovalsService,
    private readonly permissions: PermissionsService,
    private readonly cancelPieces: CancelPiecesService,
    private readonly sales: SalesService,
    private readonly payments: PaymentsService,
    private readonly deliveries: DeliveriesService,
    private readonly clock: Clock,
  ) {}

  /** Every invoice of the order (oldest first), cancelled ones left out. */
  private async loadOrder(db: Tx | PrismaService, invoiceId: string) {
    const start = await db.invoice.findUnique({ where: { id: invoiceId } });
    if (!start) throw new AppError('NOT_FOUND', 'Invoice not found.', HttpStatus.NOT_FOUND);
    const chain = await orderChain(db, invoiceId);
    const invoices: Loaded[] = [];
    for (const id of chain.ids) {
      const i = await this.cancelPieces.load(db, id);
      if (i.status !== 'CANCELLED') invoices.push(i);
    }
    invoices.sort((a, b) => a.number - b.number);
    return { start, chain, invoices };
  }

  /** The order's scheduled delivery (and pickup) that new items join: same day, time, driver. */
  private async scheduledOf(db: Tx | PrismaService, ids: string[]) {
    const open = await db.delivery.findMany({
      where: { invoiceId: { in: ids }, status: 'SCHEDULED' },
      orderBy: [{ scheduledDate: { sort: 'desc', nulls: 'last' } }, { number: 'desc' }],
    });
    return {
      DELIVERY: open.find((d) => d.type === 'DELIVERY') ?? null,
      PICKUP: open.find((d) => d.type === 'PICKUP') ?? null,
    };
  }

  /** The Edit order screen: the order's pieces (locked when delivered or on the truck). */
  async options(invoiceId: string) {
    const { start, chain, invoices } = await this.loadOrder(this.prisma, invoiceId);
    const customer = await this.prisma.customer.findUniqueOrThrow({
      where: { id: start.customerId },
    });
    const lines = invoices.flatMap((i) =>
      i.lines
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
                ? 'Services stay on their invoice'
                : pieces.some((p) => p.outForDelivery > 0)
                  ? 'Out for delivery — finish or fail the delivery first'
                  : 'Delivered or picked up — use Return / Exchange',
          };
        }),
    );
    const planned = await this.scheduledOf(this.prisma, chain.ids);
    const finance = (
      await Promise.all(invoices.map((i) => isFinanceLocked(this.prisma, i.id)))
    ).some(Boolean);
    return {
      startedFrom: { id: start.id, number: start.number },
      orderInvoiceId: chain.orderInvoiceId,
      customer: { id: customer.id, name: customerName(customer) },
      invoices: invoices.map((i) => ({ id: i.id, number: i.number })),
      lines,
      fulfilment: lines.some((l) => l.fulfilment === 'DELIVERY') ? 'DELIVERY' : 'PICKUP',
      newItemsDelivery: planned.DELIVERY ? this.plannedText(planned.DELIVERY) : null,
      financeSale: finance,
      canEdit: lines.some((l) => l.editable) || invoices.length > 0,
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

  /** What changes: units off per invoice, and the lines carried to the new invoice. */
  private plan(invoices: Loaded[], input: EditOrderPreviewInput): Plan {
    const all = invoices.flatMap((i) =>
      i.lines.flatMap((l) => l.components.map((c) => ({ i, l, c }))),
    );
    if (new Set(input.pieces.map((p) => p.componentId)).size !== input.pieces.length)
      throw refuse('DUPLICATE_LINE', 'Each piece once, please.');
    if (new Set(input.discounts.map((d) => d.lineId)).size !== input.discounts.length)
      throw refuse('DUPLICATE_LINE', 'Each line once, please.');
    const wanted = new Map(input.pieces.map((p) => [p.componentId, p.keep]));
    for (const d of input.discounts) {
      const found = all.find((x) => x.l.id === d.lineId);
      if (!found) throw refuse('BAD_ITEM', 'A line is not on this order.');
      if (found.l.lineType !== 'ITEM')
        throw refuse('ITEM_DISCOUNT_ONLY', 'Only a single item’s discount can be changed.');
      const c = found.l.components[0]!;
      if (!wanted.has(c.id)) wanted.set(c.id, cancellable(c).open);
    }
    const plan: Plan = { cancels: new Map(), carried: [], changes: [], alsoFree: new Map() };
    const cancel = (i: Loaded, c: Component, quantity: number) => {
      if (quantity <= 0) return;
      plan.cancels.set(i.id, [...(plan.cancels.get(i.id) ?? []), { componentId: c.id, quantity }]);
      plan.alsoFree.set(c.skuId, (plan.alsoFree.get(c.skuId) ?? 0) + quantity);
    };
    for (const [componentId, keep] of wanted) {
      const found = all.find((x) => x.c.id === componentId);
      if (!found) throw refuse('BAD_ITEM', 'A piece is not on this order.');
      const { i, l, c } = found;
      const name = lineName(l, c);
      if (l.lineType === 'SERVICE')
        throw refuse('SERVICES_STAY', `${l.description}: services stay on their invoice.`);
      const { open, outForDelivery } = cancellable(c);
      const newDiscount = input.discounts.find((d) => d.lineId === l.id);
      const rediscount = !!newDiscount && !sameDiscount(newDiscount.discount, discountOf(l));
      if (l.lineType === 'SET' && keep > open)
        throw refuse(
          'SET_NO_ADD',
          `${name}: a sold set’s pieces can only be taken off. Add more as separate items.`,
        );
      if (keep < open || rediscount || (open === 0 && keep === 0)) {
        if (open === 0)
          throw refuse(
            'NOT_CHANGEABLE',
            `${name}: nothing left to change${outForDelivery ? ' (out for delivery: finish or fail the delivery first)' : ' (delivered: use Return)'}.`,
          );
      }
      if (rediscount) {
        cancel(i, c, open);
        if (keep > 0) {
          const discount = newDiscount.discount ?? null;
          plan.carried.push({
            line: {
              kind: 'ITEM',
              skuId: c.skuId,
              quantity: keep,
              discount,
              fulfilment: l.fulfilment ?? 'PICKUP',
              note: l.note,
            },
            fixed: { unitPrice: l.unitPrice.toFixed(2), discount, approved: false },
          });
        }
        plan.changes.push(
          `${open} × ${name} (invoice #${i.number}) re-sold as ${keep} with ${discountText(newDiscount.discount ?? null)}`,
        );
      } else if (keep < open) {
        cancel(i, c, open - keep);
        plan.changes.push(`Removed ${open - keep} × ${name} (invoice #${i.number})`);
      } else if (keep > open) {
        const extra = keep - open;
        const discount = carriedDiscount(l, extra);
        plan.carried.push({
          line: {
            kind: 'ITEM',
            skuId: c.skuId,
            quantity: extra,
            discount,
            fulfilment: l.fulfilment ?? 'PICKUP',
            note: l.note,
          },
          fixed: { unitPrice: l.unitPrice.toFixed(2), discount, approved: true },
        });
        plan.changes.push(`Added ${extra} × ${name} (same price as invoice #${i.number})`);
      }
    }
    return plan;
  }

  /** Everything worked out, nothing written: the credit notes, the new invoice and the money. */
  private async compute(
    db: Tx | PrismaService,
    invoices: Loaded[],
    customerId: string,
    input: EditOrderPreviewInput,
    viewer: AuthContext,
  ) {
    const plan = this.plan(invoices, input);
    const lines = [...plan.carried.map((x) => x.line), ...input.lines];
    const fixed = plan.carried.map((x) => x.fixed);
    if (!lines.length && money(input.deliveryCharge).greaterThan(0))
      throw refuse(
        'NOTHING_TO_INVOICE',
        'A delivery charge needs at least one item on the new invoice.',
      );
    if (!lines.length && plan.cancels.size === 0)
      throw refuse(
        'NOTHING_CHANGED',
        'Nothing changed: take pieces off, change them or add items.',
      );
    for (const l of input.lines)
      plan.changes.push(`Added ${l.quantity} × new ${l.kind === 'SERVICE' ? 'service' : 'item'}`);
    const cart = { customerId, lines, billDiscount: null, deliveryCharge: input.deliveryCharge };
    const priced: PricedCart | null = lines.length
      ? await priceCart(db, cart, viewer, this.clock.now(), { fixed, alsoFree: plan.alsoFree })
      : null;
    if (priced)
      // Name the new items in the history by what was priced.
      plan.changes.splice(
        plan.changes.length - input.lines.length,
        input.lines.length,
        ...priced.lines
          .slice(plan.carried.length)
          .map(
            (l) =>
              `Added ${l.quantity} × ${l.description}${l.detail ? ` — ${l.detail.split(' · ')[0]}` : ''}`,
          ),
      );

    const sources: {
      i: Loaded;
      items: { componentId: string; quantity: number }[];
      r: Awaited<ReturnType<CancelPiecesService['compute']>>;
      available: Awaited<ReturnType<CancelPiecesService['available']>>;
    }[] = [];
    for (const i of invoices) {
      const items = plan.cancels.get(i.id);
      if (!items) continue;
      const r = await this.cancelPieces.compute(
        db,
        i,
        { items, refundDelivery: false, allToStoreCredit: false },
        { orderEdit: true },
      );
      sources.push({ i, items, r, available: await this.cancelPieces.available(db, i) });
    }
    const moneyOf = (allToStoreCredit: boolean) =>
      orderEditMoney({
        sources: sources.map((s) => ({
          credit: s.r.note.total,
          owing: invoiceOwing(s.i),
          available: s.available,
          allToStoreCredit: s.r.finance,
        })),
        newTotal: priced?.totals.total ?? '0',
        allToStoreCredit,
      });
    const m = moneyOf(input.allToStoreCredit);
    const normal = moneyOf(false);
    return {
      plan,
      cart,
      fixed,
      priced,
      sources,
      m,
      finance: sources.some((s) => s.r.finance),
      ownerChoiceMatters: normal.sources.some((s) => s.refund.refunds.length > 0),
    };
  }

  private static out(c: Awaited<ReturnType<EditOrderService['compute']>>) {
    return {
      creditNotes: c.sources.map((s, k) => {
        const money = c.m.sources[k]!;
        return {
          invoiceId: s.i.id,
          invoiceNumber: s.i.number,
          lines: s.items.map((it) => ({
            description: label(s.i, it.componentId),
            quantity: it.quantity,
            amount:
              s.r.note.componentAmounts[
                s.r.components.findIndex((x) => x.id === it.componentId)
              ]!.toFixed(2),
          })),
          subtotal: s.r.note.subtotal.toFixed(2),
          taxTotal: s.r.note.taxTotal.toFixed(2),
          total: s.r.note.total.toFixed(2),
          toBalance: money.toBalance.toFixed(2),
          used: money.used.toFixed(2),
          ...CancelPiecesService.splitOut(money.refund),
        };
      }),
      newInvoice: c.priced
        ? {
            lines: c.priced.lines.map((l, k) => ({
              description: l.description,
              detail: l.detail,
              quantity: l.quantity,
              unitPrice: l.unitPrice,
              discountAmount: l.discountAmount,
              lineTotal: l.lineTotal,
              carried: k < c.plan.carried.length,
              check: l.check.result,
            })),
            totals: c.priced.totals,
            needsApproval: c.priced.needsApproval,
            ownerApprovalOnly: c.priced.ownerApprovalOnly,
            problems: c.priced.problems,
          }
        : null,
      changes: c.plan.changes,
      creditTotal: round2(c.sources.reduce((t, s) => t.plus(s.r.note.total), money('0'))).toFixed(
        2,
      ),
      creditUsed: c.m.creditUsed.toFixed(2),
      toPay: c.m.toPay.toFixed(2),
      back: c.m.backTotal.toFixed(2),
      financeSale: c.finance,
      ownerChoiceMatters: c.ownerChoiceMatters,
    };
  }

  async preview(invoiceId: string, input: EditOrderPreviewInput, by: AuthContext) {
    const { start, invoices } = await this.loadOrder(this.prisma, invoiceId);
    return EditOrderService.out(
      await this.compute(this.prisma, invoices, start.customerId, input, by),
    );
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
      const before = await orderChain(tx, invoiceId);
      // Lock every invoice of the order (fixed order: two PCs wait for each other).
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ANY(${before.ids}::uuid[]) ORDER BY id FOR UPDATE`;
      const { chain, invoices } = await this.loadOrder(tx, invoiceId);
      if (chain.ids.length !== before.ids.length)
        throw refuse('CHANGED', 'The order was just edited on another PC. Open Edit order again.');
      const pending = await tx.payment.count({
        where: { forInvoiceId: { in: chain.ids }, status: 'PENDING_VERIFICATION' },
      });
      if (pending)
        throw refuse(
          'PENDING_PAYMENT',
          'An e-Transfer for this order is still pending: confirm it or mark it not received first.',
        );
      const planned = await this.scheduledOf(tx, chain.ids);
      const c = await this.compute(tx, invoices, first.customerId, input, by);
      const { m, priced } = c;
      if (
        input.shown &&
        (!m.toPay.equals(input.shown.toPay) || !m.backTotal.equals(input.shown.back))
      )
        throw refuse(
          'CHANGED',
          `The order changed: to pay ${formatMoney(m.toPay)}, back ${formatMoney(m.backTotal)} now. Check it again.`,
        );
      if (c.finance && !isOwner)
        throw forbid(
          'FINANCE_NO_RETURNS',
          'Finance sale — only the Owner (PIN) can edit this order, and money back is store credit only.',
        );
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

      const edit = await tx.orderEdit.create({
        data: {
          orderInvoiceId: chain.orderInvoiceId,
          startedFromId: first.id,
          reason: input.reason,
          note: input.note,
          changes: { items: c.plan.changes, creditUsed: {} },
          createdById: by.userId,
          approvedById: approvedBy,
        },
      });

      // The order's scheduled delivery / pickup that new items join stays open even if the pieces
      // on it come off now (owner 2026-12-29: one delivery for the order, not a new one per edit).
      const newTypes = new Set(c.cart.lines.map((l) => l.fulfilment));
      const keepOpen = new Set(
        (['DELIVERY', 'PICKUP'] as const)
          .filter((t) => newTypes.has(t) && planned[t])
          .map((t) => planned[t]!.id),
      );

      // 1. A credit note per invoice pieces came off (§22 writes).
      const notes: { id: string; label: string; invoiceNumber: number; used: string }[] = [];
      const removedFromDeliveries: string[] = [];
      const deliveriesCancelled: string[] = [];
      for (const [k, s] of c.sources.entries()) {
        const sm = m.sources[k]!;
        const applied = await this.cancelPieces.applyInTx(tx, s.i, s.items, s.r, {
          reason: 'ORDER_EDITED',
          note: [input.reason, input.note].filter(Boolean).join(' — '),
          storeCreditNote: (cn) => `${cn} for invoice #${s.i.number} (order changed)`,
          historyNote: 'Order changed',
          // The part used on the new invoice goes through store credit, used at once below.
          split: { refunds: sm.refund.refunds, storeCredit: sm.refund.storeCredit.plus(sm.used) },
          approvedBy,
          by,
          orderEditId: edit.id,
          keepOpen,
        });
        removedFromDeliveries.push(...applied.removed);
        deliveriesCancelled.push(...applied.deliveriesCancelled);
        if (applied.creditNoteLabel)
          notes.push({
            id: applied.creditNoteId!,
            label: applied.creditNoteLabel,
            invoiceNumber: s.i.number,
            used: sm.used.toFixed(2),
          });
      }

      // 2. The new invoice for the new and changed items.
      let sale: { id: string; number: number } | null = null;
      let creditPaymentId: string | null = null;
      const newDeliveries: string[] = [];
      if (priced) {
        const from = notes.length
          ? notes.map((n) => `#${n.invoiceNumber}`).join(', ')
          : `#${first.number}`;
        const confirm: ConfirmInput = {
          ...c.cart,
          customerId: first.customerId,
          approvalToken: null,
          notes: `Order change for invoice ${from}`,
          invoiceNote: null,
          estimateId: null,
          paymentDueDate: null,
          delivery: null,
        };
        sale = await this.sales.createInvoice(
          tx,
          confirm,
          priced.priceKey,
          priced.needsApproval ? approvedBy : null,
          by,
          { fixed: c.fixed, checkLimits: true },
        );
        // 3. The credit pays the new invoice (store credit used at once).
        if (m.creditUsed.greaterThan(0)) {
          const p = await this.payments.takeInTx(
            tx,
            sale.id,
            {
              method: 'STORE_CREDIT',
              amount: m.creditUsed.toFixed(2),
              tendered: null,
              reference: notes
                .filter((n) => money(n.used).greaterThan(0))
                .map((n) => n.label)
                .join(', ')
                .slice(0, 60),
              pending: false,
              financeCompanyId: null,
            },
            by,
          );
          creditPaymentId = p.id;
        }
        // New items join the order's scheduled delivery / pickup (owner 2026-12-29): the same
        // DN-…, so the order keeps one delivery however many times it is edited. With none open,
        // the new invoice is scheduled as usual from its page.
        const components = await tx.invoiceLineComponent.findMany({
          where: { line: { invoiceId: sale.id } },
          include: { line: true },
        });
        for (const type of ['DELIVERY', 'PICKUP'] as const) {
          const d = planned[type];
          const items = components.filter((x) => x.line.fulfilment === type);
          if (!d || !items.length) continue;
          const joined = await this.deliveries.addItemsInTx(
            tx,
            d.id,
            items.map((x) => ({ componentId: x.id, quantity: x.quantity })),
            `Order changed: ${items.reduce((t, x) => t + x.quantity, 0)} piece(s) of invoice #${sale.number} added`,
            by,
          );
          newDeliveries.push(`${joined.label} (invoice #${sale.number} added)`);
        }
      }
      // A kept delivery that got nothing new after all is cancelled, as Cancel some pieces would.
      for (const deliveryId of keepOpen) {
        const left = await tx.deliveryItem.count({ where: { deliveryId } });
        if (left > 0) continue;
        const d = await tx.delivery.update({
          where: { id: deliveryId },
          data: { status: 'CANCELLED' },
        });
        await tx.deliveryStatusHistory.create({
          data: {
            deliveryId,
            status: 'CANCELLED',
            userId: by.userId,
            note: 'Order changed: nothing left to deliver',
          },
        });
        deliveriesCancelled.push(`DN-${d.number}`);
      }

      await tx.orderEdit.update({
        where: { id: edit.id },
        data: {
          newInvoiceId: sale?.id ?? null,
          creditPaymentId,
          changes: {
            items: c.plan.changes,
            creditUsed: Object.fromEntries(notes.map((n) => [n.label, n.used])),
          },
        },
      });

      const backText = m.sources
        .flatMap((sm) => [
          ...sm.refund.refunds.map(
            (f) =>
              `${methodLabel(f.method)} ${f.refund.toFixed(2)}${f.cashRounding.isZero() ? '' : ` (cash rounding ${f.cashRounding.toFixed(2)})`}`,
          ),
          ...(sm.refund.storeCredit.greaterThan(0)
            ? [`Store credit ${sm.refund.storeCredit.toFixed(2)}`]
            : []),
        ])
        .join(' · ');
      await this.activity.log(
        {
          action: 'ORDER_EDITED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Invoice',
          entityId: sale?.id ?? first.id,
          details: {
            order: `#${invoices[0]?.number ?? first.number}`,
            startedFrom: `#${first.number}`,
            changes: c.plan.changes,
            creditNotes: notes.map((n) => `${n.label} (invoice #${n.invoiceNumber})`),
            ...(sale ? { newInvoice: `#${sale.number}`, newTotal: priced!.totals.total } : {}),
            ...(m.creditUsed.greaterThan(0) ? { creditUsed: m.creditUsed.toFixed(2) } : {}),
            toPay: m.toPay.toFixed(2),
            ...(backText ? { back: backText } : {}),
            reason: input.reason,
            ...(input.note ? { note: input.note } : {}),
            approvedBy: approver.fullName,
            ...(c.finance ? { financeSale: 'Allowed by the Owner, store credit only' } : {}),
            ...(input.allToStoreCredit && c.ownerChoiceMatters
              ? { ownerChose: 'All to store credit' }
              : {}),
            ...(removedFromDeliveries.length ? { removedFromDeliveries } : {}),
            ...(deliveriesCancelled.length
              ? { deliveriesCancelled: deliveriesCancelled.join(', ') }
              : {}),
            ...(newDeliveries.length ? { newDeliveries: newDeliveries.join(', ') } : {}),
          },
        },
        tx,
      );
      return {
        editId: edit.id,
        newInvoice: sale ? { id: sale.id, number: sale.number } : null,
        creditNotes: notes.map((n) => ({
          id: n.id,
          label: n.label,
          invoiceNumber: n.invoiceNumber,
        })),
        creditUsed: m.creditUsed.toFixed(2),
        toPay: m.toPay.toFixed(2),
        back: m.backTotal.toFixed(2),
        newDeliveries,
      };
    });
  }
}
