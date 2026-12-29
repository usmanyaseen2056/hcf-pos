/**
 * The price of a sale (cart), worked out on the server with packages/core, exactly the same way for
 * the sale screen (POST /sales/price) and for the invoice itself (POST /sales):
 *   §1 line amounts → §2 bill discount spread → §3 totals and GST → §5 set price when pieces are
 *   removed → §6 allocation of each line to its pieces → §9 profit floor and discount limit;
 *   service lines (§20) have no stock, cost or discount.
 * A set is built from single items (§18): its pieces are those items' SKUs, weighted by their
 * price in the set (normal price − piece discount, saved with the set).
 */
import { createHash } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import {
  allocateSetLine,
  checkLinePrice,
  documentTotals,
  lineAmounts,
  money,
  percentOf,
  priceReductionShares,
  round2,
  serviceAmount,
  setPrice,
  spreadBillDiscount,
  sum,
  taxRateOn,
  type Discount,
  type PriceCheckReason,
  columnDay,
  shopDate,
} from '@hcf/core';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import type { Tx } from '../db/transaction.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { requireBusiness } from '../settings/require-business.js';

const moneyText = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Use an amount like 49 or 49.00');
/** A service's price: only "Price adjustment" may go below 0 (checked in priceCart). */
const signedMoney = z
  .string()
  .trim()
  .regex(/^-?\d{1,8}(\.\d{1,2})?$/, 'Use an amount like 75 or -75.00')
  .transform((v) => (money(v).isZero() ? '0' : v));
const DiscountSchema = z
  .object({ type: z.enum(['PERCENT', 'AMOUNT']), value: moneyText })
  .nullish()
  .transform((d) => (d && money(d.value).greaterThan(0) ? d : null));
const qty = z.number().int().min(1).max(1000);
const fulfilment = z.enum(['DELIVERY', 'PICKUP']).default('PICKUP');

/** A line's note (printed under it), at most 200 characters. */
const lineNote = z
  .string()
  .trim()
  .max(200)
  .nullish()
  .transform((v) => v || null);

export const CartLineSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('ITEM'),
    skuId: z.uuid(),
    quantity: qty,
    discount: DiscountSchema,
    fulfilment,
    note: lineNote,
  }),
  z.object({
    kind: z.literal('SET'),
    /** The set's colour version (Variant of the set product). */
    variantId: z.uuid(),
    /** Items of the set the customer does not want (SetItem ids; all their units). */
    removedSetItemIds: z.array(z.uuid()).max(30).default([]),
    /**
     * Items the customer takes fewer of (e.g. 3 of the set's 4 chairs): units taken per set.
     * Items not listed are taken in full (or not at all when in removedSetItemIds).
     */
    setItemQuantities: z
      .array(z.object({ setItemId: z.uuid(), quantity: z.number().int().min(0).max(1000) }))
      .max(30)
      .default([]),
    quantity: qty,
    discount: DiscountSchema,
    fulfilment,
    note: lineNote,
  }),
  /** A service (client 2026-12-13): no stock, no cost, its own price and an optional note. */
  z.object({
    kind: z.literal('SERVICE'),
    serviceId: z.uuid(),
    price: signedMoney,
    note: lineNote,
    quantity: qty.default(1),
    discount: z
      .null()
      .optional()
      .transform(() => null),
    fulfilment,
  }),
]);

export const CartSchema = z.object({
  customerId: z.uuid().nullish(),
  lines: z.array(CartLineSchema).min(1, 'Add at least one item').max(100),
  billDiscount: DiscountSchema,
  deliveryCharge: moneyText.default('0'),
});
export type Cart = z.output<typeof CartSchema>;
export type CartLine = Cart['lines'][number];

/** One piece (SKU) of a priced line. */
export interface PricedComponent {
  skuId: string;
  code: string;
  pieceName: string;
  quantity: number;
  individualPrice: string;
  /** Average cost snapshot (4 decimals). Left out of answers to people without SEE_COST_PROFIT. */
  unitCost?: string;
  allocatedAmount: string;
}

/** A price taken off with a service needs someone with APPROVE_DISCOUNT. */
export type PriceReason = PriceCheckReason | 'PRICE_TAKEN_OFF';

