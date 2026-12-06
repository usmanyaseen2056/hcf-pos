/**
 * The price of a sale (cart), worked out on the server with packages/core, exactly the same way for
 * the sale screen (POST /sales/price) and for the invoice itself (POST /sales):
 *   §1 line amounts → §2 bill discount spread → §3 totals and GST → §5 set price when pieces are
 *   removed → §6 allocation of each line to its pieces → §9 profit floor and discount limit.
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
  round2,
  setPrice,
  spreadBillDiscount,
  sum,
  taxRateOn,
  type Discount,
  type PriceCheckReason,
} from '@hcf/core';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { DEFAULT_TIME_ZONE, shopDate } from '../common/shop-time.js';
import type { Tx } from '../db/transaction.js';
import type { PrismaClient } from '../generated/prisma/client.js';

const moneyText = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Use an amount like 49 or 49.00');
const DiscountSchema = z
  .object({ type: z.enum(['PERCENT', 'AMOUNT']), value: moneyText })
  .nullish()
  .transform((d) => (d && money(d.value).greaterThan(0) ? d : null));
const qty = z.number().int().min(1).max(1000);
const fulfilment = z.enum(['DELIVERY', 'PICKUP']).default('PICKUP');

export const CartLineSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('ITEM'),
    skuId: z.uuid(),
    quantity: qty,
    discount: DiscountSchema,
    fulfilment,
  }),
  z.object({
    kind: z.literal('SET'),
    setSizeId: z.uuid(),
    variantId: z.uuid(),
    /** Pieces the customer does not want (whole pieces, all their units). */
    removedPieceIds: z.array(z.uuid()).max(30).default([]),
    /**
     * Pieces the customer takes fewer of (e.g. 3 of the set's 4 chairs): units taken per set.
     * Pieces not listed are taken in full (or not at all when in removedPieceIds).
     */
    pieceQuantities: z
      .array(z.object({ pieceId: z.uuid(), quantity: z.number().int().min(0).max(1000) }))
      .max(30)
      .default([]),
    quantity: qty,
    discount: DiscountSchema,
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

