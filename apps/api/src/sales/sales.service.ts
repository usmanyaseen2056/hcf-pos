/**
 * Confirming a sale, and saving estimates and quotations (SRS 5).
 *
 * Confirm sale = ONE transaction: invoice number from the counter (row lock), snapshot of prices,
 * tax, unit costs and set allocations, stock reservations (refused if not enough is available),
 * activity log and an outbox event. If anything fails, nothing is kept and no number is used.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  lineAmounts,
  money,
  phoneDigits,
  round2,
  sum,
  columnDay,
  dayColumn,
  shopDate,
  addDays,
  INVOICE_NOTE_MAX,
} from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { Prisma } from '../generated/prisma/client.js';
import type { DocStatus } from '../generated/prisma/enums.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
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
import { requireBusiness } from '../settings/require-business.js';

const note = z
  .string()
  .trim()
  .max(1000)
  .nullish()
  .transform((v) => v || null);

/**
 * "Note on invoice" (client 2026-12-20): one line typed at checkout, printed above the footer of
 * the invoice's last page; empty = none. Saved with the invoice and frozen with it.
 */
export const invoiceNote = z
  .string()
  .transform((v) => v.replace(/\s+/g, ' ').trim())
  .pipe(z.string().max(INVOICE_NOTE_MAX, `Note on invoice: at most ${INVOICE_NOTE_MAX} characters`))
  .nullish()
  .transform((v) => v || null);