export interface PricedLine {
  index: number;
  kind: 'ITEM' | 'SET' | 'SERVICE';
  description: string;
  /** "Grey · MIL-3-GRY" / "Grey · Set: Loveseat + Chair". */
  detail: string;
  /** Null for a service. */
  productId: string | null;
  variantId: string | null;
  /** SERVICE: which one, its note, and whether GST applies. */
  service?: { id: string; note: string | null; taxable: boolean };
  removedSetItemIds: string[];
  priceRule: 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES' | null;
  /**
   * A set with pieces left out: how its price was worked out, for the cashier to explain, e.g.
   * "Pieces left out: the set discount ($35.40) no longer applies; each piece keeps its own discount."
   */
  priceNote: string | null;
  /**
   * Client 2026-12-28: a set with pieces left out that keeps the set discount: how much discount the
   * customer still gets (pieces taken at their own prices − the price charged). Shown, never charged.
   */
  setDiscountKept?: string | null;
  /** The line's own note ("Legs in black"), printed under it; null when none. */
  note: string | null;
  quantity: number;
  unitPrice: string;
  lineGross: string;
  discount: Discount | null;
  /** Own discount + share of the bill discount (stored as InvoiceLine.discountAmount). */
  discountAmount: string;
  billShare: string;
  lineTotal: string;
  fulfilment: 'DELIVERY' | 'PICKUP';
  components: PricedComponent[];
  /** Units that can still be sold, per piece (lowest set count for sets). */
  available: number;
  enoughStock: boolean;
  check: { result: 'ok' | 'needsPin' | 'blocked'; reasons: PriceReason[] };
  /** Purchase cost and profit: only for SEE_COST_PROFIT. */
  owner?: { cost: string; profit: string; marginPct: string | null; lowestAllowedPrice: string };
}

export interface PricedCart {
  customerId: string | null;
  lines: PricedLine[];
  billDiscountAmount: string;
  totals: {
    itemsTotal: string;
    discountTotal: string;
    deliveryCharge: string;
    subtotal: string;
    /** What GST is charged on: less than the subtotal when a service has no GST. */
    taxableBase: string;
    taxRatePct: string;
    taxTotal: string;
    total: string;
  };
  /** A Manager/Owner PIN is needed before this sale can be confirmed. */
  needsApproval: boolean;
  /**
   * A line is below the minimum profit and Settings say only the Owner may approve that
   * (Settings → Discounts & profit, default "Owner only").
   */
  ownerApprovalOnly: boolean;
  /** Something can never be sold like this (below the profit floor with BLOCK, or no stock). */
  problems: string[];
  /** Fingerprint of the prices and discounts: an approval is for exactly this. */
  priceKey: string;
  owner?: { profit: string; marginPct: string | null; minProfitPct: string };
}

const fail = (code: string, message: string) => new AppError(code, message, HttpStatus.CONFLICT);

/** Lines whose unit price and own discount are fixed (a quotation being converted). */
export interface FixedPrice {
  unitPrice: string;
  discount: Discount | null;
  setSnapshot?: SetSnapshotItem[] | null;
  /** SERVICE: its name and GST choice as quoted. */
  service?: { name: string; taxable: boolean } | null;
  /**
   * "Edit order" (owner 2026-12-29, Q4): extra units of a line already sold keep its price and
   * discount, approved when it was sold: no limit check again for this line only.
   */
  approved?: boolean;
}

/** Set composition saved with a quotation, so later set edits cannot alter it on conversion. */
export interface SetSnapshotItem {
  setItemId: string;
  skuId: string;
  pieceName: string;
  quantity: number;
  priceInSet: string;
}

/**
 * Price a cart. `fixed` (quotations) replaces each line's unit price and discount by the quoted
 * ones; `skipLimitCheck` because a quotation's discounts were approved when it was made.
 */
