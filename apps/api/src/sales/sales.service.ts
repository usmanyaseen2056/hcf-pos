/**
 * Confirming a sale, and saving estimates and quotations (SRS 5).
 *
 * Confirm sale = ONE transaction: invoice number from the counter (row lock), snapshot of prices,
 * tax, unit costs and set allocations, stock reservations (refused if not enough is available),
 * activity log and an outbox event. If anything fails, nothing is kept and no number is used.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { lineAmounts, money, phoneDigits, round2, sum } from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { Prisma } from '../generated/prisma/client.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { DEFAULT_TIME_ZONE, shopDate } from '../common/shop-time.js';
import { nextNumber } from '../db/document-numbers.js';
import { runInTransaction, type Tx } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadInventory } from '../inventory/stock-view.js';
import { customerName } from './customers.service.js';
import { quoteLabel, quoteName } from './doc-labels.js';
import { DeliveriesService, ScheduleSchema } from './deliveries.service.js';
import {
  CartSchema,
  priceCart,
  type Cart,
  type FixedPrice,
  type PricedCart,
  type SetSnapshotItem,
} from './pricing.js';

const note = z
  .string()
  .trim()
  .max(1000)
  .nullish()
  .transform((v) => v || null);

export const ConfirmSchema = CartSchema.extend({
  customerId: z.uuid({ message: 'Choose the customer' }),
  approvalToken: z.string().max(100).nullish(),
  notes: note,
  estimateId: z.uuid().nullish(),
  /** "Payment Due" printed on the invoice; default invoice date + Settings days (client 2026-12-12). */
  paymentDueDate: z.iso.date().nullish(),
  /** Optional: schedule the delivery of the "delivery" lines right away. */
  delivery: ScheduleSchema.omit({ items: true, type: true }).nullish(),
});
export type ConfirmInput = z.output<typeof ConfirmSchema>;

export const QuotationSchema = CartSchema.extend({
  customerId: z.uuid({ message: 'Choose the customer' }),
  approvalToken: z.string().max(100).nullish(),
  validUntil: z.iso.date().nullish(),
  estimateId: z.uuid().nullish(),
});

/** An estimate's price is guaranteed for 30 days unless changed (client 2026-12-11). */
export const QUOTE_VALID_DAYS = 30;

export const APPROVAL_ACTION = 'SALE_PRICE';

const refuse = (code: string, message: string) => new AppError(code, message, HttpStatus.CONFLICT);

/**
 * Client 2026-12-11: every sale and estimate has a customer with a name and a phone number (no
 * walk-ins). Old walk-in records are kept, hidden, and cannot be chosen for a new sale.
 */
export async function requireSaleCustomer(db: Pick<Tx, 'customer'>, customerId: string | null) {
  const customer = customerId ? await db.customer.findUnique({ where: { id: customerId } }) : null;
  if (!customer?.isActive || customer.mergedIntoId)
    throw refuse('NO_CUSTOMER', 'Choose the customer first (name and phone number).');
  if (customer.type === 'WALK_IN')
    throw refuse(
      'NO_CUSTOMER',
      'Walk-in customers are no longer used: choose or add the customer (name and phone number).',
    );
  if (phoneDigits(customer.phone ?? '').length < 7)
    throw refuse(
      'CUSTOMER_NEEDS_PHONE',
      `Add a phone number to ${customerName(customer)} first (Customers → Edit).`,
    );
  return customer;
}

