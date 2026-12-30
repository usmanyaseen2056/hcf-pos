/**
 * "Cancel some pieces" (client 2026-12-28, calculations §22): pieces of an invoice that are not
 * delivered or picked up yet are cancelled on a credit note; the rest of the order stays as it is,
 * with the same invoice number. The issued invoice never changes.
 *
 *  - only units not delivered, not cancelled and not on an open delivery can be cancelled;
 *    every unit of an order with nothing delivered and no credit note yet → "Cancel order" instead;
 *  - credit = the pieces' allocated share + GST once per note (§7, same rules as returns);
 *  - the delivery charge stays; only when no undelivered piece is left may the Owner credit it;
 *    services always stay (§20);
 *  - the credit first lowers the balance still owed; what is left goes back the way it was paid:
 *    store credit → store credit, then e-Transfer, card, cash last (5¢); the Owner (PIN) may put all
 *    of it on store credit; a Finance sale needs the Owner and goes to store credit only (§19, §21);
 *  - Manager/Owner PIN and a reason; the reservations of those units are released (no stock
 *    movement: the stock never left); everything in one transaction, with an Activity log row.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  creditNote,
  creditNoteRowTax,
  formatMoney,
  money,
  partialCancelRefund,
  round2,
  sum,
  type PaymentMethod,
} from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { nextNumber } from '../db/document-numbers.js';
import { runInTransaction, type Tx } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { customerName, invoiceOwing, methodLabel } from './customers.service.js';
import { longDate } from './documents/documents.service.js';
import { isFinanceLocked } from './finance-lock.js';
import { invoiceServices } from './services.service.js';
import { LIVE } from './invoice-version.js';

export const CANCEL_PIECES_REASONS = [
  'Customer changed mind',
  'Item not available',
  'Price disagreement',
  'Other',
] as const;

const Items = z
  .array(z.object({ componentId: z.uuid(), quantity: z.number().int().min(1).max(1000) }))
  .min(1, 'Choose at least one piece')
  .max(200);

export const CancelPiecesPreviewSchema = z.object({
  items: Items,
  /** Owner only, and only when no undelivered piece is left after this. */
  refundDelivery: z.boolean().default(false),
  /** The Owner's choice: all the money back as store credit. */
  allToStoreCredit: z.boolean().default(false),
});

export const CancelPiecesSchema = CancelPiecesPreviewSchema.extend({
  reason: z.enum(CANCEL_PIECES_REASONS),
  note: z
    .string()
    .trim()
    .max(300)
    .nullish()
    .transform((v) => v || null),
  /** The credit note total the screen showed: refused when something changed since. */
  totalShown: z
    .string()
    .regex(/^\d{1,10}\.\d{2}$/)
    .nullish(),
  approverId: z.uuid().nullish(),
  pin: z.string().max(10).nullish(),
});
export type CancelPiecesInput = z.output<typeof CancelPiecesSchema>;

const refuse = (code: string, message: string) => new AppError(code, message, HttpStatus.CONFLICT);
const OPEN_PO = ['DRAFT', 'SENT', 'PARTIALLY_RECEIVED'];

export type Loaded = Awaited<ReturnType<CancelPiecesService['load']>>;
type Component = Loaded['lines'][number]['components'][number];

/**
 * Units of a piece that can still be cancelled (owner 2026-12-28): not delivered, not cancelled and
 * not out for delivery. Units on a delivery that is only SCHEDULED can be cancelled: they come off
 * that delivery in the same transaction.
 */
export function cancellable(c: Component) {
  const on = (status: string) =>
    c.deliveryItems.filter((d) => d.delivery.status === status && d.quantity > 0);
  const outForDelivery = on('OUT_FOR_DELIVERY').reduce((t, d) => t + d.quantity, 0);
  const scheduled = on('SCHEDULED');
  const onScheduled = scheduled.reduce((t, d) => t + d.quantity, 0);
  const open = Math.max(0, c.quantity - c.deliveredQty - c.cancelledQty - outForDelivery);
  return {
    open,
    outForDelivery,
    /** Units not on any open delivery: cancelled first. */
    free: Math.max(0, open - onScheduled),
    scheduled,
  };
}