export const ConfirmSchema = CartSchema.extend({
  customerId: z.uuid({ message: 'Choose the customer' }),
  approvalToken: z.string().max(100).nullish(),
  notes: note,
  invoiceNote,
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
      fixed?: (FixedPrice | undefined)[];
      billDiscountAmount?: string;
      /** "Edit order": only the lines marked approved skip the limit check (not the whole sale). */
      checkLimits?: boolean;
    },
  ) {
    const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
    if (!customer?.isActive) throw refuse('NO_CUSTOMER', 'Choose an active customer.');
    const priced = await priceCart(tx, input, by, this.clock.now(), {
      ...(from.fixed ? { fixed: from.fixed, skipLimitCheck: !from.checkLimits } : {}),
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

    const settings = await requireBusiness(tx);
    const today = shopDate(this.clock.now(), settings.timeZone);
    const paymentDue = input.paymentDueDate ?? addDays(today, settings.paymentDueDays);
    if (paymentDue < today)
      throw refuse('BAD_DATE', 'The payment due date cannot be before the invoice date.');

    const num = await nextNumber(tx, 'INVOICE');
    const t = priced.totals;
    const invoice = await tx.invoice.create({
      data: {
        number: num.number,
        paymentDueDate: dayColumn(paymentDue),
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
        invoiceNote: input.invoiceNote ?? null,
        quotationId: from.quotationId ?? null,
        // Only services: nothing to deliver or pick up.
        ...(skuIds.length ? {} : { status: 'COMPLETED' as const }),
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
          fulfilment: l.service ? null : l.fulfilment,
          serviceId: l.service?.id ?? null,
          isTaxable: l.service?.taxable ?? true,
          note: l.note,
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
    const deliveryLines = priced.lines.filter((l) => !l.service && l.fulfilment === 'DELIVERY');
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
              `${l.quantity} × ${l.description}${l.detail ? ` (${l.detail})` : ''}${
                l.service ? ` ${l.lineTotal}` : ''
              }${money(l.discountAmount).greaterThan(0) ? ` −${l.discountAmount}` : ''}`,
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
   * A set's pieces are single items, so each piece is also a tile of its own, except a piece with
   * "Also sell on its own" off that an active set uses (`onlyInSet`): the screen shows that one only
   * when its exact name or SKU is searched (owner 2026-12-22). Selling it stays allowed.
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
          onlyInSet: r.onlyInSet,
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

  // ── Estimates (client 2026-12-12: the client's Wave flow) ──────────────────
  //
  // Draft → "Approve draft" → Approved → "Send estimate" (email) / "Mark as sent" → Sent
  // ("Resend estimate") → "Mark as accepted" / "Mark as rejected" → Accepted → "Convert to
  // invoice" → Converted. "Edit estimate" (Draft / Approved / Sent) keeps the E-number and goes back
  // to Draft. An estimate never changes stock and is never counted as a sale.

  /** Today in the shop's time zone ("2026-12-12"). */
  private async shopToday(db: Pick<Tx, 'businessSettings'> = this.prisma) {
    const settings = await db.businessSettings.findUnique({ where: { id: 1 } });
    return shopDate(this.clock.now(), settings?.timeZone);
  }

  async quotationDetail(id: string) {
    const q = await this.prisma.quotation.findUnique({
      where: { id },
      include: {
        customer: true,
        createdBy: { select: { fullName: true } },
        approvedBy: { select: { fullName: true } },
        sentBy: { select: { fullName: true } },
        decidedBy: { select: { fullName: true } },
        lines: { orderBy: { lineNo: 'asc' } },
        invoice: {
          select: {
            id: true,
            number: true,
            issuedAt: true,
            createdBy: { select: { fullName: true } },
          },
        },
        fromEstimate: { select: { id: true, number: true } },
      },
    });
    if (!q) throw new AppError('NOT_FOUND', 'Estimate not found.', HttpStatus.NOT_FOUND);
    const today = await this.shopToday();
    const validUntil = columnDay(q.validUntil);
    const status = estimateStatus(q, today);
    const step = (at: Date | null, by: { fullName: string } | null) =>
      at ? { at: at.toISOString(), by: by?.fullName ?? '' } : null;
    return {
      id: q.id,
      kind: q.kind,
      label: quoteLabel(q),
      title: quoteName(q),
      issuedAt: q.issuedAt.toISOString(),
      revisedAt: q.revisedAt?.toISOString() ?? null,
      validUntil,
      expired: status === 'EXPIRED',
      status,
      preparedBy: q.createdBy.fullName,
      customer: {
        id: q.customerId,
        name: customerName(q.customer),
        phone: q.customer.phone,
        email: q.customer.email,
      },
      lines: q.lines.map((l) => ({
        description: [l.description, serviceDetail(l)].filter(Boolean).join(' — '),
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
      /** The steps done so far: when and who (Draft = when it was made or last edited). */
      steps: {
        created: { at: (q.revisedAt ?? q.issuedAt).toISOString(), by: q.createdBy.fullName },
        approved: step(q.approvedAt, q.approvedBy),
        sent: step(q.sentAt, q.sentBy),
        decided: step(q.decidedAt, q.decidedBy),
        converted: q.invoice
          ? { at: q.invoice.issuedAt.toISOString(), by: q.invoice.createdBy.fullName }
          : null,
      },
      canEdit: q.kind === 'ESTIMATE' && EDITABLE.includes(q.status),
      /** Pickup or delivery, as chosen on the sale screen (the invoice keeps it). */
      delivery: q.deliveryCharge.greaterThan(0) || cartFulfilment(q.cart).includes('DELIVERY'),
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

  /** Estimates list: Draft (incl. approved) / Sent / Accepted / All, newest first, 50 a page. */
  async listEstimates(query: { filter: EstimateFilter; search?: string; page: number }) {
    const today = await this.shopToday();
    const q = query.search?.trim() ?? '';
    const num = /^[#a-z-]*?(\d+)$/i.exec(q)?.[1];
    const statusWhere: Record<EstimateFilter, Prisma.QuotationWhereInput> = {
      all: {},
      draft: { status: { in: ['DRAFT', 'APPROVED'] } },
      sent: { status: 'SENT' },
      accepted: { status: 'ACCEPTED' },
    };
    const rows = await this.prisma.quotation.findMany({
      where: {
        kind: 'ESTIMATE',
        ...statusWhere[query.filter],
        // Past its valid-until date it counts as expired (shown under All only).
        ...(query.filter === 'all' ? {} : { validUntil: { gte: dayColumn(today) } }),
        ...(q
          ? {
              OR: [
                ...(num ? [{ number: Number(num) }] : []),
                {
                  customer: {
                    OR: [
                      { firstName: { contains: q, mode: 'insensitive' as const } },
                      { lastName: { contains: q, mode: 'insensitive' as const } },
                      { phone: { contains: q } },
                    ],
                  },
                },
              ],
            }
          : {}),
      },
      include: { customer: true },
      orderBy: { number: 'desc' },
      skip: (query.page - 1) * ESTIMATE_PAGE,
      take: ESTIMATE_PAGE + 1,
    });
    return {
      rows: rows.slice(0, ESTIMATE_PAGE).map((x) => ({
        id: x.id,
        label: quoteLabel(x),
        issuedAt: x.issuedAt.toISOString(),
        customer: customerName(x.customer),
        total: x.total.toFixed(2),
        validUntil: columnDay(x.validUntil),
        status: estimateStatus(x, today),
      })),
      hasMore: rows.length > ESTIMATE_PAGE,
    };
  }

  /** An estimate's priced lines, as rows to store (with each set's composition at this time). */
  private async estimateLines(
    tx: Tx,
    input: z.output<typeof QuotationSchema>,
    priced: PricedCart,
  ): Promise<Prisma.QuotationLineCreateManyQuotationInput[]> {
    const setSnapshots = new Map<string, SetSnapshotItem[]>();
    for (const pricedLine of priced.lines) {
      if (pricedLine.kind !== 'SET') continue;
      const variant = await tx.variant.findUnique({
        where: { id: pricedLine.variantId! },
        include: {
          product: {
            include: {
              setItems: { orderBy: { sortOrder: 'asc' }, include: { item: true, skus: true } },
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
      setSnapshots.set(pricedLine.variantId!, snapshot);
    }
    return priced.lines.map((l) => {
      const line = input.lines[l.index]!;
      const setSnapshot = line.kind === 'SET' ? (setSnapshots.get(line.variantId) ?? null) : null;
      return {
        lineNo: l.index + 1,
        lineType: l.kind,
        description: l.service ? l.description : `${l.description} — ${l.detail}`,
        serviceId: l.service?.id ?? null,
        isTaxable: l.service?.taxable ?? true,
        note: l.note,
        skuId: line.kind === 'ITEM' ? line.skuId : null,
        variantId: line.kind === 'SET' ? line.variantId : null,
        removedItemIds: line.kind === 'SET' ? line.removedSetItemIds : [],
        setSnapshot: setSnapshot
          ? (setSnapshot as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
        // Part of a piece, e.g. 3 of 4 chairs (client 2026-12-12).
        setItemQuantities:
          line.kind === 'SET' && line.setItemQuantities.length
            ? line.setItemQuantities
            : Prisma.DbNull,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        discountType: l.discount?.type ?? null,
        discountValue: l.discount ? money(l.discount.value).toFixed(2) : null,
        discountAmount: l.discountAmount,
        lineTotal: l.lineTotal,
      };
    });
  }

  /** Price an estimate (stock does not count: an estimate reserves nothing). */
  private async priceEstimate(input: z.output<typeof QuotationSchema>, by: AuthContext) {
    await requireSaleCustomer(this.prisma, input.customerId);
    const priced = await priceCart(this.prisma, input, by, this.clock.now());
    priced.problems = priced.problems.filter((p) => !/ available, /.test(p));
    const approvedBy = await this.approverFor(priced, input.approvalToken, by);
    return { priced, approvedBy };
  }

  async saveQuotation(input: z.output<typeof QuotationSchema>, by: AuthContext) {
    const { priced, approvedBy } = await this.priceEstimate(input, by);
    const saved = await runInTransaction(this.prisma, async (tx) => {
      const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
      if (!customer?.isActive) throw refuse('NO_CUSTOMER', 'Choose an active customer.');
      const today = await this.shopToday(tx);
      const validUntil = input.validUntil ?? addDays(today, QUOTE_VALID_DAYS);
      if (validUntil < today) throw refuse('BAD_DATE', 'The valid-until date is in the past.');
      // Client 2026-12-11: the one customer document is the Estimate (E-…).
      const num = await nextNumber(tx, 'ESTIMATE');
      const t = priced.totals;
      const quotation = await tx.quotation.create({
        data: {
          kind: 'ESTIMATE',
          number: num.number,
          customerId: customer.id,
          validUntil: dayColumn(validUntil),
          itemsTotal: t.itemsTotal,
          discountTotal: t.discountTotal,
          deliveryCharge: t.deliveryCharge,
          subtotal: t.subtotal,
          taxRatePct: t.taxRatePct,
          taxTotal: t.taxTotal,
          total: t.total,
          createdById: by.userId,
          cart: savedCart(input),
          lines: { createMany: { data: await this.estimateLines(tx, input, priced) } },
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

  /**
   * "Edit estimate" (Draft / Approved / Sent): same E-number, new lines and totals at today's
   * prices, back to Draft (approve again). The PDF then shows "Revised <date>". The old lines are
   * kept in the activity log.
   */
  async updateQuotation(id: string, input: z.output<typeof QuotationSchema>, by: AuthContext) {
    const { priced, approvedBy } = await this.priceEstimate(input, by);
    const saved = await runInTransaction(this.prisma, async (tx) => {
      const q = await this.lockEstimate(tx, id);
      if (!EDITABLE.includes(q.status))
        throw refuse(
          'ESTIMATE_LOCKED',
          `${quoteLabel(q)} is ${statusWord(q.status)}: it cannot be changed any more.`,
        );
      const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
      if (!customer?.isActive) throw refuse('NO_CUSTOMER', 'Choose an active customer.');
      const today = await this.shopToday(tx);
      const validUntil = input.validUntil ?? columnDay(q.validUntil);
      if (validUntil < today)
        throw refuse('BAD_DATE', 'The valid-until date is in the past: choose a new one.');
      const before = await tx.quotationLine.findMany({
        where: { quotationId: id },
        orderBy: { lineNo: 'asc' },
      });
      const t = priced.totals;
      await tx.quotationLine.deleteMany({ where: { quotationId: id } });
      await tx.quotation.update({
        where: { id },
        data: {
          customerId: customer.id,
          validUntil: dayColumn(validUntil),
          itemsTotal: t.itemsTotal,
          discountTotal: t.discountTotal,
          deliveryCharge: t.deliveryCharge,
          subtotal: t.subtotal,
          taxRatePct: t.taxRatePct,
          taxTotal: t.taxTotal,
          total: t.total,
          cart: savedCart(input),
          status: 'DRAFT',
          revisedAt: this.clock.now(),
          approvedAt: null,
          approvedById: null,
          sentAt: null,
          sentById: null,
          decidedAt: null,
          decidedById: null,
          lines: { createMany: { data: await this.estimateLines(tx, input, priced) } },
        },
      });
      await this.activity.log(
        {
          action: 'ESTIMATE_EDITED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Quotation',
          entityId: id,
          details: {
            estimate: quoteLabel(q),
            statusBefore: q.status,
            totalBefore: q.total.toFixed(2),
            total: t.total,
            validUntil,
            customer: customerName(customer),
            linesBefore: before.map((l) => ({
              description: l.description,
              quantity: l.quantity,
              lineTotal: l.lineTotal.toFixed(2),
            })),
            ...(approvedBy ? { discountApprovedBy: approvedBy } : {}),
          },
        },
        tx,
      );
      return { id, number: q.number, label: quoteLabel(q) };
    });
    if (approvedBy && input.approvalToken) this.approvals.forget(input.approvalToken);
    return saved;
  }

  /** The estimate's row, locked for this transaction (one step at a time). */
  private async lockEstimate(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT 1 AS locked FROM "Quotation" WHERE "id" = ${id}::uuid FOR UPDATE`;
    const q = await tx.quotation.findUnique({ where: { id } });
    if (!q) throw new AppError('NOT_FOUND', 'Estimate not found.', HttpStatus.NOT_FOUND);
    if (q.kind !== 'ESTIMATE')
      throw refuse(
        'READ_ONLY',
        `${quoteLabel(q)} is an older quotation: it can be read and printed only.`,
      );
    return q;
  }

  /** The cart to open "Edit estimate" with on the sale screen. */
  async quotationCart(id: string) {
    const q = await this.prisma.quotation.findUnique({
      where: { id },
      include: { lines: { orderBy: { lineNo: 'asc' } } },
    });
    if (!q) throw new AppError('NOT_FOUND', 'Estimate not found.', HttpStatus.NOT_FOUND);
    if (q.kind !== 'ESTIMATE' || !EDITABLE.includes(q.status))
      throw refuse(
        'ESTIMATE_LOCKED',
        `${quoteLabel(q)} is ${statusWord(q.status)}: it cannot be changed any more.`,
      );
    const stored = q.cart as Omit<Cart, 'customerId'> | null;
    const cart: Omit<Cart, 'customerId'> = stored ?? {
      // Estimates saved before the cart was kept: their lines and fixed discounts.
      lines: q.lines.map((l) => {
        const discount = l.discountType
          ? { type: l.discountType, value: l.discountValue!.toFixed(2) }
          : null;
        if (l.lineType === 'SERVICE') return serviceCartLine(l, 'PICKUP');
        return l.lineType === 'SET'
          ? {
              kind: 'SET' as const,
              variantId: l.variantId!,
              removedSetItemIds: l.removedItemIds,
              setItemQuantities: pieceQuantities(l.setItemQuantities),
              quantity: l.quantity,
              discount,
              fulfilment: 'PICKUP' as const,
              note: l.note,
            }
          : {
              kind: 'ITEM' as const,
              skuId: l.skuId!,
              quantity: l.quantity,
              discount,
              fulfilment: 'PICKUP' as const,
              note: l.note,
            };
      }),
      billDiscount: null,
      deliveryCharge: q.deliveryCharge.toFixed(2),
    };
    return {
      quotationId: q.id,
      label: quoteLabel(q),
      customerId: q.customerId,
      validUntil: columnDay(q.validUntil),
      cart,
    };
  }

  /** Is the estimate past its valid-until date? Then the steps wait for a new date. */
  private assertNotExpired(
    q: { kind: string; number: number; status: DocStatus; validUntil: Date },
    today: string,
  ) {
    if (estimateStatus(q, today) === 'EXPIRED')
      throw refuse(
        'QUOTATION_EXPIRED',
        `${quoteLabel(q)} was valid until ${columnDay(q.validUntil)}. Change the valid-until date first.`,
      );
  }

  /** Can this estimate be emailed now (Approved, or Sent for "Resend")? Checked before queueing. */
  async assertCanEmail(id: string) {
    const q = await this.prisma.quotation.findUnique({ where: { id } });
    if (!q) throw new AppError('NOT_FOUND', 'Estimate not found.', HttpStatus.NOT_FOUND);
    if (q.kind === 'ESTIMATE') checkStep(q, 'email');
    this.assertNotExpired(q, await this.shopToday());
  }

  /** One step of the estimate (see STEPS). Each step writes who and when, and an activity row. */
  async estimateStep(id: string, step: EstimateStep, by: AuthContext, extra: { to?: string } = {}) {
    return runInTransaction(this.prisma, async (tx) => {
      const q = await this.lockEstimate(tx, id);
      checkStep(q, step);
      this.assertNotExpired(q, await this.shopToday(tx));
      const rule = STEPS[step];
      const now = this.clock.now();
      const data: Prisma.QuotationUncheckedUpdateInput = { status: rule.to };
      if (rule.to === 'APPROVED') Object.assign(data, { approvedAt: now, approvedById: by.userId });
      if (rule.to === 'SENT') Object.assign(data, { sentAt: now, sentById: by.userId });
      if (rule.to === 'ACCEPTED' || rule.to === 'REJECTED')
        Object.assign(data, { decidedAt: now, decidedById: by.userId });
      await tx.quotation.update({ where: { id }, data });
      const resend = step === 'email' && q.status === 'SENT';
      await this.activity.log(
        {
          action: resend ? 'ESTIMATE_RESENT' : rule.action,
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Quotation',
          entityId: id,
          details: {
            estimate: quoteLabel(q),
            status: rule.to,
            ...(step === 'email' ? { by: 'email', to: extra.to } : {}),
            ...(step === 'markSent' ? { by: 'marked as sent' } : {}),
          },
        },
        tx,
      );
      return { ok: true, status: rule.to };
    });
  }

  /**
   * Change the valid-until date (any time until accepted / converted / rejected). An expired
   * estimate given a new date goes back to the last step it had reached.
   */
  async setValidUntil(id: string, date: string, by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const q = await this.lockEstimate(tx, id);
      if (['CONVERTED', 'REJECTED'].includes(q.status))
        throw refuse('ESTIMATE_LOCKED', `${quoteLabel(q)} is ${statusWord(q.status)}.`);
      const today = await this.shopToday(tx);
      if (date < today) throw refuse('BAD_DATE', 'The valid-until date is in the past.');
      const status: DocStatus =
        q.status !== 'EXPIRED'
          ? q.status
          : q.decidedAt
            ? 'ACCEPTED'
            : q.sentAt
              ? 'SENT'
              : q.approvedAt
                ? 'APPROVED'
                : 'DRAFT';
      await tx.quotation.update({
        where: { id },
        data: { validUntil: dayColumn(date), status },
      });
      await this.activity.log(
        {
          action: 'ESTIMATE_VALID_UNTIL',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Quotation',
          entityId: id,
          details: {
            estimate: quoteLabel(q),
            from: columnDay(q.validUntil),
            to: date,
            ...(status !== q.status ? { status } : {}),
          },
        },
        tx,
      );
      return { ok: true, status };
    });
  }

  /** The estimate's lines as a sale, with its fixed prices (for converting it). */
  private async quotationAsSale(quotationId: string) {
    const q = await this.prisma.quotation.findUnique({
      where: { id: quotationId },
      include: { lines: { orderBy: { lineNo: 'asc' } } },
    });
    if (!q) throw new AppError('NOT_FOUND', 'Estimate not found.', HttpStatus.NOT_FOUND);
    const today = await this.shopToday();
    const label = quoteLabel(q);
    if (q.status === 'CONVERTED')
      throw refuse('ALREADY_CONVERTED', `${label} is already an invoice.`);
    if (q.status === 'REJECTED') throw refuse('REJECTED', `${label} was rejected.`);
    this.assertNotExpired(q, today);
    if (q.status !== 'ACCEPTED')
      throw refuse(
        'NOT_ACCEPTED',
        `${label} is ${statusWord(q.status)}: it becomes an invoice only after the customer accepts it (Mark as accepted).`,
      );
    const fulfilments = cartFulfilment(q.cart);
    const fixed: FixedPrice[] = [];
    let billShares = round2('0');
    const lines: Cart['lines'] = q.lines.map((l, i) => {
      const fulfilment = fulfilments[i] ?? 'PICKUP';
      if (l.lineType === 'SERVICE') {
        fixed.push({
          unitPrice: l.unitPrice.toFixed(2),
          discount: null,
          service: { name: l.description, taxable: l.isTaxable },
        });
        return serviceCartLine(l, fulfilment);
      }
      const discount = l.discountType
        ? { type: l.discountType, value: l.discountValue!.toFixed(2) }
        : null;
      const own = lineAmounts({
        quantity: l.quantity,
        unitPrice: l.unitPrice.toFixed(2),
        discount,
      });
      billShares = billShares.plus(money(l.discountAmount.toString()).minus(own.discountAmount));
      const setSnapshot =
        l.lineType === 'SET' && Array.isArray(l.setSnapshot)
          ? (l.setSnapshot as unknown as SetSnapshotItem[])
          : null;
      fixed.push({ unitPrice: l.unitPrice.toFixed(2), discount, setSnapshot });
      return l.lineType === 'SET'
        ? {
            kind: 'SET' as const,
            variantId: l.variantId!,
            removedSetItemIds: l.removedItemIds ?? [],
            setItemQuantities: pieceQuantities(l.setItemQuantities),
            quantity: l.quantity,
            discount,
            fulfilment,
            note: l.note,
          }
        : {
            kind: 'ITEM' as const,
            skuId: l.skuId!,
            quantity: l.quantity,
            discount,
            fulfilment,
            note: l.note,
          };
    });
    return { q, today, fixed, billDiscountAmount: round2(billShares).toFixed(2), lines };
  }

  /**
   * Accepted estimate → invoice: the estimate's prices, discounts, pieces and delivery charge;
   * stock is checked and reserved now. Payment due "On receipt" (the invoice date) unless chosen.
   */
  async convertQuotation(
    quotationId: string,
    input: {
      fulfilment?: ('DELIVERY' | 'PICKUP')[];
      delivery?: ConfirmInput['delivery'];
      notes?: string | null;
      invoiceNote?: string | null;
      paymentDueDate?: string | null;
    },
    by: AuthContext,
  ) {
    const { q, today, fixed, billDiscountAmount, lines } = await this.quotationAsSale(quotationId);
    await requireSaleCustomer(this.prisma, q.customerId);
    const cart: ConfirmInput = {
      customerId: q.customerId,
      lines: lines.map((l, i) => ({ ...l, fulfilment: input.fulfilment?.[i] ?? l.fulfilment })),
      billDiscount: null,
      deliveryCharge: q.deliveryCharge.toFixed(2),
      approvalToken: null,
      notes: input.notes ?? null,
      invoiceNote: input.invoiceNote ?? null,
      estimateId: null,
      paymentDueDate: input.paymentDueDate ?? today,
      delivery: input.delivery ?? null,
    };
    const priced = await priceCart(this.prisma, cart, by, this.clock.now(), {
      fixed,
      billDiscountAmount,
      skipLimitCheck: true,
    });
    if (priced.problems.length) throw refuse('CANNOT_SELL', priced.problems.join(' '));
    return runInTransaction(this.prisma, async (tx) => {
      const locked = await this.lockEstimate(tx, q.id);
      if (locked.status !== 'ACCEPTED')
        throw refuse('NOT_ACCEPTED', `${quoteLabel(q)} is ${statusWord(locked.status)}.`);
      const result = await this.createInvoice(tx, cart, priced.priceKey, null, by, {
        quotationId: q.id,
        fixed,
        billDiscountAmount,
      });
      await tx.quotation.update({ where: { id: q.id }, data: { status: 'CONVERTED' } });
      await this.activity.log(
        {
          action: 'ESTIMATE_CONVERTED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Quotation',
          entityId: q.id,
          details: { estimate: quoteLabel(q), invoice: result.number, total: priced.totals.total },
        },
        tx,
      );
      return result;
    });
  }

  /** Daily job: estimates past their valid-until date become EXPIRED. */
  async expireQuotations(): Promise<number> {
    const today = await this.shopToday();
    const r = await this.prisma.quotation.updateMany({
      where: {
        validUntil: { lt: dayColumn(today) },
        status: { in: ['DRAFT', 'APPROVED', 'SENT', 'ACCEPTED'] },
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

// ── Estimate steps ─────────────────────────────────────────────────────────

/** "Edit estimate" is allowed only before the customer has answered. */
const EDITABLE: DocStatus[] = ['DRAFT', 'APPROVED', 'SENT'];
const ESTIMATE_PAGE = 50;
export type EstimateFilter = 'all' | 'draft' | 'sent' | 'accepted';
export type EstimateStep = 'approve' | 'markSent' | 'email' | 'accept' | 'reject';

/** Each step: the status it needs, the status it gives, the activity-log action. */
const STEPS: Record<
  EstimateStep,
  { from: DocStatus[]; to: DocStatus; action: string; hint: string }
> = {
  approve: {
    from: ['DRAFT'],
    to: 'APPROVED',
    action: 'ESTIMATE_APPROVED',
    hint: 'only a draft can be approved',
  },
  markSent: {
    from: ['APPROVED'],
    to: 'SENT',
    action: 'ESTIMATE_SENT',
    hint: 'approve the draft before sending it',
  },
  email: {
    from: ['APPROVED', 'SENT'],
    to: 'SENT',
    action: 'ESTIMATE_SENT',
    hint: 'approve the draft before sending it',
  },
  accept: {
    from: ['SENT'],
    to: 'ACCEPTED',
    action: 'ESTIMATE_ACCEPTED',
    hint: 'send the estimate (or mark it as sent) first',
  },
  reject: {
    from: ['SENT'],
    to: 'REJECTED',
    action: 'ESTIMATE_REJECTED',
    hint: 'send the estimate (or mark it as sent) first',
  },
};

function checkStep(q: { kind: string; number: number; status: DocStatus }, step: EstimateStep) {
  const rule = STEPS[step];
  if (!rule.from.includes(q.status))
    throw refuse('WRONG_STEP', `${quoteLabel(q)} is ${statusWord(q.status)}: ${rule.hint}.`);
}

/** "draft", "accepted", … for messages. */
const statusWord = (status: DocStatus) => status.toLowerCase();

/** The status to show: still open but past its valid-until date counts as EXPIRED. */
export function estimateStatus(
  q: { status: DocStatus; validUntil: Date },
  today: string,
): DocStatus {
  const open: DocStatus[] = ['DRAFT', 'APPROVED', 'SENT', 'ACCEPTED'];
  return open.includes(q.status) && columnDay(q.validUntil) < today ? 'EXPIRED' : q.status;
}

/** The sale-screen cart kept with an estimate (for "Edit estimate"). */
function savedCart(input: z.output<typeof QuotationSchema>): Prisma.InputJsonValue {
  return {
    lines: input.lines,
    billDiscount: input.billDiscount ?? null,
    deliveryCharge: input.deliveryCharge,
  };
}

/** Pickup / delivery of each line, as saved with the estimate's cart. */
function cartFulfilment(cart: Prisma.JsonValue | null): ('DELIVERY' | 'PICKUP')[] {
  const lines = (cart as { lines?: { fulfilment?: string }[] } | null)?.lines ?? [];
  return lines.map((l) => (l.fulfilment === 'DELIVERY' ? 'DELIVERY' : 'PICKUP'));
}

/**
 * What is printed under a line: its note, and "No GST" for a service without GST
 * ("Sofa price difference · No GST", "Legs in black"); '' when there is nothing.
 */
export const serviceDetail = (l: { lineType: string; note: string | null; isTaxable: boolean }) =>
  [l.note, l.lineType === 'SERVICE' && !l.isTaxable ? 'No GST' : null].filter(Boolean).join(' · ');

/** An estimate's service line as a cart line. */
function serviceCartLine(
  l: {
    serviceId: string | null;
    unitPrice: { toFixed(n: number): string };
    note: string | null;
    quantity: number;
  },
  fulfilment: 'DELIVERY' | 'PICKUP',
) {
  return {
    kind: 'SERVICE' as const,
    serviceId: l.serviceId!,
    price: l.unitPrice.toFixed(2),
    note: l.note,
    quantity: l.quantity,
    discount: null,
    fulfilment,
  };
}

/** QuotationLine.setItemQuantities as the cart's shape. */
function pieceQuantities(
  value: Prisma.JsonValue | null,
): { setItemId: string; quantity: number }[] {
  return Array.isArray(value)
    ? (value as unknown as { setItemId: string; quantity: number }[])
    : [];
}