@Injectable()
export class SalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly approvals: ApprovalsService,
    private readonly deliveries: DeliveriesService,
    private readonly clock: Clock,
  ) {}

  /** The live price for the sale screen. Unit costs only for SEE_COST_PROFIT. */
  async price(cart: Cart, by: AuthContext): Promise<PricedCart> {
    const priced = await priceCart(this.prisma, cart, by, this.clock.now());
    if (by.permissions.has('SEE_COST_PROFIT')) return priced;
    return {
      ...priced,
      lines: priced.lines.map((l) => ({
        ...l,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        components: l.components.map(({ unitCost, ...c }) => c),
      })),
    };
  }

  /** Check the PIN approval (if one is needed) BEFORE the transaction: a token works once. */
  /** Also used by an exchange. */
  async approverFor(priced: PricedCart, token: string | null | undefined, by: AuthContext) {
    if (priced.problems.length) throw refuse('CANNOT_SELL', priced.problems.join(' '));
    if (!priced.needsApproval) return null;
    if (!token)
      throw new AppError(
        'APPROVAL_NEEDED',
        'A Manager or Owner PIN is needed for this price or discount.',
        HttpStatus.FORBIDDEN,
      );
    // Checked now, used up only once the sale is saved (a stock problem does not waste the PIN).
    const approver = this.approvals.peek(
      token,
      APPROVAL_ACTION,
      { cart: priced.priceKey },
      by.userId,
    );
    if (priced.ownerApprovalOnly && !(await this.approvals.isOwner(approver)))
      throw new AppError(
        'OWNER_APPROVAL_NEEDED',
        'Only the Owner can approve a price below the minimum profit (Settings → Discounts & profit).',
        HttpStatus.FORBIDDEN,
      );
    return approver;
  }

  async confirm(input: ConfirmInput, by: AuthContext) {
    await requireSaleCustomer(this.prisma, input.customerId);
    const first = await priceCart(this.prisma, input, by, this.clock.now());
    const approvedBy = await this.approverFor(first, input.approvalToken, by);
    const result = await runInTransaction(this.prisma, (tx) =>
      this.createInvoice(tx, input, first.priceKey, approvedBy, by, {}),
    );
    if (approvedBy && input.approvalToken) this.approvals.forget(input.approvalToken);
    return result;
  }

  /** The whole invoice, inside one transaction. */
  /** Also used by an exchange (the new sale inside the return's transaction). */
  async createInvoice(
    tx: Tx,
    input: ConfirmInput,
    priceKey: string,
    approvedBy: string | null,
    by: AuthContext,
    from: {
      quotationId?: string;
      fixed?: FixedPrice[];
      billDiscountAmount?: string;
    },
  ) {
    const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
    if (!customer?.isActive) throw refuse('NO_CUSTOMER', 'Choose an active customer.');
    const priced = await priceCart(tx, input, by, this.clock.now(), {
      ...(from.fixed ? { fixed: from.fixed, skipLimitCheck: true } : {}),
      ...(from.billDiscountAmount !== undefined
        ? { billDiscountAmount: from.billDiscountAmount }
        : {}),
    });
    if (priced.priceKey !== priceKey)
      throw refuse(
        'PRICES_CHANGED',
        'Prices or stock changed while you were selling. Check the sale and confirm again.',
      );
    if (priced.problems.length) throw refuse('CANNOT_SELL', priced.problems.join(' '));

    // Lock the stock of every SKU on the sale (fixed order) and check what is free.
    const need = new Map<string, number>();
    for (const l of priced.lines)
      for (const c of l.components) need.set(c.skuId, (need.get(c.skuId) ?? 0) + c.quantity);
    const skuIds = [...need.keys()].sort();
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
      const free = onHand - (reserved.find((r) => r.skuId === skuId)?._sum.quantity ?? 0);
      if (free < need.get(skuId)!) {
        const line = priced.lines.find((l) => l.components.some((c) => c.skuId === skuId))!;
        const piece = line.components.find((c) => c.skuId === skuId)!;
        throw refuse(
          'NOT_ENOUGH_STOCK',
          `${line.description} — ${piece.pieceName} (${piece.code}): only ${Math.max(0, free)} available, ${need.get(skuId)} needed.`,
        );
      }
    }

    const settings = await tx.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
    const today = shopDate(this.clock.now(), settings.timeZone || DEFAULT_TIME_ZONE);
    const paymentDue = input.paymentDueDate ?? addDays(today, settings.paymentDueDays);
    if (paymentDue < today)
      throw refuse('BAD_DATE', 'The payment due date cannot be before the invoice date.');

    const num = await nextNumber(tx, 'INVOICE');
    const t = priced.totals;
    const invoice = await tx.invoice.create({
      data: {
        number: num.number,
        paymentDueDate: new Date(`${paymentDue}T00:00:00Z`),
        customerId: customer.id,
        createdById: by.userId,
        workstationId: by.workstationId,
        itemsTotal: t.itemsTotal,
        discountTotal: t.discountTotal,
        deliveryCharge: t.deliveryCharge,
        subtotal: t.subtotal,
        taxRatePct: t.taxRatePct,
        taxTotal: t.taxTotal,
        total: t.total,
        notes: input.notes ?? null,
        quotationId: from.quotationId ?? null,
      },
    });
    const componentIds: { lineNo: number; componentId: string; skuId: string; quantity: number }[] =
      [];
    for (const l of priced.lines) {
      const line = await tx.invoiceLine.create({
        data: {
          invoiceId: invoice.id,
          lineNo: l.index + 1,
          lineType: l.kind,
          description: l.description,
          variantId: l.variantId,
          priceRule: l.priceRule,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          discountType: l.discount?.type ?? null,
          discountValue: l.discount ? money(l.discount.value).toFixed(2) : null,
          discountAmount: l.discountAmount,
          lineTotal: l.lineTotal,
          fulfilment: l.fulfilment,
          approvedById: l.check.result === 'needsPin' ? approvedBy : null,
        },
      });
      for (const c of l.components) {
        const component = await tx.invoiceLineComponent.create({
          data: {
            lineId: line.id,
            skuId: c.skuId,
            pieceName: c.pieceName,
            quantity: c.quantity,
            individualPrice: c.individualPrice,
            allocatedAmount: c.allocatedAmount,
            unitCost: c.unitCost!,
          },
        });
        await tx.stockReservation.create({
          data: { componentId: component.id, skuId: c.skuId, quantity: c.quantity },
        });
        componentIds.push({
          lineNo: l.index + 1,
          componentId: component.id,
          skuId: c.skuId,
          quantity: c.quantity,
        });
      }
    }

    if (input.estimateId) {
      const estimate = await tx.estimate.findUnique({ where: { id: input.estimateId } });
      if (estimate && !estimate.invoiceId && !estimate.quotationId)
        await tx.estimate.update({
          where: { id: estimate.id },
          data: { invoiceId: invoice.id, status: 'CONVERTED' },
        });
    }

    // Delivery lines can be scheduled right away (Phase 06 flow). A company chosen without a date
    // still makes the delivery ("no date yet"; the date is set later) — owner request A, 2026-12-08.
    let deliveryId: string | null = null;
    const deliveryLines = priced.lines.filter((l) => l.fulfilment === 'DELIVERY');
    if ((input.delivery?.date || input.delivery?.deliveryPersonId) && deliveryLines.length) {
      const items = componentIds.filter((c) => deliveryLines.some((l) => l.index + 1 === c.lineNo));
      const d = await this.deliveries.scheduleInTx(
        tx,
        invoice.id,
        {
          ...input.delivery,
          type: 'DELIVERY',
          items: items.map((c) => ({ componentId: c.componentId, quantity: c.quantity })),
        },
        by,
      );
      deliveryId = d.id;
    }

    await this.activity.log(
      {
        action: 'SALE_CREATED',
        userId: by.userId,
        workstationId: by.workstationId,
        entityType: 'Invoice',
        entityId: invoice.id,
        details: {
          invoice: num.number,
          customer: customerName(customer),
          total: t.total,
          lines: priced.lines.map(
            (l) =>
              `${l.quantity} × ${l.description} (${l.detail})${
                money(l.discountAmount).greaterThan(0) ? ` −${l.discountAmount}` : ''
              }`,
          ),
          ...(approvedBy ? { discountApprovedBy: approvedBy } : {}),
          ...(from.quotationId ? { fromQuotation: true } : {}),
        },
      },
      tx,
    );
    await tx.outboxEvent.create({
      data: {
        entity: 'Invoice',
        entityId: invoice.id,
        operation: 'UPSERT',
        payload: { number: num.number, total: t.total, customerId: customer.id },
      },
    });
    return { id: invoice.id, number: num.number, total: t.total, deliveryId };
  }

  /**
   * What the sale screen can sell: every active single item (one tile per colour) and every set
   * (one tile per colour version), with availability; purchase cost only for SEE_COST_PROFIT.
   * A set's pieces are single items, so each piece is also a tile of its own.
   */
  async catalog(by: AuthContext) {
    const seeCost = by.permissions.has('SEE_COST_PROFIT');
    const rows = (await loadInventory(this.prisma, { isActive: true }, 100_000)).filter(
      (r) => r.active,
    );
    const tiles = [];
    for (const r of rows) {
      if (r.sellAs === 'SINGLE') {
        const s = r.skus[0]!;
        tiles.push({
          kind: 'ITEM' as const,
          key: s.skuId,
          skuId: s.skuId,
          productId: r.productId,
          name: r.product,
          variant: r.variant,
          code: s.code,
          category: r.category,
          hasPhoto: r.hasPhoto,
          price: s.price,
          available: s.available,
          ...(seeCost ? { cost: s.avgCost } : {}),
        });
        continue;
      }
      const F = sum(r.pieces.map((x) => money(x.priceInSet).times(x.quantity)));
      tiles.push({
        kind: 'SET' as const,
        key: r.variantId,
        variantId: r.variantId,
        productId: r.productId,
        name: r.product,
        variant: r.variant,
        category: r.category,
        hasPhoto: r.hasPhoto,
        price: r.price,
        available: r.available,
        allowPieceRemoval: r.allowPieceRemoval,
        pieceRemovalRule: r.pieceRemovalRule,
        /** The overall set discount (F − S), lost when pieces are left out (INDIVIDUAL_PRICES). */
        setDiscount: F.minus(money(r.price)).toFixed(2),
        pieces: r.pieces.map((x) => ({
          setItemId: x.setItemId,
          name: x.name,
          variant: x.variant,
          quantity: x.quantity,
          priceInSet: x.priceInSet,
          price: x.price,
          skuId: x.skuId,
          code: x.code,
          available: x.available,
        })),
        ...(seeCost ? { cost: r.cost } : {}),
      });
    }
    return tiles;
  }

  async quotationDetail(id: string) {
    const q = await this.prisma.quotation.findUnique({
      where: { id },
      include: {
        customer: true,
        createdBy: { select: { fullName: true } },
        lines: { orderBy: { lineNo: 'asc' } },
        invoice: { select: { id: true, number: true } },
        fromEstimate: { select: { id: true, number: true } },
      },
    });
    if (!q) throw new AppError('NOT_FOUND', 'Estimate not found.', HttpStatus.NOT_FOUND);
    const settings = await this.prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
    const today = shopDate(this.clock.now(), settings.timeZone || DEFAULT_TIME_ZONE);
    const validUntil = q.validUntil.toISOString().slice(0, 10);
    return {
      id: q.id,
      kind: q.kind,
      label: quoteLabel(q),
      title: quoteName(q),
      issuedAt: q.issuedAt.toISOString(),
      validUntil,
      expired: q.status === 'EXPIRED' || (validUntil < today && q.status !== 'CONVERTED'),
      status: q.status,
      preparedBy: q.createdBy.fullName,
      customer: {
        id: q.customerId,
        name: customerName(q.customer),
        phone: q.customer.phone,
        email: q.customer.email,
      },
      lines: q.lines.map((l) => ({
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice.toFixed(2),
        discountAmount: l.discountAmount.toFixed(2),
        lineTotal: l.lineTotal.toFixed(2),
      })),
      totals: {
        itemsTotal: q.itemsTotal.toFixed(2),
        discountTotal: q.discountTotal.toFixed(2),
        deliveryCharge: q.deliveryCharge.toFixed(2),
        subtotal: q.subtotal.toFixed(2),
        taxRatePct: money(q.taxRatePct.toString()).toString(),
        taxTotal: q.taxTotal.toFixed(2),
        total: q.total.toFixed(2),
      },
      invoice: q.invoice ? { id: q.invoice.id, label: `#${q.invoice.number}` } : null,
      estimate: q.fromEstimate
        ? { id: q.fromEstimate.id, label: `E-${q.fromEstimate.number}` }
        : null,
    };
  }

  async estimateDetail(id: string) {
    const e = await this.prisma.estimate.findUnique({
      where: { id },
      include: {
        customer: true,
        createdBy: { select: { fullName: true } },
        lines: { orderBy: { lineNo: 'asc' } },
        quotation: { select: { id: true, number: true, kind: true } },
        invoice: { select: { id: true, number: true } },
      },
    });
    if (!e) throw new AppError('NOT_FOUND', 'Estimate not found.', HttpStatus.NOT_FOUND);
    return {
      id: e.id,
      label: `E-${e.number}`,
      issuedAt: e.issuedAt.toISOString(),
      status: e.status,
      preparedBy: e.createdBy.fullName,
      notes: e.notes,
      customer: e.customer
        ? {
            id: e.customer.id,
            name: customerName(e.customer),
            phone: e.customer.phone,
            email: e.customer.email,
          }
        : null,
      lines: e.lines.map((l) => ({
        description: l.description,
        quantity: l.quantity,
        estUnitPrice: l.estUnitPrice.toFixed(2),
        estAmount: l.estAmount.toFixed(2),
      })),
      totals: {
        subtotal: e.estSubtotal.toFixed(2),
        taxTotal: e.estTaxTotal.toFixed(2),
        total: e.estTotal.toFixed(2),
      },
      quotation: e.quotation ? { id: e.quotation.id, label: quoteLabel(e.quotation) } : null,
      invoice: e.invoice ? { id: e.invoice.id, label: `#${e.invoice.number}` } : null,
      /** The cart to open the sale screen with (estimates made on the sale screen). */
      cart: (e.cart as Omit<Cart, 'customerId'> | null) ?? null,
    };
  }

  // ── Quotations ───────────────────────────────────────────────────────────

  async saveQuotation(input: z.output<typeof QuotationSchema>, by: AuthContext) {
    // An estimate keeps only whole pieces taken or removed (QuotationLine.removedItemIds).
    if (input.lines.some((l) => l.kind === 'SET' && l.setItemQuantities.length > 0))
      throw refuse(
        'PARTIAL_PIECES_NOT_QUOTED',
        'An estimate cannot hold part of a piece (e.g. 3 of 4 chairs). Add those pieces on their own instead (search the item name).',
      );
    await requireSaleCustomer(this.prisma, input.customerId);
    const priced = await priceCart(this.prisma, input, by, this.clock.now());
    // Stock is not reserved by a quotation, so only the price problems count here.
    priced.problems = priced.problems.filter((p) => !/ available, /.test(p));
    const approvedBy = await this.approverFor(priced, input.approvalToken, by);
    const saved = await runInTransaction(this.prisma, async (tx) => {
      const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
      if (!customer?.isActive) throw refuse('NO_CUSTOMER', 'Choose an active customer.');
      const settings = await tx.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
      const today = shopDate(this.clock.now(), settings.timeZone || DEFAULT_TIME_ZONE);
      const validUntil = input.validUntil ?? addDays(today, QUOTE_VALID_DAYS);
      if (validUntil < today) throw refuse('BAD_DATE', 'The valid-until date is in the past.');
      // Client 2026-12-11: the one customer document is the Estimate (E-…).
      const num = await nextNumber(tx, 'ESTIMATE');
      const t = priced.totals;
      const setSnapshots = new Map<string, SetSnapshotItem[]>();
      for (const pricedLine of priced.lines) {
        if (pricedLine.kind !== 'SET') continue;
        const variant = await tx.variant.findUnique({
          where: { id: pricedLine.variantId },
          include: {
            product: {
              include: {
                setItems: {
                  orderBy: { sortOrder: 'asc' },
                  include: { item: true, skus: true },
                },
              },
            },
          },
        });
        if (!variant || variant.product.sellAs !== 'SET') continue;
        const snapshot: SetSnapshotItem[] = variant.product.setItems.flatMap((setItem) => {
          const link = setItem.skus.find((x) => x.variantId === variant.id);
          return link
            ? [
                {
                  setItemId: setItem.id,
                  skuId: link.skuId,
                  pieceName: setItem.item.name,
                  quantity: setItem.quantity,
                  priceInSet: link.priceInSet.toFixed(2),
                },
              ]
            : [];
        });
        setSnapshots.set(pricedLine.variantId, snapshot);
      }
      const quotation = await tx.quotation.create({
        data: {
          kind: 'ESTIMATE',
          number: num.number,
          customerId: customer.id,
          validUntil: new Date(`${validUntil}T00:00:00Z`),
          itemsTotal: t.itemsTotal,
          discountTotal: t.discountTotal,
          deliveryCharge: t.deliveryCharge,
          subtotal: t.subtotal,
          taxRatePct: t.taxRatePct,
          taxTotal: t.taxTotal,
          total: t.total,
          createdById: by.userId,
          lines: {
            create: priced.lines.map((l) => {
              const line = input.lines[l.index]!;
              const setSnapshot =
                line.kind === 'SET' ? (setSnapshots.get(line.variantId) ?? null) : null;
              return {
                lineNo: l.index + 1,
                lineType: l.kind,
                description: `${l.description} — ${l.detail}`,
                skuId: line.kind === 'ITEM' ? line.skuId : null,
                variantId: line.kind === 'SET' ? line.variantId : null,
                removedItemIds: line.kind === 'SET' ? line.removedSetItemIds : [],
                setSnapshot: setSnapshot
                  ? (setSnapshot as unknown as Prisma.InputJsonValue)
                  : Prisma.DbNull,
                quantity: l.quantity,
                unitPrice: l.unitPrice,
                discountType: l.discount?.type ?? null,
                discountValue: l.discount ? money(l.discount.value).toFixed(2) : null,
                discountAmount: l.discountAmount,
                lineTotal: l.lineTotal,
              };
            }),
          },
        },
      });
      if (input.estimateId) {
        const estimate = await tx.estimate.findUnique({ where: { id: input.estimateId } });
        if (estimate && !estimate.quotationId && !estimate.invoiceId)
          await tx.estimate.update({
            where: { id: estimate.id },
            data: { quotationId: quotation.id, status: 'CONVERTED' },
          });
      }
      await this.activity.log(
        {
          action: 'ESTIMATE_CREATED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Quotation',
          entityId: quotation.id,
          details: {
            estimate: num.label,
            customer: customerName(customer),
            total: t.total,
            validUntil,
            ...(approvedBy ? { discountApprovedBy: approvedBy } : {}),
          },
        },
        tx,
      );
      return { id: quotation.id, number: num.number, label: num.label };
    });
    if (approvedBy && input.approvalToken) this.approvals.forget(input.approvalToken);
    return saved;
  }

  /** The quotation's lines as a sale, with its fixed prices (for converting it). */
  private async quotationAsSale(quotationId: string) {
    const q = await this.prisma.quotation.findUnique({
      where: { id: quotationId },
      include: { lines: { orderBy: { lineNo: 'asc' } } },
    });
    if (!q) throw new AppError('NOT_FOUND', 'Estimate not found.', HttpStatus.NOT_FOUND);
    const settings = await this.prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
    const today = shopDate(this.clock.now(), settings.timeZone || DEFAULT_TIME_ZONE);
    const label = quoteLabel(q);
    if (q.status === 'CONVERTED')
      throw refuse('ALREADY_CONVERTED', `${label} is already an invoice.`);
    if (q.status === 'REJECTED') throw refuse('REJECTED', `${label} was rejected.`);
    if (q.status === 'EXPIRED' || q.validUntil.toISOString().slice(0, 10) < today)
      throw refuse(
        'QUOTATION_EXPIRED',
        `${label} was valid until ${q.validUntil.toISOString().slice(0, 10)}. Make a new estimate.`,
      );
    const fixed: FixedPrice[] = [];
    let billShares = round2('0');
    const lines: Cart['lines'] = q.lines.map((l) => {
      const discount = l.discountType
        ? { type: l.discountType, value: l.discountValue!.toFixed(2) }
        : null;
      const own = lineAmounts({
        quantity: l.quantity,
        unitPrice: l.unitPrice.toFixed(2),
        discount,
      });
      billShares = billShares.plus(money(l.discountAmount.toString()).minus(own.discountAmount));
      const snapshotValue = (l as typeof l & { setSnapshot?: unknown }).setSnapshot;
      const setSnapshot =
        l.lineType === 'SET' && Array.isArray(snapshotValue)
          ? (snapshotValue as unknown as SetSnapshotItem[])
          : null;
      fixed.push({ unitPrice: l.unitPrice.toFixed(2), discount, setSnapshot });
      return l.lineType === 'SET'
        ? {
            kind: 'SET' as const,
            variantId: l.variantId!,
            removedSetItemIds: l.removedItemIds ?? [],
            setItemQuantities: [],
            quantity: l.quantity,
            discount,
            fulfilment: 'PICKUP' as const,
          }
        : {
            kind: 'ITEM' as const,
            skuId: l.skuId!,
            quantity: l.quantity,
            discount,
            fulfilment: 'PICKUP' as const,
          };
    });
    return { q, fixed, billDiscountAmount: round2(billShares).toFixed(2), lines };
  }

  /** The quotation for the sale screen: lines and the quoted totals. */
  async quotationCart(quotationId: string) {
    const { q, lines } = await this.quotationAsSale(quotationId);
    return {
      quotationId: q.id,
      number: q.number,
      customerId: q.customerId,
      deliveryCharge: q.deliveryCharge.toFixed(2),
      lines,
    };
  }

  /** Quotation → invoice at the quoted prices; stock is checked and reserved now. */
  async convertQuotation(
    quotationId: string,
    input: {
      fulfilment: ('DELIVERY' | 'PICKUP')[];
      delivery?: ConfirmInput['delivery'];
      notes?: string | null;
      paymentDueDate?: string | null;
    },
    by: AuthContext,
  ) {
    const { q, fixed, billDiscountAmount, lines } = await this.quotationAsSale(quotationId);
    await requireSaleCustomer(this.prisma, q.customerId);
    const cart: ConfirmInput = {
      customerId: q.customerId,
      lines: lines.map((l, i) => ({ ...l, fulfilment: input.fulfilment[i] ?? 'PICKUP' })),
      billDiscount: null,
      deliveryCharge: q.deliveryCharge.toFixed(2),
      approvalToken: null,
      notes: input.notes ?? null,
      estimateId: null,
      paymentDueDate: input.paymentDueDate ?? null,
      delivery: input.delivery ?? null,
    };
    const priced = await priceCart(this.prisma, cart, by, this.clock.now(), {
      fixed,
      billDiscountAmount,
      skipLimitCheck: true,
    });
    if (priced.problems.length) throw refuse('CANNOT_SELL', priced.problems.join(' '));
    return runInTransaction(this.prisma, async (tx) => {
      const result = await this.createInvoice(tx, cart, priced.priceKey, null, by, {
        quotationId: q.id,
        fixed,
        billDiscountAmount,
      });
      await tx.quotation.update({ where: { id: q.id }, data: { status: 'CONVERTED' } });
      await this.activity.log(
        {
          action: q.kind === 'ESTIMATE' ? 'ESTIMATE_CONVERTED' : 'QUOTATION_CONVERTED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Quotation',
          entityId: q.id,
          details: {
            [q.kind === 'ESTIMATE' ? 'estimate' : 'quotation']: quoteLabel(q),
            invoice: result.number,
          },
        },
        tx,
      );
      return result;
    });
  }

  async setQuotationStatus(id: string, status: 'SENT' | 'ACCEPTED' | 'REJECTED', by: AuthContext) {
    const q = await this.prisma.quotation.findUnique({ where: { id } });
    if (!q) throw new AppError('NOT_FOUND', 'Estimate not found.', HttpStatus.NOT_FOUND);
    if (['CONVERTED', 'EXPIRED'].includes(q.status))
      throw refuse('CLOSED', `${quoteLabel(q)} is ${q.status.toLowerCase()}.`);
    await this.prisma.quotation.update({ where: { id }, data: { status } });
    await this.activity.log({
      action: q.kind === 'ESTIMATE' ? 'ESTIMATE_STATUS' : 'QUOTATION_STATUS',
      userId: by.userId,
      workstationId: by.workstationId,
      entityType: 'Quotation',
      entityId: id,
      details: { [q.kind === 'ESTIMATE' ? 'estimate' : 'quotation']: quoteLabel(q), status },
    });
    return { ok: true };
  }

  /** Daily job: quotations past their valid-until date become EXPIRED. */
  async expireQuotations(): Promise<number> {
    const settings = await this.prisma.businessSettings.findUnique({ where: { id: 1 } });
    const today = shopDate(this.clock.now(), settings?.timeZone || DEFAULT_TIME_ZONE);
    const r = await this.prisma.quotation.updateMany({
      where: {
        validUntil: { lt: new Date(`${today}T00:00:00Z`) },
        status: { in: ['DRAFT', 'SENT', 'ACCEPTED'] },
      },
      data: { status: 'EXPIRED' },
    });
    if (r.count)
      await this.activity.log({
        action: 'QUOTATIONS_EXPIRED',
        details: { count: r.count, date: today },
      });
    return r.count;
  }
}

/** "2026-11-20" + 7 → "2026-11-27". */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
