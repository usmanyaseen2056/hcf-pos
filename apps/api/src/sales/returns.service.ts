/**
 * Returns and exchanges (SRS 10, calculations §7–8). Owner decisions (2026-12-02):
 *  - only delivered or picked-up pieces are returned; anything else goes through "Cancel order";
 *  - every return needs a Manager/Owner PIN (Returns permission); a Cashier may start it;
 *  - return window: BusinessSettings.returnWindowDays (14) from delivery or pickup; after it only the
 *    Owner may allow it, with a reason (logged);
 *  - refund = the piece's allocated share (§7); GST per note capped; last return takes the rest;
 *    delivery only refunded when ticked;
 *  - the credit first lowers what is still owed on the invoice; only the rest goes back to the
 *    customer — by a method used on the invoice (at most what was paid with it) or store credit;
 *    cash is rounded to 5¢;
 *  - damaged returns go to Damaged stock for the Owner's decision; free (0.00) returns get no credit
 *    note but are still recorded.
 * Issued invoices never change: everything is a credit note + return record.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  allocateProportionally,
  creditNote,
  exchangeDifference,
  indexOfLargest,
  money,
  round2,
  roundToNickel,
  sum,
} from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { PermissionsService } from '../auth/permissions.service.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { DEFAULT_TIME_ZONE, shopDate } from '../common/shop-time.js';
import { nextNumber } from '../db/document-numbers.js';
import { runInTransaction, type Tx } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StockService } from '../stock/stock.service.js';
import { customerName, invoiceOwing, methodLabel } from './customers.service.js';
import { PaymentsService } from './payments.service.js';
import { priceCart } from './pricing.js';
import { ConfirmSchema, SalesService, type ConfirmInput } from './sales.service.js';
import { invoiceServices } from './services.service.js';

export const RETURN_REASONS = ['Changed mind', 'Wrong size / color', 'Defect', 'Other'] as const;

export const ReturnSchema = z.object({
  invoiceId: z.uuid(),
  items: z
    .array(
      z.object({
        componentId: z.uuid(),
        quantity: z.number().int().min(1).max(1000),
        condition: z.enum(['SELLABLE', 'DAMAGED']).default('SELLABLE'),
        locationId: z.uuid(),
      }),
    )
    .min(1, 'Choose at least one piece')
    .max(200),
  reason: z.enum(RETURN_REASONS),
  note: z
    .string()
    .trim()
    .max(500)
    .nullish()
    .transform((v) => v || null),
  refundDelivery: z.boolean().default(false),
  /** How the money that is not used for the open balance goes back. */
  refundMethod: z.enum(['CARD', 'ETRANSFER', 'CASH', 'STORE_CREDIT']).default('STORE_CREDIT'),
  /** A Manager/Owner approval token (POST /approvals, action RETURN, details {invoice}). */
  approvalToken: z.string().max(100),
  /** After the return window: the Owner's reason (the approval must come from the Owner). */
  overrideReason: z
    .string()
    .trim()
    .max(300)
    .nullish()
    .transform((v) => v || null),
});
export type ReturnInput = z.output<typeof ReturnSchema>;

export const PreviewSchema = ReturnSchema.pick({ invoiceId: true, refundDelivery: true }).extend({
  items: z
    .array(z.object({ componentId: z.uuid(), quantity: z.number().int().min(1).max(1000) }))
    .min(1)
    .max(200),
});

export const ExchangeSchema = z.object({
  return: ReturnSchema.omit({ refundMethod: true }),
  /** The new items (a sale for the same customer). */
  sale: ConfirmSchema.omit({ customerId: true }),
  /** When the returned value is more than the new items: back by this method or store credit. */
  refundMethod: z.enum(['CARD', 'ETRANSFER', 'CASH', 'STORE_CREDIT']).default('STORE_CREDIT'),
});

const refuse = (code: string, message: string) => new AppError(code, message, HttpStatus.CONFLICT);
const OWNER_PERMISSION = 'SETTINGS_MANAGE';