export const deliveryName = (d: { number: number; type: string; scheduledDate: Date | null }) =>
  `${d.type === 'PICKUP' ? 'pickup' : 'delivery'} DN-${d.number}${
    d.scheduledDate ? ` (${longDate(d.scheduledDate, 'UTC')})` : ''
  }`;

export function label(i: Loaded, componentId: string) {
  const l = i.lines.find((x) => x.components.some((c) => c.id === componentId))!;
  const c = l.components.find((x) => x.id === componentId)!;
  return l.lineType === 'SET' ? `${l.description} — ${c.pieceName}` : l.description;
}

@Injectable()
export class CancelPiecesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly approvals: ApprovalsService,
    private readonly clock: Clock,
  ) {}

  async load(db: Tx | PrismaService, invoiceId: string) {
    const i = await db.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        customer: true,
        lines: {
          where: LIVE,
          orderBy: { lineNo: 'asc' },
          include: {
            components: {
              where: LIVE,
              include: {
                sku: { include: { variant: true } },
                creditLines: true,
                deliveryItems: { include: { delivery: true } },
                specialOrderLines: { include: { po: true } },
              },
            },
          },
        },
        creditNotes: { include: { lines: true, refunds: true } },
        allocations: { include: { payment: true } },
      },
    });
    if (!i) throw new AppError('NOT_FOUND', 'Invoice not found.', HttpStatus.NOT_FOUND);
    return i;
  }

  private static deliveryRefunded(i: Loaded) {
    return i.creditNotes.some((cn) =>
      cn.lines.some((l) => !l.componentId && l.description === 'Delivery charge'),
    );
  }

  /** Per method used on the invoice: what can still go back by it (paid − already given back). */
  async available(db: Tx | PrismaService, i: Loaded) {
    const paid = (m: PaymentMethod) =>
      sum(
        i.allocations
          .filter((a) => a.payment.method === m && a.payment.status === 'CONFIRMED')
          .map((a) => a.amount.toString()),
      );
    const refunded = (m: PaymentMethod) =>
      sum(
        i.creditNotes.flatMap((cn) =>
          cn.refunds
            .filter((r) => r.method === m)
            .map((r) => money(r.amount.toString()).minus(r.cashRounding.toString())),
        ),
      );
    // Store credit already given back on this invoice's credit notes comes off the store credit paid.
    const credited = await db.storeCreditTransaction.findMany({
      where: { source: 'CREDIT_NOTE', sourceId: { in: i.creditNotes.map((cn) => cn.id) } },
    });
    const creditBack = sum(credited.map((t) => t.amount.toString()));
    const rows: { method: PaymentMethod; amount: string }[] = [
      { method: 'STORE_CREDIT', amount: paid('STORE_CREDIT').minus(creditBack).toString() },
      ...(['ETRANSFER', 'CARD', 'CASH'] as const).map((m) => ({
        method: m,
        amount: paid(m).minus(refunded(m)).toString(),
      })),
      { method: 'FINANCE', amount: paid('FINANCE').toString() },
    ];
    return rows.map((r) => ({
      method: r.method,
      amount: (money(r.amount).isNegative() ? round2('0') : round2(r.amount)).toFixed(2),
    }));
  }

  /** The Cancel some pieces screen: the pieces that can be cancelled, and what applies. */
  async options(invoiceId: string) {
    const i = await this.load(this.prisma, invoiceId);
    const pieces = i.lines.flatMap((l) =>
      l.components.map((c) => {
        const { open, outForDelivery, scheduled } = cancellable(c);
        const po = c.specialOrderLines.find((s) => OPEN_PO.includes(s.po.status));
        return {
          componentId: c.id,
          description: label(i, c.id),
          colour: c.sku.variant.name,
          code: c.sku.code,
          quantity: c.quantity,
          deliveredQty: c.deliveredQty,
          cancelledQty: c.cancelledQty,
          cancellable: open,
          /** Scheduled deliveries carrying it: a cancelled unit comes off them. */
          onDelivery: scheduled.map(
            (d) => `On ${deliveryName(d.delivery)} — it will be removed from that delivery`,
          ),
          /** Units on the truck now: they cannot be cancelled. */
          outForDelivery,
          allocatedAmount: c.allocatedAmount.toFixed(2),
          /** Special order still with the supplier (owner 2026-12-28: warn, the PO stays). */
          purchaseOrder: po ? `PO-${po.po.number}` : null,
        };
      }),
    );
    return {
      invoiceId: i.id,
      number: i.number,
      status: i.status,
      customer: { id: i.customerId, name: customerName(i.customer) },
      total: i.total.toFixed(2),
      balance: i.status === 'CANCELLED' ? '0.00' : invoiceOwing(i).toFixed(2),
      deliveryCharge: i.deliveryCharge.toFixed(2),
      deliveryAlreadyRefunded: CancelPiecesService.deliveryRefunded(i),
      financeSale: await isFinanceLocked(this.prisma, i.id),
      pieces,
      canCancelPieces: i.status !== 'CANCELLED' && pieces.some((p) => p.cancellable > 0),
    };
  }

  /** The credit note for these pieces (§7) and where the money goes (§22). */
  async compute(
    db: Tx | PrismaService,
    i: Loaded,
    input: z.output<typeof CancelPiecesPreviewSchema>,
    /** "Edit order": every piece may go (they come back on the new invoice). */
    options: { orderEdit?: boolean } = {},
  ) {
    if (i.status === 'CANCELLED') throw refuse('INVOICE_CANCELLED', 'This invoice is cancelled.');
    const components = i.lines.flatMap((l) => l.components);
    if (new Set(input.items.map((x) => x.componentId)).size !== input.items.length)
      throw refuse('DUPLICATE_LINE', 'Each piece once, please.');
    for (const it of input.items) {
      const c = components.find((x) => x.id === it.componentId);
      if (!c) throw refuse('BAD_ITEM', 'A piece is not on this invoice.');
      const { open, outForDelivery } = cancellable(c);
      if (it.quantity > open)
        throw refuse(
          'NOT_CANCELLABLE',
          `${label(i, c.id)}: only ${open} can be cancelled${
            c.deliveredQty ? ` (${c.deliveredQty} already delivered or picked up: use Return)` : ''
          }${outForDelivery ? ` (${outForDelivery} out for delivery: finish or fail the delivery first)` : ''}.`,
        );
    }
    const qtyOf = (id: string) => input.items.find((x) => x.componentId === id)?.quantity ?? 0;
    // Owner rule D: the whole order, nothing delivered and no credit note yet → Cancel order.
    const everything = components.every(
      (c) => c.deliveredQty === 0 && c.cancelledQty === 0 && qtyOf(c.id) === c.quantity,
    );
    if (everything && i.creditNotes.length === 0 && !options.orderEdit)
      throw refuse(
        'USE_CANCEL_ORDER',
        'Every piece is chosen: use “Cancel order” to cancel the whole order (it also credits the delivery).',
      );
    // Delivery: only when no undelivered piece is left after this note (and the Owner allows it).
    const noneLeft = components.every(
      (c) => c.deliveredQty + c.cancelledQty + qtyOf(c.id) >= c.quantity,
    );
    const deliveryAlreadyRefunded = CancelPiecesService.deliveryRefunded(i);
    const deliveryOffered =
      noneLeft && !deliveryAlreadyRefunded && money(i.deliveryCharge.toString()).greaterThan(0);
    if (input.refundDelivery && !deliveryOffered)
      throw refuse(
        'DELIVERY_STAYS',
        'The delivery charge stays while pieces are still to be delivered.',
      );
    const services = invoiceServices(i);
    const note = creditNote({
      invoice: {
        taxRatePct: i.taxRatePct.toString(),
        taxTotal: i.taxTotal.toFixed(2),
        deliveryCharge: i.deliveryCharge.toFixed(2),
        ...(services ? { services } : {}),
      },
      components: components.map((c) => ({
        allocatedAmount: c.allocatedAmount.toFixed(2),
        quantity: c.quantity,
        // Cancelled units are as good as returned: they never come back again.
        returnedQuantity: c.returnedQty + c.cancelledQty,
        refundedAmount: round2(sum(c.creditLines.map((l) => l.amount.toString()))).toFixed(2),
        returnQuantity: qtyOf(c.id),
      })),
      taxAlreadyCredited: round2(sum(i.creditNotes.map((cn) => cn.taxTotal.toString()))).toFixed(2),
      deliveryAlreadyRefunded,
      refundDelivery: input.refundDelivery,
    });
    const owing = invoiceOwing(i);
    const toBalance = round2(note.total.lessThan(owing) ? note.total : owing);
    const back = round2(note.total.minus(toBalance));
    const available = await this.available(db, i);
    // Also an invoice paid with a Finance sale's value (owner 2026-12-29, Q5).
    const finance = await isFinanceLocked(db, i.id);
    const normal = partialCancelRefund({ amount: back, available });
    const split = input.allToStoreCredit
      ? partialCancelRefund({ amount: back, available, allToStoreCredit: true })
      : normal;
    return { components, note, toBalance, back, split, normal, finance, deliveryOffered, qtyOf };
  }

  static splitOut(split: ReturnType<typeof partialCancelRefund>) {
    return {
      refunds: split.refunds.map((r) => ({
        method: r.method,
        label: methodLabel(r.method),
        amount: r.paid.toFixed(2),
        cashRounding: r.cashRounding.toFixed(2),
        refund: r.refund.toFixed(2),
      })),
      storeCredit: split.storeCredit.toFixed(2),
    };
  }

  async preview(invoiceId: string, input: z.output<typeof CancelPiecesPreviewSchema>) {
    const i = await this.load(this.prisma, invoiceId);
    const r = await this.compute(this.prisma, i, input);
    const owing = invoiceOwing(i);
    return {
      lines: input.items.map((it) => ({
        componentId: it.componentId,
        description: label(i, it.componentId),
        quantity: it.quantity,
        amount:
          r.note.componentAmounts[r.components.findIndex((c) => c.id === it.componentId)]!.toFixed(
            2,
          ),
      })),
      deliveryOffered: r.deliveryOffered,
      deliveryRefund: r.note.deliveryRefund.toFixed(2),
      subtotal: r.note.subtotal.toFixed(2),
      taxTotal: r.note.taxTotal.toFixed(2),
      total: r.note.total.toFixed(2),
      toBalance: r.toBalance.toFixed(2),
      back: r.back.toFixed(2),
      newBalance: round2(owing.minus(r.toBalance)).toFixed(2),
      financeSale: r.finance,
      ...CancelPiecesService.splitOut(r.split),
    };
  }

  async cancel(invoiceId: string, input: CancelPiecesInput, by: AuthContext) {
    const first = await this.prisma.invoice.findUnique({ where: { id: invoiceId } });
    if (!first) throw new AppError('NOT_FOUND', 'Invoice not found.', HttpStatus.NOT_FOUND);
    const approvedBy = await this.approvals.verifyPin(
      input,
      'APPROVE_DISCOUNT',
      'CANCEL_PIECES',
      { invoice: first.number },
      by,
    );
    const isOwner = await this.approvals.isOwner(approvedBy);
    return runInTransaction(this.prisma, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${invoiceId}::uuid FOR UPDATE`;
      const i = await this.load(tx, invoiceId);
      const pending = await tx.payment.count({
        where: { forInvoiceId: invoiceId, status: 'PENDING_VERIFICATION' },
      });
      if (pending)
        throw refuse(
          'PENDING_PAYMENT',
          'An e-Transfer for this invoice is still pending: confirm it or mark it not received first.',
        );
      const r = await this.compute(tx, i, input);
      const { note, split, back, toBalance } = r;
      if (input.totalShown && !money(input.totalShown).equals(note.total))
        throw refuse(
          'CHANGED',
          `The invoice changed: the credit is ${formatMoney(note.total)} now. Check it again.`,
        );
      const ownerOnly = (code: string, message: string) => {
        if (!isOwner) throw new AppError(code, message, HttpStatus.FORBIDDEN);
      };
      if (r.finance)
        ownerOnly(
          'FINANCE_NO_RETURNS',
          'Finance sale — only the Owner (PIN) can cancel pieces, and the money goes to store credit only.',
        );
      if (input.allToStoreCredit && r.normal.refunds.length)
        ownerOnly(
          'OWNER_ONLY_STORE_CREDIT',
          'Only the Owner (PIN) may keep the money as store credit. Otherwise it goes back the way it was paid.',
        );
      if (input.refundDelivery)
        ownerOnly('OWNER_ONLY_DELIVERY', 'Only the Owner (PIN) may credit the delivery charge.');

      const applied = await this.applyInTx(tx, i, input.items, r, {
        reason: 'PIECES_CANCELLED',
        note: [input.reason, input.note].filter(Boolean).join(' — '),
        storeCreditNote: (cn) => `${cn} for invoice #${i.number} (pieces cancelled)`,
        historyNote: 'Pieces cancelled',
        split,
        approvedBy,
        by,
      });
      const { creditNoteId, creditNoteLabel, removed, deliveriesCancelled } = applied;

      const approver = await tx.user.findUnique({ where: { id: approvedBy } });
      await this.activity.log(
        {
          action: 'PIECES_CANCELLED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Invoice',
          entityId: i.id,
          details: {
            invoice: i.number,
            creditNote: creditNoteLabel,
            items: input.items.map((it) => `${it.quantity} × ${label(i, it.componentId)}`),
            total: note.total.toFixed(2),
            reason: input.reason,
            ...(input.note ? { note: input.note } : {}),
            approvedBy: approver?.fullName ?? approvedBy,
            ...(toBalance.greaterThan(0) ? { offBalance: toBalance.toFixed(2) } : {}),
            ...(back.greaterThan(0)
              ? {
                  back: [
                    ...split.refunds.map(
                      (f) =>
                        `${methodLabel(f.method)} ${f.refund.toFixed(2)}${f.cashRounding.isZero() ? '' : ` (cash rounding ${f.cashRounding.toFixed(2)})`}`,
                    ),
                    ...(split.storeCredit.greaterThan(0)
                      ? [`Store credit ${split.storeCredit.toFixed(2)}`]
                      : []),
                  ].join(' · '),
                }
              : {}),
            ...(input.allToStoreCredit && r.normal.refunds.length
              ? { ownerChose: 'All to store credit' }
              : {}),
            ...(note.deliveryRefund.greaterThan(0) ? { deliveryCredited: 'Yes (Owner)' } : {}),
            ...(r.finance ? { financeSale: 'Allowed by the Owner, store credit only' } : {}),
            ...(removed.length ? { removedFromDeliveries: removed } : {}),
            ...(deliveriesCancelled.length
              ? { deliveriesCancelled: deliveriesCancelled.join(', ') }
              : {}),
          },
        },
        tx,
      );
      return {
        creditNoteId,
        creditNote: creditNoteLabel,
        total: note.total.toFixed(2),
        toBalance: toBalance.toFixed(2),
        ...CancelPiecesService.splitOut(split),
      };
    });
  }

  /**
   * The writes of a cancellation, inside the caller's transaction (also used by "Edit order"):
   * the credit note, the money back (`split`), the units off scheduled deliveries, cancelledQty, the
   * reservations released, and "completed" when nothing is left to deliver.
   */
  async applyInTx(
    tx: Tx,
    i: Loaded,
    items: readonly { componentId: string; quantity: number }[],
    r: Awaited<ReturnType<CancelPiecesService['compute']>>,
    o: {
      reason: 'PIECES_CANCELLED' | 'ORDER_EDITED';
      note: string;
      storeCreditNote: (creditNote: string) => string;
      historyNote: string;
      split: Pick<ReturnType<typeof partialCancelRefund>, 'refunds' | 'storeCredit'>;
      approvedBy: string;
      by: AuthContext;
      orderEditId?: string;
      /** Deliveries not to cancel when left empty: an edit's new items join them (owner 2026-12-29). */
      keepOpen?: ReadonlySet<string>;
    },
  ) {
    const { note, back, components } = r;
    let creditNoteLabel: string | null = null;
    let creditNoteId: string | null = null;
    if (note.creditNoteNeeded) {
      const rows = [
        ...items.map((it) => {
          const k = components.findIndex((c) => c.id === it.componentId);
          return {
            componentId: it.componentId,
            description: label(i, it.componentId),
            quantity: it.quantity,
            amount: note.componentAmounts[k]!.toFixed(2),
            taxable: true,
          };
        }),
        ...(note.deliveryRefund.greaterThan(0)
          ? [
              {
                description: 'Delivery charge',
                quantity: 1,
                amount: note.deliveryRefund.toFixed(2),
                taxable: true,
              },
            ]
          : []),
      ];
      const rowTax = creditNoteRowTax(rows, note.taxTotal);
      const num = await nextNumber(tx, 'CREDIT_NOTE');
      creditNoteLabel = num.label;
      const cn = await tx.creditNote.create({
        data: {
          number: num.number,
          invoiceId: i.id,
          reason: o.reason,
          note: o.note,
          orderEditId: o.orderEditId ?? null,
          subtotal: note.subtotal.toFixed(2),
          taxTotal: note.taxTotal.toFixed(2),
          total: note.total.toFixed(2),
          createdById: o.by.userId,
          approvedById: o.approvedBy,
          lines: {
            create: rows.map(({ taxable: _, ...row }, n) => ({
              ...row,
              taxAmount: rowTax[n]!.toFixed(2),
            })),
          },
        },
      });
      creditNoteId = cn.id;
      await tx.invoice.update({
        where: { id: i.id },
        data: {
          amountCredited: { increment: note.total.toFixed(2) },
          ...(back.greaterThan(0) ? { amountPaid: { decrement: back.toFixed(2) } } : {}),
        },
      });
      for (const f of o.split.refunds)
        await tx.refund.create({
          data: {
            customerId: i.customerId,
            creditNoteId: cn.id,
            method: f.method,
            amount: f.refund.toFixed(2),
            cashRounding: f.cashRounding.toFixed(2),
            processedById: o.by.userId,
          },
        });
      if (o.split.storeCredit.greaterThan(0))
        await tx.storeCreditTransaction.create({
          data: {
            customerId: i.customerId,
            amount: o.split.storeCredit.toFixed(2),
            source: 'CREDIT_NOTE',
            sourceId: cn.id,
            note: o.storeCreditNote(num.label),
          },
        });
    }

    const { removed, deliveriesCancelled } = await this.takeOffDeliveriesInTx(tx, i, items, {
      note: `${o.historyNote}${creditNoteLabel ? ` (${creditNoteLabel})` : ''}`,
      by: o.by,
      keepOpen: o.keepOpen,
    });

    // The cancelled units: counted on the sold piece, and no longer reserved (oldest first).
    for (const it of items) {
      await tx.invoiceLineComponent.update({
        where: { id: it.componentId },
        data: { cancelledQty: { increment: it.quantity } },
      });
      await this.releaseInTx(tx, it.componentId, it.quantity);
    }
    // Nothing left to deliver and something was delivered: the order is complete.
    const after = components.map((c) => ({
      c,
      left: c.quantity - c.deliveredQty - c.cancelledQty - r.qtyOf(c.id),
    }));
    if (after.every((x) => x.left <= 0) && components.some((c) => c.deliveredQty > 0))
      await tx.invoice.update({ where: { id: i.id }, data: { status: 'COMPLETED' } });

    return { creditNoteId, creditNoteLabel, removed, deliveriesCancelled };
  }

  /**
   * Owner 2026-12-28: units on a delivery that is only scheduled come off it (units not on any
   * delivery first); a delivery left with nothing on it is cancelled — unless kept open for new
   * items. Also used by an invoice revision (§25).
   */
  async takeOffDeliveriesInTx(
    tx: Tx,
    i: Loaded,
    items: readonly { componentId: string; quantity: number }[],
    o: { note: string; by: AuthContext; keepOpen?: ReadonlySet<string> | undefined },
  ) {
    const components = i.lines.flatMap((l) => l.components);
    const removed: string[] = [];
    const touched = new Map<string, { number: number; type: string; scheduledDate: Date | null }>();
    for (const it of items) {
      const c = components.find((x) => x.id === it.componentId)!;
      const { free, scheduled } = cancellable(c);
      let take = Math.max(0, it.quantity - free);
      const latestFirst = [...scheduled].sort(
        (a, b) =>
          (b.delivery.scheduledDate?.getTime() ?? Infinity) -
          (a.delivery.scheduledDate?.getTime() ?? Infinity),
      );
      for (const d of latestFirst) {
        if (take === 0) break;
        const n = Math.min(take, d.quantity);
        take -= n;
        const key = { deliveryId: d.deliveryId, componentId: c.id };
        if (n === d.quantity)
          await tx.deliveryItem.delete({ where: { deliveryId_componentId: key } });
        else
          await tx.deliveryItem.update({
            where: { deliveryId_componentId: key },
            data: { quantity: d.quantity - n },
          });
        touched.set(d.deliveryId, d.delivery);
        removed.push(`${n} × ${label(i, c.id)} off ${deliveryName(d.delivery)}`);
      }
    }
    const deliveriesCancelled: string[] = [];
    for (const [deliveryId, d] of touched) {
      const left = await tx.deliveryItem.count({ where: { deliveryId } });
      const note = o.note;
      if (left === 0 && o.keepOpen?.has(deliveryId)) {
        await tx.deliveryStatusHistory.create({
          data: {
            deliveryId,
            status: 'SCHEDULED',
            userId: o.by.userId,
            note: `${note}: removed from it`,
          },
        });
        continue;
      }
      if (left === 0) {
        await tx.delivery.update({ where: { id: deliveryId }, data: { status: 'CANCELLED' } });
        deliveriesCancelled.push(`DN-${d.number}`);
      }
      await tx.deliveryStatusHistory.create({
        data: {
          deliveryId,
          status: left === 0 ? 'CANCELLED' : 'SCHEDULED',
          userId: o.by.userId,
          note: left === 0 ? `${note}: nothing left to deliver` : `${note}: removed from it`,
        },
      });
    }
    return { removed, deliveriesCancelled };
  }

  /** `quantity` units of a sold piece no longer reserved (oldest reservation first). */
  async releaseInTx(tx: Tx, componentId: string, quantity: number) {
    let left = quantity;
    const active = await tx.stockReservation.findMany({
      where: { componentId, status: 'ACTIVE' },
      orderBy: { createdAt: 'asc' },
    });
    for (const res of active) {
      if (left === 0) break;
      if (res.quantity <= left) {
        await tx.stockReservation.update({
          where: { id: res.id },
          data: { status: 'RELEASED', closedAt: this.clock.now() },
        });
        left -= res.quantity;
      } else {
        await tx.stockReservation.update({
          where: { id: res.id },
          data: { quantity: res.quantity - left },
        });
        await tx.stockReservation.create({
          data: {
            componentId: res.componentId,
            skuId: res.skuId,
            quantity: left,
            status: 'RELEASED',
            closedAt: this.clock.now(),
          },
        });
        left = 0;
      }
    }
  }
}