export interface PricedLine {
  index: number;
  kind: 'ITEM' | 'SET';
  description: string;
  /** "Grey · MIL-3-GRY" / "Grey · Set: Loveseat + Chair". */
  detail: string;
  productId: string;
  variantId: string;
  setSizeId: string | null;
  removedPieceIds: string[];
  priceRule: 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES' | null;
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
  check: { result: 'ok' | 'needsPin' | 'blocked'; reasons: PriceCheckReason[] };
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
  options: { fixed?: FixedPrice[]; billDiscountAmount?: string; skipLimitCheck?: boolean } = {},
): Promise<PricedCart> {
  const settings = await db.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
  const user = await db.user.findUniqueOrThrow({ where: { id: viewer.userId } });
  const rates = await db.taxRate.findMany({ where: { code: 'GST' } });
  const today = shopDate(now, settings.timeZone || DEFAULT_TIME_ZONE);
  const taxRatePct = taxRateOn(
    rates.map((r) => ({
      ratePct: r.ratePct.toString(),
      effectiveFrom: r.effectiveFrom.toISOString().slice(0, 10),
      effectiveTo: r.effectiveTo?.toISOString().slice(0, 10) ?? null,
    })),
    today,
  );
  const seeCost = viewer.permissions.has('SEE_COST_PROFIT');
  const discountLimit = viewer.permissions.has('DISCOUNT_WITHIN_LIMIT')
    ? user.discountLimitPct.toString()
    : '0';

  // Load what the lines refer to.
  const skuIds = cart.lines.flatMap((l) => (l.kind === 'ITEM' ? [l.skuId] : []));
  const sizeIds = cart.lines.flatMap((l) => (l.kind === 'SET' ? [l.setSizeId] : []));
  const sizes = await db.setSize.findMany({
    where: { id: { in: sizeIds } },
    include: {
      components: { include: { piece: true } },
      product: { include: { pieces: true } },
    },
  });
  const variantIds = cart.lines.flatMap((l) => (l.kind === 'SET' ? [l.variantId] : []));
  const setSkus = variantIds.length
    ? await db.sku.findMany({ where: { variantId: { in: variantIds } } })
    : [];
  const skus = await db.sku.findMany({
    where: { id: { in: [...skuIds, ...setSkus.map((s) => s.id)] } },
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
  const availableOf = (skuId: string) => (onHandOf.get(skuId) ?? 0) - (reservedOf.get(skuId) ?? 0);

  // ── Each line: unit price, pieces, cost ─────────────────────────────────
  interface Draft {
    line: CartLine;
    description: string;
    detail: string;
    productId: string;
    variantId: string;
    setSizeId: string | null;
    priceRule: PricedLine['priceRule'];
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
      const label = `${sku.product.name}${sku.product.sellAs === 'SET' ? ` — ${sku.piece.name}` : ''}`;
      if (!sku.isActive || !sku.product.isActive || !sku.variant.isActive)
        throw fail('NOT_FOR_SALE', `${label} (${sku.variant.name}) is not for sale any more.`);
      if (sku.product.sellAs === 'SET' && !sku.piece.sellSeparately)
        throw fail('NOT_FOR_SALE', `${label} is only sold as part of the set.`);
      return {
        line,
        description: label,
        detail: `${sku.variant.name} · ${sku.code}`,
        productId: sku.productId,
        variantId: sku.variantId,
        setSizeId: null,
        priceRule: null,
        unitPrice: fixed?.unitPrice ?? sku.price.toFixed(2),
        discount: fixed ? fixed.discount : (line.discount ?? null),
        components: [
          {
            skuId: sku.id,
            code: sku.code,
            pieceName: sku.product.sellAs === 'SET' ? sku.piece.name : sku.product.name,
            quantity: line.quantity,
            individualPrice: sku.price.toFixed(2),
            unitCost: sku.avgCost.toFixed(4),
          },
        ],
        cost: money(sku.avgCost.toString()).times(line.quantity).toFixed(4),
      };
    }
    const size = sizes.find((s) => s.id === line.setSizeId);
    if (!size) throw fail('NOT_FOUND', 'One of the sets does not exist any more.');
    const product = size.product;
    if (!size.isActive || !product.isActive)
      throw fail('NOT_FOR_SALE', `${product.name} (${size.name}) is not for sale any more.`);
    const removed = new Set(line.removedPieceIds);
    for (const id of removed)
      if (!size.components.some((c) => c.pieceId === id))
        throw fail('BAD_PIECE', 'A removed piece is not part of this set.');
    const fewer = new Map(line.pieceQuantities.map((q) => [q.pieceId, q.quantity]));
    for (const [id, quantity] of fewer) {
      const c = size.components.find((x) => x.pieceId === id);
      if (!c) throw fail('BAD_PIECE', 'A piece is not part of this set.');
      if (quantity > c.quantity)
        throw fail(
          'BAD_PIECE',
          `${product.name} has ${c.quantity} ${c.piece.name}: the customer cannot take more.`,
        );
    }
    /** Units of a piece taken per set: all, fewer (3 of 4 chairs), or none (removed). */
    const takenOf = (pieceId: string, quantity: number) =>
      removed.has(pieceId) ? 0 : (fewer.get(pieceId) ?? quantity);
    const changed = size.components.some((c) => takenOf(c.pieceId, c.quantity) < c.quantity);
    if (changed) {
      if (!product.allowPieceRemoval)
        throw fail('PIECE_REMOVAL_NOT_ALLOWED', `Pieces cannot be removed from ${product.name}.`);
      if (!viewer.permissions.has('SET_PIECE_REMOVE'))
        throw new AppError(
          'FORBIDDEN',
          'You may not remove pieces from a set.',
          HttpStatus.FORBIDDEN,
        );
    }
    const parts = size.components.map((c) => {
      const sku = setSkus.find((s) => s.variantId === line.variantId && s.pieceId === c.pieceId);
      const full = sku ? skuById.get(sku.id) : undefined;
      if (!full || full.productId !== product.id)
        throw fail('NOT_FOR_SALE', `${product.name}: this colour has no ${c.piece.name}.`);
      if (!full.isActive || !full.variant.isActive)
        throw fail(
          'NOT_FOR_SALE',
          `${product.name} (${full.variant.name}) is not for sale any more.`,
        );
      return { c, sku: full, taken: takenOf(c.pieceId, c.quantity) };
    });
    if (parts.every((p) => p.taken === 0))
      throw fail('NO_PIECES_TAKEN', 'Choose at least one piece of the set.');
    const unitPrice = setPrice({
      setPrice: size.price.toFixed(2),
      pieces: parts.map((p) => ({
        individualPrice: p.sku.price.toFixed(2),
        quantity: p.c.quantity,
        takenQuantity: p.taken,
      })),
      rule: product.pieceRemovalRule,
    }).toFixed(2);
    const taken = parts.filter((p) => p.taken > 0);
    const colour = parts[0]!.sku.variant.name;
    const without = parts.filter((p) => p.taken === 0).map((p) => p.c.piece.name);
    const partial = parts
      .filter((p) => p.taken > 0 && p.taken < p.c.quantity)
      .map((p) => `${p.taken} of ${p.c.quantity} ${p.c.piece.name}`);
    return {
      line,
      description: `${product.name}${size.name !== 'Full set' ? ` (${size.name})` : ''}`,
      detail: `${colour} · ${
        [...partial, ...(without.length ? [`without ${without.join(', ')}`] : [])].join(', ') ||
        `Set: ${taken.map((p) => p.c.piece.name).join(' + ')}`
      }`,
      productId: product.id,
      variantId: line.variantId,
      setSizeId: size.id,
      priceRule: changed ? product.pieceRemovalRule : null,
      unitPrice: fixed?.unitPrice ?? unitPrice,
      discount: fixed ? fixed.discount : (line.discount ?? null),
      components: taken.map((p) => ({
        skuId: p.sku.id,
        code: p.sku.code,
        pieceName: p.c.piece.name,
        quantity: p.taken * line.quantity,
        individualPrice: p.sku.price.toFixed(2),
        unitCost: p.sku.avgCost.toFixed(4),
      })),
      cost: sum(
        taken.map((p) => money(p.sku.avgCost.toString()).times(p.taken * line.quantity)),
      ).toFixed(4),
    };
  });

  // ── §1 line amounts, §2 bill discount ────────────────────────────────────
  const amounts = drafts.map((d) =>
    lineAmounts({ quantity: d.line.quantity, unitPrice: d.unitPrice, discount: d.discount }),
  );
  const afterOwn = amounts.map((a) => a.lineTotal);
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
  const shares = spreadBillDiscount(afterOwn, billDiscountAmount);

  // ── §3 totals and GST ────────────────────────────────────────────────────
  const totals = documentTotals({
    lines: amounts.map((a, i) => ({
      lineGross: a.lineGross,
      discountAmount: a.discountAmount.plus(shares[i]!),
    })),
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
    const allocation = allocateSetLine(
      lineTotal,
      d.components.map((c) => ({ individualPrice: c.individualPrice, quantity: c.quantity })),
    );
    const check = a.lineGross.greaterThan(0)
      ? checkLinePrice({
          lineGross: a.lineGross,
          totalDiscount: discountAmount,
          cost: round2(d.cost),
          minProfitPct: settings.minProfitPct.toString(),
          belowFloorAction: settings.belowFloorAction,
          discountLimitPct: options.skipLimitCheck ? '100' : discountLimit,
        })
      : null;
    // A valid quotation's prices were approved when it was made: no PIN again when converting.
    const reasons = options.skipLimitCheck ? [] : (check?.reasons ?? []);
    const result: PricedLine['check']['result'] =
      check?.result === 'blocked' ? 'blocked' : reasons.length ? 'needsPin' : 'ok';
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
    const available = Math.max(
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
      setSizeId: d.setSizeId,
      removedPieceIds: d.line.kind === 'SET' ? d.line.removedPieceIds : [],
      priceRule: d.priceRule,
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

  const productsTotal = sum(lines.map((l) => l.lineTotal));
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
            marginPct: productsTotal.greaterThan(0)
              ? round2(profit.dividedBy(productsTotal).times(100)).toFixed(1)
              : null,
            minProfitPct: settings.minProfitPct.toFixed(0),
          },
        }
      : {}),
  };
}