export async function priceCart(
  db: Tx | PrismaClient,
  cart: Cart,
  viewer: Pick<AuthContext, 'userId' | 'permissions'>,
  now: Date,
  options: {
    /** Per line (by index); a line without one is priced normally. */
    fixed?: (FixedPrice | undefined)[];
    billDiscountAmount?: string;
    skipLimitCheck?: boolean;
    /** Units about to be freed in the same change (an order edit's pieces taken off). */
    alsoFree?: ReadonlyMap<string, number>;
  } = {},
): Promise<PricedCart> {
  const settings = await requireBusiness(db);
  const user = await db.user.findUniqueOrThrow({ where: { id: viewer.userId } });
  const rates = await db.taxRate.findMany({ where: { code: 'GST' } });
  const today = shopDate(now, settings.timeZone);
  const taxRatePct = taxRateOn(
    rates.map((r) => ({
      ratePct: r.ratePct.toString(),
      effectiveFrom: columnDay(r.effectiveFrom),
      effectiveTo: columnDay(r.effectiveTo),
    })),
    today,
  );
  const seeCost = viewer.permissions.has('SEE_COST_PROFIT');
  const discountLimit = viewer.permissions.has('DISCOUNT_WITHIN_LIMIT')
    ? user.discountLimitPct.toString()
    : '0';

  // Load what the lines refer to.
  const skuIds = cart.lines.flatMap((l) => (l.kind === 'ITEM' ? [l.skuId] : []));
  const variantIds = cart.lines.flatMap((l) => (l.kind === 'SET' ? [l.variantId] : []));
  const setVariants = variantIds.length
    ? await db.variant.findMany({
        where: { id: { in: variantIds } },
        include: {
          product: {
            include: {
              setItems: { orderBy: { sortOrder: 'asc' }, include: { item: true, skus: true } },
            },
          },
        },
      })
    : [];
  const serviceIds = cart.lines.flatMap((l) => (l.kind === 'SERVICE' ? [l.serviceId] : []));
  const services = serviceIds.length
    ? await db.service.findMany({ where: { id: { in: serviceIds } } })
    : [];
  const fixedSnapshotSkuIds =
    options.fixed?.flatMap((fixed) => fixed?.setSnapshot?.map((item) => item.skuId) ?? []) ?? [];
  const pieceSkuIds = setVariants
    .flatMap((v) =>
      v.product.setItems.flatMap((i) =>
        i.skus.filter((x) => x.variantId === v.id).map((x) => x.skuId),
      ),
    )
    .concat(fixedSnapshotSkuIds);
  const skus = await db.sku.findMany({
    where: { id: { in: [...skuIds, ...pieceSkuIds] } },
    include: { product: true, variant: true, piece: true },
  });
  const skuById = new Map(skus.map((s) => [s.id, s]));
  const allSkuIds = [...skuById.keys()];
  const stock = allSkuIds.length
    ? await db.$queryRaw<{ skuId: string; onHand: number }[]>`
        SELECT "skuId", coalesce(sum("onHand"), 0)::int AS "onHand" FROM "StockLevel"
        WHERE "skuId" = ANY(${allSkuIds}::uuid[]) GROUP BY "skuId"`
    : [];
  const reserved = allSkuIds.length
    ? await db.stockReservation.groupBy({
        by: ['skuId'],
        where: { skuId: { in: allSkuIds }, status: 'ACTIVE' },
        _sum: { quantity: true },
      })
    : [];
  const onHandOf = new Map(stock.map((s) => [s.skuId, s.onHand]));
  const reservedOf = new Map(reserved.map((r) => [r.skuId, r._sum.quantity ?? 0]));
  const availableOf = (skuId: string) =>
    (onHandOf.get(skuId) ?? 0) - (reservedOf.get(skuId) ?? 0) + (options.alsoFree?.get(skuId) ?? 0);

  // ── Each line: unit price, pieces, cost ─────────────────────────────────
  interface Draft {
    line: CartLine;
    description: string;
    detail: string;
    productId: string | null;
    variantId: string | null;
    service?: { id: string; note: string | null; taxable: boolean };
    priceRule: PricedLine['priceRule'];
    priceNote: string | null;
    setDiscountKept?: string | null;
    unitPrice: string;
    discount: Discount | null;
    components: Omit<PricedComponent, 'allocatedAmount'>[];
    cost: string;
  }
  const drafts: Draft[] = cart.lines.map((line, index) => {
    const fixed = options.fixed?.[index];
    if (line.kind === 'ITEM') {
      const sku = skuById.get(line.skuId);
      if (!sku) throw fail('NOT_FOUND', 'One of the items does not exist any more.');
      const label = sku.product.name;
      if (!sku.isActive || !sku.product.isActive || !sku.variant.isActive)
        throw fail('NOT_FOR_SALE', `${label} (${sku.variant.name}) is not for sale any more.`);
      return {
        line,
        description: label,
        detail: `${sku.variant.name} · ${sku.code}`,
        productId: sku.productId,
        variantId: sku.variantId,
        priceRule: null,
        priceNote: null,
        unitPrice: fixed?.unitPrice ?? sku.price.toFixed(2),
        discount: fixed ? fixed.discount : (line.discount ?? null),
        components: [
          {
            skuId: sku.id,
            code: sku.code,
            pieceName: sku.product.name,
            quantity: line.quantity,
            individualPrice: sku.price.toFixed(2),
            unitCost: sku.avgCost.toFixed(4),
          },
        ],
        cost: money(sku.avgCost.toString()).times(line.quantity).toFixed(4),
      };
    }
    if (line.kind === 'SERVICE') {
      const service = services.find((s) => s.id === line.serviceId);
      if (!service) throw fail('NOT_FOUND', 'One of the services does not exist any more.');
      if (!service.isActive && !fixed)
        throw fail('NOT_FOR_SALE', `${service.name} is not offered any more.`);
      const unitPrice = money(fixed?.unitPrice ?? line.price);
      if (unitPrice.isNegative() && !service.allowNegative)
        throw fail('NEGATIVE_PRICE', `${service.name}: the price cannot be below $0.`);
      const taxable = fixed?.service?.taxable ?? service.isTaxable;
      return {
        line,
        description: fixed?.service?.name ?? service.name,
        detail: [line.note, taxable ? null : 'No GST'].filter(Boolean).join(' · '),
        productId: null,
        variantId: null,
        service: { id: service.id, note: line.note, taxable },
        priceRule: null,
        priceNote: null,
        unitPrice: unitPrice.toFixed(2),
        discount: null,
        components: [],
        cost: '0',
      };
    }
    const variant = setVariants.find((v) => v.id === line.variantId);
    const product = variant?.product;
    if (!variant || !product || product.sellAs !== 'SET')
      throw fail('NOT_FOUND', 'One of the sets does not exist any more.');
    if (!variant.isActive || !product.isActive || variant.setPrice === null)
      throw fail('NOT_FOR_SALE', `${product.name} (${variant.name}) is not for sale any more.`);
    if (fixed?.setSnapshot) {
      const removed = new Set(line.removedSetItemIds);
      const snapshotIds = new Set(fixed.setSnapshot.map((item) => item.setItemId));
      for (const id of removed)
        if (!snapshotIds.has(id))
          throw fail('BAD_PIECE', 'A removed piece is not part of the quoted set.');
      // Part of a piece (3 of 4 chairs) may be on an estimate too (client 2026-12-12).
      const fewer = new Map(line.setItemQuantities.map((q) => [q.setItemId, q.quantity]));
      for (const [id, quantity] of fewer) {
        const item = fixed.setSnapshot.find((x) => x.setItemId === id);
        if (!item || quantity > item.quantity)
          throw fail('BAD_PIECE', 'A piece is not part of the quoted set.');
      }
      const takenOf = (item: SetSnapshotItem) =>
        removed.has(item.setItemId) ? 0 : (fewer.get(item.setItemId) ?? item.quantity);
      const changed = fixed.setSnapshot.some((item) => takenOf(item) < item.quantity);
      if (changed) {
        if (!product.allowPieceRemoval)
          throw fail(
            'PIECE_REMOVAL_NOT_ALLOWED',
            `${product.name} is sold complete only: pieces cannot be left out.`,
          );
        if (!viewer.permissions.has('SET_PIECE_REMOVE'))
          throw new AppError(
            'FORBIDDEN',
            'You may not remove pieces from a set.',
            HttpStatus.FORBIDDEN,
          );
      }
      const snapshotParts = fixed.setSnapshot
        .filter((item) => !removed.has(item.setItemId))
        .map((item) => ({ item, sku: skuById.get(item.skuId), taken: takenOf(item) }));
      if (snapshotParts.some((p) => !p.sku))
        throw fail(
          'NOT_FOR_SALE',
          `${product.name} cannot be sold because a quoted piece is gone.`,
        );
      if (snapshotParts.every((p) => p.taken === 0))
        throw fail('NO_PIECES_TAKEN', 'Choose at least one piece of the set.');
      const parts = snapshotParts as {
        item: SetSnapshotItem;
        sku: (typeof skus)[number];
        taken: number;
      }[];
      for (const p of parts)
        if (!p.sku.isActive || !p.sku.variant.isActive || !p.sku.product.isActive)
          throw fail(
            'NOT_FOR_SALE',
            `${p.item.pieceName} is no longer for sale, so ${product.name} cannot be sold.`,
          );
      const taken = parts.filter((p) => p.taken > 0);
      const without = fixed.setSnapshot
        .filter((item) => takenOf(item) === 0)
        .map((item) => item.pieceName);
      const partial = parts
        .filter((p) => p.taken > 0 && p.taken < p.item.quantity)
        .map((p) => `${p.taken} of ${p.item.quantity} ${p.item.pieceName}`);
      return {
        line,
        description: product.name,
        detail: `${variant.name} · ${
          [...partial, ...(without.length ? [`without ${without.join(', ')}`] : [])].join(', ') ||
          `Set: ${taken.map((p) => (p.taken > 1 ? `${p.taken} × ${p.item.pieceName}` : p.item.pieceName)).join(' + ')}`
        }`,
        productId: product.id,
        variantId: variant.id,
        priceRule: changed ? product.pieceRemovalRule : null,
        priceNote: changed ? 'Pieces left out: quoted set composition.' : null,
        unitPrice: fixed.unitPrice,
        discount: fixed.discount,
        components: taken.map((p) => ({
          skuId: p.sku.id,
          code: p.sku.code,
          pieceName: p.item.pieceName,
          quantity: p.taken * line.quantity,
          individualPrice: p.item.priceInSet,
          unitCost: p.sku.avgCost.toFixed(4),
        })),
        cost: sum(
          taken.map((p) => money(p.sku.avgCost.toString()).times(p.taken * line.quantity)),
        ).toFixed(4),
      };
    }
    const items = product.setItems;
    const removed = new Set(line.removedSetItemIds);
    for (const id of removed)
      if (!items.some((i) => i.id === id))
        throw fail('BAD_PIECE', 'A removed piece is not part of this set.');
    const fewer = new Map(line.setItemQuantities.map((q) => [q.setItemId, q.quantity]));
    for (const [id, quantity] of fewer) {
      const item = items.find((x) => x.id === id);
      if (!item) throw fail('BAD_PIECE', 'A piece is not part of this set.');
      if (quantity > item.quantity)
        throw fail(
          'BAD_PIECE',
          `${product.name} has ${item.quantity} × ${item.item.name}: the customer cannot take more.`,
        );
    }
    /** Units of an item taken per set: all, fewer (3 of 4 chairs), or none (removed). */
    const takenOf = (id: string, quantity: number) =>
      removed.has(id) ? 0 : (fewer.get(id) ?? quantity);
    const changed = items.some((i) => takenOf(i.id, i.quantity) < i.quantity);
    if (changed) {
      if (!product.allowPieceRemoval)
        throw fail(
          'PIECE_REMOVAL_NOT_ALLOWED',
          `${product.name} is sold complete only: pieces cannot be left out.`,
        );
      if (!viewer.permissions.has('SET_PIECE_REMOVE'))
        throw new AppError(
          'FORBIDDEN',
          'You may not remove pieces from a set.',
          HttpStatus.FORBIDDEN,
        );
    }
    const parts = items.map((item) => {
      const link = item.skus.find((x) => x.variantId === variant.id);
      const sku = link ? skuById.get(link.skuId) : undefined;
      if (!link || !sku)
        throw fail('NOT_FOR_SALE', `${product.name} (${variant.name}) has no ${item.item.name}.`);
      if (!sku.isActive || !sku.variant.isActive || !sku.product.isActive)
        throw fail(
          'NOT_FOR_SALE',
          `${item.item.name} (${sku.variant.name}) is not for sale any more, so ${product.name} cannot be sold.`,
        );
      return {
        item,
        sku,
        priceInSet: link.priceInSet.toFixed(2),
        taken: takenOf(item.id, item.quantity),
      };
    });
    if (parts.every((p) => p.taken === 0))
      throw fail('NO_PIECES_TAKEN', 'Choose at least one piece of the set.');
    const S = variant.setPrice.toFixed(2);
    const unitPrice = setPrice({
      setPrice: S,
      pieces: parts.map((p) => ({
        individualPrice: p.priceInSet,
        quantity: p.item.quantity,
        takenQuantity: p.taken,
      })),
      rule: product.pieceRemovalRule,
    }).toFixed(2);
    const taken = parts.filter((p) => p.taken > 0);
    const without = parts.filter((p) => p.taken === 0).map((p) => p.item.item.name);
    const partial = parts
      .filter((p) => p.taken > 0 && p.taken < p.item.quantity)
      .map((p) => `${p.taken} of ${p.item.quantity} ${p.item.item.name}`);
    const F = sum(parts.map((p) => money(p.priceInSet).times(p.item.quantity)));
    const setDiscount = F.minus(S);
    const priceNote = !changed
      ? null
      : product.pieceRemovalRule === 'INDIVIDUAL_PRICES'
        ? setDiscount.greaterThan(0)
          ? `Pieces left out: the set discount ($${setDiscount.toFixed(2)}) no longer applies; each piece keeps its own discount.`
          : 'Pieces left out: each piece at its price in the set.'
        : 'Pieces left out: the set discount is shared by the pieces taken.';
    return {
      line,
      description: product.name,
      detail: `${variant.name} · ${
        [...partial, ...(without.length ? [`without ${without.join(', ')}`] : [])].join(', ') ||
        `Set: ${taken.map((p) => (p.taken > 1 ? `${p.taken} × ${p.item.item.name}` : p.item.item.name)).join(' + ')}`
      }`,
      productId: product.id,
      variantId: variant.id,
      priceRule: changed ? product.pieceRemovalRule : null,
      priceNote,
      setDiscountKept: keptDiscount(changed, product.pieceRemovalRule, taken, unitPrice),
      unitPrice: fixed?.unitPrice ?? unitPrice,
      discount: fixed ? fixed.discount : (line.discount ?? null),
      components: taken.map((p) => ({
        skuId: p.sku.id,
        code: p.sku.code,
        pieceName: p.item.item.name,
        quantity: p.taken * line.quantity,
        individualPrice: p.priceInSet,
        unitCost: p.sku.avgCost.toFixed(4),
      })),
      cost: sum(
        taken.map((p) => money(p.sku.avgCost.toString()).times(p.taken * line.quantity)),
      ).toFixed(4),
    };
  });

  // ── §1 line amounts, §2 bill discount ────────────────────────────────────
  const amounts = drafts.map((d) => {
    if (!d.service)
      return lineAmounts({
        quantity: d.line.quantity,
        unitPrice: d.unitPrice,
        discount: d.discount,
      });
    const amount = serviceAmount(d.line.quantity, d.unitPrice);
    return { lineGross: amount, discountAmount: round2('0'), lineTotal: amount };
  });
  // Services (§20) take no discount: a bill discount is for the products only.
  const productIndexes = drafts.flatMap((d, i) => (d.service ? [] : [i]));
  const serviceAmounts = drafts.flatMap((d, i) =>
    d.service ? [{ amount: amounts[i]!.lineTotal, taxable: d.service.taxable }] : [],
  );
  const afterOwn = productIndexes.map((i) => amounts[i]!.lineTotal);
  let billDiscountAmount = round2('0');
  if (options.billDiscountAmount !== undefined) {
    billDiscountAmount = round2(options.billDiscountAmount);
  } else if (cart.billDiscount) {
    const base = sum(afterOwn);
    billDiscountAmount =
      cart.billDiscount.type === 'PERCENT'
        ? percentOf(base, cart.billDiscount.value)
        : round2(cart.billDiscount.value);
  }
  if (!productIndexes.length && cart.billDiscount && money(cart.billDiscount.value).greaterThan(0))
    throw fail('NO_PRODUCTS', 'A bill discount is for products: add one, or remove the discount.');
  /** Product shares back on every line of the cart (0 for services). */
  const perLine = (values: ReturnType<typeof spreadBillDiscount>) =>
    drafts.map((_, i) => {
      const k = productIndexes.indexOf(i);
      return k < 0 ? round2('0') : values[k]!;
    });
  const shares = perLine(
    productIndexes.length ? spreadBillDiscount(afterOwn, billDiscountAmount) : [],
  );
  // §20: a price taken off lowers what each product's pieces are worth (refunds, lowest price).
  const takenOff = perLine(
    priceReductionShares(
      productIndexes.map((i) => amounts[i]!.lineTotal.minus(shares[i]!)),
      serviceAmounts,
    ),
  );

  // ── §3 totals and GST ────────────────────────────────────────────────────
  const totals = documentTotals({
    lines: productIndexes.map((i) => ({
      lineGross: amounts[i]!.lineGross,
      discountAmount: amounts[i]!.discountAmount.plus(shares[i]!),
    })),
    services: serviceAmounts,
    deliveryCharge: cart.deliveryCharge,
    taxRatePct,
  });

  // Units of each SKU the whole sale needs (a SKU can be on several lines).
  const need = new Map<string, number>();
  for (const d of drafts)
    for (const c of d.components) need.set(c.skuId, (need.get(c.skuId) ?? 0) + c.quantity);

  const problems: string[] = [];
  const lines: PricedLine[] = drafts.map((d, index) => {
    const a = amounts[index]!;
    const share = shares[index]!;
    const discountAmount = a.discountAmount.plus(share);
    const lineTotal = a.lineGross.minus(discountAmount);
    // §6: share the line between its pieces.
    const allocation = d.service
      ? []
      : allocateSetLine(
          lineTotal.minus(takenOff[index]!),
          d.components.map((c) => ({ individualPrice: c.individualPrice, quantity: c.quantity })),
        );
    const skipCheck = !!options.skipLimitCheck || !!options.fixed?.[index]?.approved;
    const priceCheck = (totalDiscount: typeof discountAmount) =>
      checkLinePrice({
        lineGross: a.lineGross,
        totalDiscount,
        cost: round2(d.cost),
        minProfitPct: settings.minProfitPct.toString(),
        belowFloorAction: settings.belowFloorAction,
        discountLimitPct: skipCheck ? '100' : discountLimit,
      });
    // The lowest allowed price also counts a price taken off (§20); the person's own discount
    // limit is about discounts only (a price taken off needs APPROVE_DISCOUNT instead).
    const checked = !d.service && a.lineGross.greaterThan(0);
    const check = checked ? priceCheck(discountAmount.plus(takenOff[index]!)) : null;
    const overLimit = checked && priceCheck(discountAmount).reasons.includes('OVER_DISCOUNT_LIMIT');
    const found: PriceReason[] = [
      ...(check?.reasons.includes('BELOW_PROFIT_FLOOR') ? (['BELOW_PROFIT_FLOOR'] as const) : []),
      ...(overLimit ? (['OVER_DISCOUNT_LIMIT'] as const) : []),
      ...(d.service && lineTotal.isNegative() && !viewer.permissions.has('APPROVE_DISCOUNT')
        ? (['PRICE_TAKEN_OFF'] as const)
        : []),
    ];
    // A valid quotation's prices were approved when it was made: no PIN again when converting.
    const reasons = skipCheck ? [] : found;
    const result: PricedLine['check']['result'] =
      // … and "Block" does not stop a price guaranteed on an accepted estimate (cost rose since).
      check?.result === 'blocked' && !skipCheck ? 'blocked' : reasons.length ? 'needsPin' : 'ok';
    if (result === 'blocked')
      problems.push(
        `${d.description}: below the lowest allowed price (${check!.lowestAllowedPrice.toFixed(2)}).`,
      );
    // Availability: per piece, units free after everything else on this sale.
    const perPiece = d.components.map((c) => ({
      c,
      free: availableOf(c.skuId),
      needed: need.get(c.skuId) ?? 0,
    }));
    const enoughStock = perPiece.every((p) => p.free >= p.needed);
    if (!enoughStock) {
      const short = perPiece.find((p) => p.free < p.needed)!;
      problems.push(
        `${d.description} (${d.detail.split(' · ')[0]}): only ${Math.max(0, short.free)} ${short.c.pieceName} available, ${short.needed} needed.`,
      );
    }
    const available = d.service
      ? 1000 // a service never runs out
      : Math.max(
          0,
          Math.min(
            ...d.components.map((c) =>
              Math.floor(availableOf(c.skuId) / (c.quantity / d.line.quantity)),
            ),
          ),
        );
    const profit = lineTotal.minus(round2(d.cost));
    return {
      index,
      kind: d.line.kind,
      description: d.description,
      detail: d.detail,
      productId: d.productId,
      variantId: d.variantId,
      ...(d.service ? { service: d.service } : {}),
      removedSetItemIds: d.line.kind === 'SET' ? d.line.removedSetItemIds : [],
      priceRule: d.priceRule,
      priceNote: d.priceNote,
      setDiscountKept: d.setDiscountKept ?? null,
      note: d.line.note ?? null,
      quantity: d.line.quantity,
      unitPrice: money(d.unitPrice).toFixed(2),
      lineGross: a.lineGross.toFixed(2),
      discount: d.discount,
      discountAmount: discountAmount.toFixed(2),
      billShare: share.toFixed(2),
      lineTotal: lineTotal.toFixed(2),
      fulfilment: d.line.fulfilment,
      components: d.components.map((c, i) => ({
        ...c,
        allocatedAmount: allocation[i]!.toFixed(2),
      })),
      available,
      enoughStock,
      check: { result, reasons },
      ...(seeCost
        ? {
            owner: {
              cost: round2(d.cost).toFixed(2),
              profit: profit.toFixed(2),
              marginPct: lineTotal.greaterThan(0)
                ? round2(profit.dividedBy(lineTotal).times(100)).toFixed(1)
                : null,
              lowestAllowedPrice: check ? check.lowestAllowedPrice.toFixed(2) : '0.00',
            },
          }
        : {}),
    };
  });

  const itemsNet = sum(lines.map((l) => l.lineTotal));
  const profit = sum(lines.map((l) => money(l.lineTotal).minus(round2(drafts[l.index]!.cost))));
  const priceKey = createHash('sha256')
    .update(
      JSON.stringify({
        c: cart.customerId ?? null,
        l: lines.map((l) => [
          l.kind,
          l.components.map((c) => [c.skuId, c.quantity]),
          l.unitPrice,
          l.discountAmount,
          ...(l.service ? [l.service.id, l.quantity, l.service.taxable] : []),
        ]),
        d: totals.deliveryCharge.toFixed(2),
      }),
    )
    .digest('hex')
    .slice(0, 32);

  return {
    customerId: cart.customerId ?? null,
    lines,
    billDiscountAmount: billDiscountAmount.toFixed(2),
    totals: {
      itemsTotal: totals.itemsTotal.toFixed(2),
      discountTotal: totals.discountTotal.toFixed(2),
      deliveryCharge: totals.deliveryCharge.toFixed(2),
      subtotal: totals.subtotal.toFixed(2),
      taxableBase: totals.taxableBase.toFixed(2),
      taxRatePct: taxRatePct.toFixed(4),
      taxTotal: totals.taxTotal.toFixed(2),
      total: totals.total.toFixed(2),
    },
    needsApproval: lines.some((l) => l.check.result === 'needsPin'),
    ownerApprovalOnly:
      settings.belowFloorApprover === 'OWNER_ONLY' &&
      lines.some(
        (l) => l.check.result === 'needsPin' && l.check.reasons.includes('BELOW_PROFIT_FLOOR'),
      ),
    problems,
    priceKey,
    ...(seeCost
      ? {
          owner: {
            profit: round2(profit).toFixed(2),
            marginPct: itemsNet.greaterThan(0)
              ? round2(profit.dividedBy(itemsNet).times(100)).toFixed(1)
              : null,
            minProfitPct: settings.minProfitPct.toFixed(0),
          },
        }
      : {}),
  };
}

/** Display only (client 2026-12-28): the set discount still given when pieces are left out. */
function keptDiscount(
  changed: boolean,
  rule: 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES',
  taken: readonly { priceInSet: string; taken: number }[],
  unitPrice: string,
): string | null {
  if (!changed || rule !== 'KEEP_SET_DISCOUNT') return null;
  const own = sum(taken.map((p) => money(p.priceInSet).times(p.taken)));
  const kept = own.minus(unitPrice);
  return kept.greaterThan(0) ? kept.toFixed(2) : null;
}