@Injectable()
export class ReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly approvals: ApprovalsService,
    private readonly permissions: PermissionsService,
    private readonly stock: StockService,
    private readonly payments: PaymentsService,
    private readonly sales: SalesService,
    private readonly clock: Clock,
  ) {}

  private async loadInvoice(db: Tx | PrismaService, invoiceId: string) {
    const i = await db.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        customer: true,
        lines: {
          orderBy: { lineNo: 'asc' },
          include: {
            components: {
              include: {
                sku: { include: { variant: true } },
                creditLines: true,
                deliveryItems: { include: { delivery: true } },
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

  /** The day a piece was delivered or picked up (latest done delivery that carried it). */
  private static deliveredOn(c: {
    deliveryItems: { delivery: { status: string; doneAt: Date | null } }[];
  }) {
    const done = c.deliveryItems
      .map((d) => d.delivery)
      .filter((d) => d.status === 'DONE' && d.doneAt)
      .map((d) => d.doneAt!.getTime());
    return done.length ? new Date(Math.max(...done)) : null;
  }

  /** What can be returned from an invoice, and how money could go back. */
  async returnable(invoiceId: string) {
    const i = await this.loadInvoice(this.prisma, invoiceId);
    const settings = await this.prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
    const tz = settings.timeZone || DEFAULT_TIME_ZONE;
    const today = shopDate(this.clock.now(), tz);
    const pieces = i.lines.flatMap((l) =>
      l.components.map((c) => {
        const delivered = ReturnsService.deliveredOn(c);
        const deliveredDate = delivered ? shopDate(delivered, tz) : null;
        const lastDay = deliveredDate ? addDays(deliveredDate, settings.returnWindowDays) : null;
        return {
          componentId: c.id,
          description: l.lineType === 'SET' ? `${l.description} — ${c.pieceName}` : l.description,
          colour: c.sku.variant.name,
          code: c.sku.code,
          quantity: c.quantity,
          deliveredQty: c.deliveredQty,
          returnedQty: c.returnedQty,
          returnable: c.deliveredQty - c.returnedQty,
          notDelivered: c.quantity - c.deliveredQty,
          allocatedAmount: c.allocatedAmount.toFixed(2),
          deliveredOn: deliveredDate,
          lastReturnDay: lastDay,
          windowPassed: lastDay !== null && today > lastDay,
        };
      }),
    );
    return {
      invoiceId: i.id,
      number: i.number,
      status: i.status,
      customer: { id: i.customerId, name: customerName(i.customer), type: i.customer.type },
      total: i.total.toFixed(2),
      balance: i.status === 'CANCELLED' ? '0.00' : invoiceOwing(i).toFixed(2),
      deliveryCharge: i.deliveryCharge.toFixed(2),
      deliveryAlreadyRefunded: this.deliveryRefunded(i),
      returnWindowDays: settings.returnWindowDays,
      pieces,
      /** Service lines: shown, but they cannot be returned (client 2026-12-13). */
      services: i.lines
        .filter((l) => l.lineType === 'SERVICE')
        .map((l) => ({ description: l.description, amount: l.lineTotal.toFixed(2) })),
      refundMethods: ReturnsService.isFinanceSale(i) ? [] : this.refundableByMethod(i),
      /** Paid (partly) by Finance: no returns; only the Owner may allow one, as store credit. */
      financeSale: ReturnsService.isFinanceSale(i),
    };
  }

  /** Client 2026-12-11 (calculations §19): an invoice with any Finance payment. */
  static isFinanceSale(i: { allocations: { payment: { method: string; status: string } }[] }) {
    return i.allocations.some(
      (a) => a.payment.method === 'FINANCE' && a.payment.status === 'CONFIRMED',
    );
  }

  private deliveryRefunded(i: Awaited<ReturnType<ReturnsService['loadInvoice']>>) {
    return i.creditNotes.some((cn) =>
      cn.lines.some((l) => !l.componentId && l.description === 'Delivery charge'),
    );
  }

  /** Per method used on the invoice: paid with it − already refunded with it. */
  private refundableByMethod(i: Awaited<ReturnType<ReturnsService['loadInvoice']>>) {
    const methods = ['CARD', 'ETRANSFER', 'CASH'] as const;
    return methods
      .map((m) => {
        const paid = sum(
          i.allocations
            .filter((a) => a.payment.method === m && a.payment.status === 'CONFIRMED')
            .map((a) => a.amount.toString()),
        );
        const back = sum(
          i.creditNotes.flatMap((cn) =>
            cn.refunds
              .filter((r) => r.method === m)
              .map((r) => money(r.amount.toString()).minus(r.cashRounding.toString())),
          ),
        );
        return { method: m, label: methodLabel(m), available: round2(paid.minus(back)).toFixed(2) };
      })
      .filter((x) => money(x.available).greaterThan(0));
  }

  /** The credit note for these pieces (calculations §7), and how it would be settled. */
  private compute(
    i: Awaited<ReturnType<ReturnsService['loadInvoice']>>,
    items: { componentId: string; quantity: number }[],
    refundDelivery: boolean,
  ) {
    const components = i.lines.flatMap((l) => l.components);
    for (const it of items) {
      const c = components.find((x) => x.id === it.componentId);
      if (!c) throw refuse('BAD_ITEM', 'A piece is not on this invoice.');
      const left = c.deliveredQty - c.returnedQty;
      if (it.quantity > left) {
        if (c.quantity - c.deliveredQty > 0)
          throw refuse(
            'NOT_DELIVERED',
            `${pieceLabel(i.lines, c.id)}: only delivered or picked-up pieces can be returned (${left} can be). Pieces not delivered yet are removed with “Cancel order”.`,
          );
        throw refuse(
          'TOO_MANY',
          `${pieceLabel(i.lines, c.id)}: only ${left} can still be returned.`,
        );
      }
    }
    const deliveryAlreadyRefunded = this.deliveryRefunded(i);
    const services = invoiceServices(i);
    const note = creditNote({
      invoice: {
        taxRatePct: i.taxRatePct.toString(),
        taxTotal: i.taxTotal.toFixed(2),
        deliveryCharge: i.deliveryCharge.toFixed(2),
        // Services stay on the invoice with their GST (§20): they cannot be returned.
        ...(services ? { services } : {}),
      },
      components: components.map((c) => ({
        allocatedAmount: c.allocatedAmount.toFixed(2),
        quantity: c.quantity,
        returnedQuantity: c.returnedQty,
        refundedAmount: round2(sum(c.creditLines.map((l) => l.amount.toString()))).toFixed(2),
        returnQuantity: items
          .filter((x) => x.componentId === c.id)
          .reduce((t, x) => t + x.quantity, 0),
      })),
      taxAlreadyCredited: round2(sum(i.creditNotes.map((cn) => cn.taxTotal.toString()))).toFixed(2),
      deliveryAlreadyRefunded,
      refundDelivery: refundDelivery && !deliveryAlreadyRefunded,
    });
    // Rule 1 (owner): the credit first lowers what is still owed; the rest goes back.
    const owing = i.status === 'CANCELLED' ? round2('0') : invoiceOwing(i);
    const toBalance = note.total.lessThan(owing) ? note.total : owing;
    const back = note.total.minus(toBalance);
    return { components, note, toBalance: round2(toBalance), back: round2(back) };
  }

  async preview(input: z.output<typeof PreviewSchema>) {
    const i = await this.loadInvoice(this.prisma, input.invoiceId);
    const { note, toBalance, back, components } = this.compute(
      i,
      input.items,
      input.refundDelivery,
    );
    return {
      lines: input.items.map((it) => {
        const k = components.findIndex((c) => c.id === it.componentId);
        return { componentId: it.componentId, amount: note.componentAmounts[k]!.toFixed(2) };
      }),
      deliveryRefund: note.deliveryRefund.toFixed(2),
      subtotal: note.subtotal.toFixed(2),
      taxTotal: note.taxTotal.toFixed(2),
      total: note.total.toFixed(2),
      creditNoteNeeded: note.creditNoteNeeded,
      toBalance: toBalance.toFixed(2),
      refund: back.toFixed(2),
      cashRefund: roundToNickel(back).toFixed(2),
    };
  }

  /** The approval: a Manager/Owner PIN, and the Owner when the return window has passed. */
  private async approve(
    i: Awaited<ReturnType<ReturnsService['loadInvoice']>>,
    input: ReturnInput,
    by: AuthContext,
  ) {
    const approver = this.approvals.peek(
      input.approvalToken,
      'RETURN',
      { invoice: i.id },
      by.userId,
    );
    const settings = await this.prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
    const tz = settings.timeZone || DEFAULT_TIME_ZONE;
    const today = shopDate(this.clock.now(), tz);
    const late = i.lines
      .flatMap((l) => l.components)
      .filter((c) => input.items.some((x) => x.componentId === c.id))
      .map((c) => ReturnsService.deliveredOn(c))
      .filter((d): d is Date => !!d)
      .some((d) => today > addDays(shopDate(d, tz), settings.returnWindowDays));
    const isOwner = async () => (await this.permissions.effective(approver)).has(OWNER_PERMISSION);
    // Finance sale (client 2026-12-11): no returns. Only the Owner's PIN allows one, and the money
    // goes back only as store credit (an exchange: only to the new invoice).
    const finance = ReturnsService.isFinanceSale(i);
    if (finance) {
      if (!(await isOwner()))
        throw new AppError(
          'FINANCE_NO_RETURNS',
          'Finance sale — no returns. Only the Owner (PIN) can allow a return, as store credit only.',
          HttpStatus.FORBIDDEN,
        );
      if (input.refundMethod !== 'STORE_CREDIT')
        throw refuse(
          'FINANCE_STORE_CREDIT_ONLY',
          'Finance sale: the money can go back only as store credit (never cash, card, e-Transfer or finance).',
        );
    }
    if (late) {
      if (!(await isOwner()) || !input.overrideReason)
        throw new AppError(
          'RETURN_WINDOW_PASSED',
          `The return window (${settings.returnWindowDays} days from delivery or pickup) has passed. Only the Owner can allow it, with a reason.`,
          HttpStatus.FORBIDDEN,
        );
    }
    return { approver, late, finance };
  }

  /** Activity log: the Owner allowed a return or exchange on a Finance sale. */
  private async logFinanceAllowed(
    i: { id: string; number: number },
    approver: string,
    kind: 'RETURN' | 'EXCHANGE' | 'CANCEL',
    creditNote: string | null,
    by: AuthContext,
  ) {
    const owner = await this.prisma.user.findUnique({ where: { id: approver } });
    await this.activity.log({
      action: 'FINANCE_RETURN_ALLOWED',
      userId: by.userId,
      workstationId: by.workstationId,
      entityType: 'Invoice',
      entityId: i.id,
      details: {
        invoice: i.number,
        kind,
        approvedBy: owner?.fullName ?? approver,
        refund: 'Store credit only',
        ...(creditNote ? { creditNote } : {}),
      },
    });
  }

  async createReturn(input: ReturnInput, by: AuthContext) {
    const first = await this.loadInvoice(this.prisma, input.invoiceId);
    const { approver, late, finance } = await this.approve(first, input, by);
    const result = await runInTransaction(this.prisma, (tx) =>
      this.returnInTx(tx, input, by, approver, late, input.refundMethod),
    );
    this.approvals.forget(input.approvalToken);
    if (finance) await this.logFinanceAllowed(first, approver, 'RETURN', result.creditNote, by);
    return result;
  }

  /** The return itself, inside one transaction (also the first half of an exchange). */
  private async returnInTx(
    tx: Tx,
    input: Omit<ReturnInput, 'refundMethod'>,
    by: AuthContext,
    approver: string,
    late: boolean,
    refundMethod: ReturnInput['refundMethod'] | 'EXCHANGE',
  ) {
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${input.invoiceId}::uuid FOR UPDATE`;
    const i = await this.loadInvoice(tx, input.invoiceId);
    if (i.status === 'CANCELLED') throw refuse('INVOICE_CANCELLED', 'This invoice is cancelled.');
    const { components, note, toBalance, back } = this.compute(
      i,
      input.items,
      input.refundDelivery,
    );

    // Money back: by a method used on the invoice (at most what was paid with it), or store credit.
    let cashRounding = round2('0');
    if (back.greaterThan(0) && refundMethod !== 'STORE_CREDIT' && refundMethod !== 'EXCHANGE') {
      const avail = this.refundableByMethod(i).find((m) => m.method === refundMethod);
      if (!avail || money(avail.available).lessThan(back))
        throw refuse(
          'REFUND_METHOD',
          `At most ${avail?.available ?? '0.00'} can go back by ${methodLabel(refundMethod)}. Choose another method or store credit.`,
        );
      if (refundMethod === 'CASH') cashRounding = roundToNickel(back).minus(back);
    }

    let creditNoteId: string | null = null;
    let label: string | null = null;
    if (note.creditNoteNeeded) {
      // GST is worked out once for the note; each line shows its share (they add up exactly).
      const amounts = [
        ...input.items.map(
          (it) => note.componentAmounts[components.findIndex((c) => c.id === it.componentId)]!,
        ),
        ...(note.deliveryRefund.greaterThan(0) ? [note.deliveryRefund] : []),
      ];
      const lineTax = note.subtotal.greaterThan(0)
        ? allocateProportionally({
            total: note.taxTotal,
            weights: amounts,
            remainderIndex: indexOfLargest(amounts),
          })
        : amounts.map(() => round2('0'));
      const num = await nextNumber(tx, 'CREDIT_NOTE');
      label = num.label;
      const cn = await tx.creditNote.create({
        data: {
          number: num.number,
          invoiceId: i.id,
          reason: refundMethod === 'EXCHANGE' ? 'EXCHANGE' : 'RETURN',
          note: [
            input.reason,
            input.note,
            late ? `After the return window: ${input.overrideReason}` : null,
          ]
            .filter(Boolean)
            .join(' — '),
          subtotal: note.subtotal.toFixed(2),
          taxTotal: note.taxTotal.toFixed(2),
          total: note.total.toFixed(2),
          createdById: by.userId,
          approvedById: approver,
          lines: {
            create: [
              ...input.items.map((it, n) => {
                const k = components.findIndex((c) => c.id === it.componentId);
                const c = components[k]!;
                return {
                  componentId: c.id,
                  description: pieceLabel(i.lines, c.id),
                  quantity: it.quantity,
                  amount: note.componentAmounts[k]!.toFixed(2),
                  taxAmount: lineTax[n]!.toFixed(2),
                  returnedToStatus: it.condition,
                  returnLocationId: it.locationId,
                };
              }),
              ...(note.deliveryRefund.greaterThan(0)
                ? [
                    {
                      description: 'Delivery charge',
                      quantity: 1,
                      amount: note.deliveryRefund.toFixed(2),
                      taxAmount: lineTax[lineTax.length - 1]!.toFixed(2),
                    },
                  ]
                : []),
            ],
          },
        },
      });
      creditNoteId = cn.id;
      // The invoice: credited, and money handed back comes off "paid" (paid + credited ≤ total).
      await tx.invoice.update({
        where: { id: i.id },
        data: {
          amountCredited: { increment: note.total.toFixed(2) },
          ...(back.greaterThan(0) ? { amountPaid: { decrement: back.toFixed(2) } } : {}),
        },
      });
      if (back.greaterThan(0)) {
        if (refundMethod === 'STORE_CREDIT' || refundMethod === 'EXCHANGE') {
          await tx.storeCreditTransaction.create({
            data: {
              customerId: i.customerId,
              amount: back.toFixed(2),
              source: 'CREDIT_NOTE',
              sourceId: cn.id,
              note: `${num.label} for invoice #${i.number}`,
            },
          });
        } else {
          await tx.refund.create({
            data: {
              customerId: i.customerId,
              creditNoteId: cn.id,
              method: refundMethod,
              amount: back.plus(cashRounding).toFixed(2),
              cashRounding: cashRounding.toFixed(2),
              processedById: by.userId,
            },
          });
        }
      }
    }

    // Stock back: good → sellable at the chosen place; damaged → Damaged stock (Owner decides).
    const locations = await this.stock.locations(tx);
    for (const it of input.items)
      if (!locations.byId.has(it.locationId))
        throw refuse('BAD_LOCATION', 'Choose Showroom or Warehouse.');
    await this.stock.apply(
      tx,
      input.items.map((it) => ({
        skuId: components.find((c) => c.id === it.componentId)!.skuId,
        locationId: it.locationId,
        status: it.condition,
        qty: it.quantity,
        reason: 'RETURN' as const,
      })),
      {
        userId: by.userId,
        sourceType: 'RETURN',
        sourceId: creditNoteId ?? i.id,
        note: `Return from invoice #${i.number}`,
      },
    );
    for (const it of input.items) {
      await tx.invoiceLineComponent.update({
        where: { id: it.componentId },
        data: { returnedQty: { increment: it.quantity } },
      });
      if (it.condition === 'DAMAGED') {
        const c = components.find((x) => x.id === it.componentId)!;
        await tx.damagedItem.create({
          data: {
            skuId: c.skuId,
            locationId: it.locationId,
            quantity: it.quantity,
            source: 'Customer return',
            note: `Invoice #${i.number}: ${input.reason}${input.note ? ` — ${input.note}` : ''}`,
            createdById: by.userId,
          },
        });
      }
    }

    const record = await tx.returnRecord.create({
      data: {
        invoiceId: i.id,
        creditNoteId,
        reason: input.reason,
        note: input.note,
        windowOverrideReason: late ? input.overrideReason : null,
        refundDelivery: note.deliveryRefund.greaterThan(0),
        appliedToBalance: toBalance.toFixed(2),
        refunded: back.toFixed(2),
        refundMethod: back.greaterThan(0)
          ? refundMethod === 'EXCHANGE'
            ? 'STORE_CREDIT'
            : refundMethod
          : null,
        createdById: by.userId,
        approvedById: approver,
        lines: {
          create: input.items.map((it) => {
            const k = components.findIndex((c) => c.id === it.componentId);
            return {
              componentId: it.componentId,
              quantity: it.quantity,
              condition: it.condition,
              locationId: it.locationId,
              amount: note.componentAmounts[k]!.toFixed(2),
            };
          }),
        },
      },
    });
    await this.activity.log(
      {
        action: refundMethod === 'EXCHANGE' ? 'EXCHANGE_RETURN' : 'RETURN_RECORDED',
        userId: by.userId,
        workstationId: by.workstationId,
        entityType: 'Invoice',
        entityId: i.id,
        details: {
          invoice: i.number,
          creditNote: label,
          total: note.total.toFixed(2),
          items: input.items.map((it) => {
            const c = components.find((x) => x.id === it.componentId)!;
            return `${it.quantity} × ${pieceLabel(i.lines, c.id)} (${it.condition === 'DAMAGED' ? 'damaged' : 'good'})`;
          }),
          reason: input.reason,
          approvedBy: approver,
          ...(late ? { afterWindow: input.overrideReason } : {}),
          ...(toBalance.greaterThan(0) ? { offBalance: toBalance.toFixed(2) } : {}),
          ...(back.greaterThan(0)
            ? {
                refunded: `${back.plus(cashRounding).toFixed(2)} ${refundMethod === 'EXCHANGE' ? 'to the new invoice' : methodLabel(refundMethod)}`,
              }
            : {}),
        },
      },
      tx,
    );
    return {
      returnId: record.id,
      creditNoteId,
      creditNote: label,
      total: note.total.toFixed(2),
      toBalance: toBalance.toFixed(2),
      refunded: back.toFixed(2),
      paidOut: back.plus(cashRounding).toFixed(2),
      cashRounding: cashRounding.toFixed(2),
      customerId: i.customerId,
    };
  }

  /**
   * Exchange (calculations §8): the return and the new sale in one transaction. The returned value
   * pays the new invoice first (store credit used at once); the customer pays the rest, or the
   * extra goes back (refund method or store credit).
   */
  async exchange(input: z.output<typeof ExchangeSchema>, by: AuthContext) {
    const first = await this.loadInvoice(this.prisma, input.return.invoiceId);
    const { approver, late, finance } = await this.approve(
      first,
      // A Finance sale: any extra may only go to store credit (calculations §19).
      { ...input.return, refundMethod: input.refundMethod },
      by,
    );
    const cart: ConfirmInput = { ...input.sale, customerId: first.customerId };
    const priced = await priceCart(this.prisma, cart, by, this.clock.now());
    const saleApprover = await this.sales.approverFor(priced, input.sale.approvalToken, by);
    const result = await runInTransaction(this.prisma, async (tx) => {
      const ret = await this.returnInTx(tx, input.return, by, approver, late, 'EXCHANGE');
      const sale = await this.sales.createInvoice(tx, cart, priced.priceKey, saleApprover, by, {});
      if (!ret.creditNoteId)
        throw refuse(
          'NOTHING_RETURNED',
          'The returned pieces are worth 0.00: make a normal sale instead.',
        );
      await tx.exchange.create({ data: { creditNoteId: ret.creditNoteId, newInvoiceId: sale.id } });
      // The credit that went to store credit now pays the new invoice.
      const credit = money(ret.refunded);
      const use = credit.lessThan(sale.total) ? credit : money(sale.total);
      if (use.greaterThan(0))
        await this.payments.takeInTx(
          tx,
          sale.id,
          {
            method: 'STORE_CREDIT',
            amount: use.toFixed(2),
            tendered: null,
            reference: ret.creditNote,
            pending: false,
          },
          by,
        );
      // The returned value that is not used for a balance still owed on the old invoice.
      const diff = exchangeDifference(sale.total, ret.refunded);
      // Paid by the returned value beyond what the new items cost: back to the customer.
      const extra = credit.minus(use);
      if (extra.greaterThan(0) && input.refundMethod !== 'STORE_CREDIT') {
        const avail = this.refundableByMethod(
          await this.loadInvoice(tx, input.return.invoiceId),
        ).find((m) => m.method === input.refundMethod);
        // The store credit given above is taken back and paid out instead.
        if (!avail || money(avail.available).lessThan(extra))
          throw refuse(
            'REFUND_METHOD',
            `At most ${avail?.available ?? '0.00'} can go back by ${methodLabel(input.refundMethod)} (what was paid with it on invoice #${first.number}). Choose another method or store credit.`,
          );
        const rounding =
          input.refundMethod === 'CASH' ? roundToNickel(extra).minus(extra) : round2('0');
        await tx.storeCreditTransaction.create({
          data: {
            customerId: first.customerId,
            amount: extra.negated().toFixed(2),
            source: 'ADJUSTMENT',
            sourceId: ret.creditNoteId,
            note: `Paid out (${methodLabel(input.refundMethod)})`,
          },
        });
        await tx.refund.create({
          data: {
            customerId: first.customerId,
            creditNoteId: ret.creditNoteId,
            method: input.refundMethod,
            amount: extra.plus(rounding).toFixed(2),
            cashRounding: rounding.toFixed(2),
            processedById: by.userId,
          },
        });
      }
      await this.activity.log(
        {
          action: 'EXCHANGE',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Invoice',
          entityId: sale.id,
          details: {
            from: first.number,
            to: sale.number,
            creditNote: ret.creditNote,
            customerPays: diff.customerPays.toFixed(2),
            refundDue: diff.refundDue.toFixed(2),
          },
        },
        tx,
      );
      return {
        creditNote: ret.creditNote,
        creditNoteId: ret.creditNoteId,
        credit: ret.total,
        creditAvailable: ret.refunded,
        newInvoiceId: sale.id,
        newInvoiceNumber: sale.number,
        newTotal: sale.total,
        customerPays: diff.customerPays.toFixed(2),
        refundDue: diff.refundDue.toFixed(2),
      };
    });
    this.approvals.forget(input.return.approvalToken);
    if (input.sale.approvalToken && saleApprover) this.approvals.forget(input.sale.approvalToken);
    if (finance) await this.logFinanceAllowed(first, approver, 'EXCHANGE', null, by);
    return result;
  }

  /** A customer's store credit, transaction by transaction (newest first). */
  async storeCreditLedger(customerId: string) {
    const rows = await this.prisma.storeCreditTransaction.findMany({
      where: { customerId },
      orderBy: { at: 'desc' },
      take: 200,
    });
    return rows.map((r) => ({
      id: r.id,
      at: r.at.toISOString(),
      amount: r.amount.toFixed(2),
      source: r.source,
      note: r.note,
    }));
  }
}

/** "Modern Sofa Set — Chair" for a set piece, the product line's name otherwise. */
function pieceLabel(
  lines: {
    lineType: string;
    description: string;
    components: { id: string; pieceName: string }[];
  }[],
  componentId: string,
): string {
  const l = lines.find((x) => x.components.some((c) => c.id === componentId))!;
  const c = l.components.find((x) => x.id === componentId)!;
  return l.lineType === 'SET' ? `${l.description} — ${c.pieceName}` : l.description;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
