/**
 * Products with their stock, for the Inventory list and the stock report.
 * Available = Showroom + Warehouse − Reserved; sets are counted from their pieces (calculations §11).
 * A set is built from single items (calculations §18): it has no SKUs or stock of its own, so its
 * row lists its pieces (the items' SKUs) apart from `skus` and nothing is counted twice.
 */
import {
  availableQuantity,
  lineAmounts,
  money,
  round2,
  setAvailableQuantity,
  sum,
} from '@hcf/core';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import type { Tx } from '../db/transaction.js';

/** A set (colour version) that uses a SKU, and how many units of it one set needs. */
export interface SkuInSet {
  setId: string;
  /** The set's colour version (its Inventory row). */
  variantId: string;
  set: string;
  variant: string;
  quantity: number;
}

export interface SkuStock {
  skuId: string;
  code: string;
  piece: string;
  pieceId: string;
  price: string;
  avgCost: string;
  lowStockLevel: number;
  /** "Re-stock to"; 0 = not set. */
  restockLevel: number;
  /** The most of this SKU any active set needs (Re-stock keeps at least that many); 0 = none. */
  setNeed: number;
  /** The active sets this SKU is a piece of. */
  inSets: SkuInSet[];
  isActive: boolean;
  /** Units for sale at each location (damaged units are kept apart, never for sale). */
  showroom: number;
  warehouse: number;
  /** Damaged units at each location: physically there, not for sale. */
  showroomDamaged: number;
  warehouseDamaged: number;
  damaged: number;
  reserved: number;
  available: number;
  state: StockState;
}

export type StockState = 'ok' | 'low' | 'out';

/** One piece of a set row: the item, its SKU in this colour version and its stock. */
export interface SetPieceStock {
  setItemId: string;
  itemId: string;
  /** The item's name, e.g. "Aria Dining Chair". */
  name: string;
  skuId: string;
  code: string;
  /** The item's colour, e.g. "Beige". */
  variant: string;
  /** Units in one set. */
  quantity: number;
  /** One unit's price in the set when it was saved (normal price − piece discount). */
  priceInSet: string;
  /** The item's normal price now. */
  price: string;
  avgCost: string;
  lowStockLevel: number;
  isActive: boolean;
  /** The item is sold only in its sets ("Also sell on its own" off): listed here, not on its own. */
  onlyInSet: boolean;
  showroom: number;
  warehouse: number;
  showroomDamaged: number;
  warehouseDamaged: number;
  damaged: number;
  reserved: number;
  available: number;
  state: StockState;
}

export interface InventoryRow {
  productId: string;
  variantId: string;
  product: string;
  variant: string;
  category: string;
  supplier: string | null;
  /** The product photo, for the thumbnail (GET /products/:id/photo). */
  hasPhoto: boolean;
  sellAs: 'SINGLE' | 'SET';
  /** "Set: bed + 4 chairs". */
  contents: string | null;
  productActive: boolean;
  active: boolean;
  /**
   * Single items with "Also sell on its own" off that an active set uses (owner 2026-12-22): the
   * sale screen shows them only by exact name or SKU, and Inventory lists them under the set.
   */
  onlyInSet: boolean;
  /** Single items: the item's SKU. Sets: none (their pieces are in `pieces`). */
  skus: SkuStock[];
  /** Sets only: the pieces of this colour version. */
  pieces: SetPieceStock[];
  /** Single item: that SKU's numbers. Set: complete sets. */
  showroom: number;
  warehouse: number;
  reserved: number;
  available: number;
  damaged: number;
  state: StockState;
  /** Single: the item's price. Set: the set price, fixed when the set was saved. */
  price: string;
  /** Sets: Σ (normal price now − piece discount) × quantity, when it differs from the saved F. */
  piecesNow: string | null;
  /** Single: the SKU's cost. Set: Σ piece cost × quantity. Caller hides it. */
  cost: string;
  /** Sets: pieces may be left out at the sale screen; INDIVIDUAL_PRICES / KEEP_SET_DISCOUNT. */
  allowPieceRemoval: boolean;
  pieceRemovalRule: 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES';
}

/** SKU state for the filters: Out when nothing is available, Low at or below the alert level. */
export function stockState(available: number, lowStockLevel: number): StockState {
  if (available <= 0) return 'out';
  if (lowStockLevel > 0 && available <= lowStockLevel) return 'low';
  return 'ok';
}

// Only the columns the rows need: with 10,000 products, every extra relation or column is read
// 10,000 times (speed limits in SRS §15). Location names are read once, in loadInventory.
const skuSelect = {
  id: true,
  code: true,
  variantId: true,
  price: true,
  avgCost: true,
  lowStockLevel: true,
  restockLevel: true,
  isActive: true,
  stockLevels: { select: { locationId: true, onHand: true, damaged: true } },
} satisfies Prisma.SkuSelect;

const productSelect = {
  id: true,
  name: true,
  mainImageId: true,
  isActive: true,
  sellAs: true,
  sellOnItsOwn: true,
  allowPieceRemoval: true,
  pieceRemovalRule: true,
  category: { select: { name: true } },
  supplier: { select: { name: true } },
  pieces: { select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } },
  variants: {
    select: { id: true, name: true, isActive: true, setPrice: true },
    orderBy: { name: 'asc' },
  },
  skus: { select: skuSelect },
  setItems: {
    orderBy: { sortOrder: 'asc' },
    include: {
      item: { select: { name: true, sellOnItsOwn: true } },
      // A set's piece is another product's SKU: its colour and product are needed too.
      skus: {
        include: {
          sku: {
            select: {
              ...skuSelect,
              variant: { select: { name: true, isActive: true } },
              product: { select: { isActive: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.ProductSelect;

type LoadedSku = Prisma.SkuGetPayload<{ select: typeof skuSelect }>;

function locations(s: LoadedSku, locationName: Map<string, string>) {
  const at = (name: string) => s.stockLevels.find((l) => locationName.get(l.locationId) === name);
  return {
    showroom: at('Showroom')?.onHand ?? 0,
    warehouse: at('Warehouse')?.onHand ?? 0,
    showroomDamaged: at('Showroom')?.damaged ?? 0,
    warehouseDamaged: at('Warehouse')?.damaged ?? 0,
    damaged: s.stockLevels.reduce((t, l) => t + l.damaged, 0),
  };
}

/** One unit's price in the set at today's normal price (calculations §18: §1 on one unit). */
export function priceInSetNow(
  price: string,
  item: {
    discountType: 'PERCENT' | 'AMOUNT' | null;
    discountValue: { toFixed(n: number): string } | null;
  },
) {
  const discount =
    item.discountType && item.discountValue
      ? { type: item.discountType, value: item.discountValue.toFixed(2) }
      : null;
  try {
    return lineAmounts({ quantity: 1, unitPrice: price, discount }).lineTotal;
  } catch {
    return money('0'); // the price fell below the piece discount: shown as 0 until the set is saved
  }
}

export async function loadInventory(
  db: PrismaClient | Tx,
  where: Prisma.ProductWhereInput,
  take = 500,
): Promise<InventoryRow[]> {
  const products = await db.product.findMany({
    where,
    select: productSelect,
    orderBy: { name: 'asc' },
    take,
  });
  const locationName = new Map(
    (await db.location.findMany({ select: { id: true, name: true } })).map((l) => [l.id, l.name]),
  );
  const skuIds = [
    ...new Set(
      products.flatMap((p) => [
        ...p.skus.map((s) => s.id),
        ...p.setItems.flatMap((i) => i.skus.map((x) => x.skuId)),
      ]),
    ),
  ];
  // For the whole shop, read every open reservation and set piece instead of sending thousands of
  // SKU ids to the database; the rows below only look up their own SKUs.
  const ofTheseSkus = skuIds.length > 1000 ? {} : { skuId: { in: skuIds } };
  const [reservations, uses] = skuIds.length
    ? await Promise.all([
        db.stockReservation.groupBy({
          by: ['skuId'],
          where: { ...ofTheseSkus, status: 'ACTIVE' },
          _sum: { quantity: true },
        }),
        // Every active set colour version that uses one of these SKUs.
        db.setItemSku.findMany({
          where: {
            ...ofTheseSkus,
            variant: { isActive: true },
            setItem: { set: { isActive: true } },
          },
          include: { variant: true, setItem: { include: { set: true } } },
        }),
      ])
    : [[], []];
  const reservedBy = new Map(reservations.map((r) => [r.skuId, r._sum.quantity ?? 0]));
  const usesBySku = new Map<string, typeof uses>();
  for (const u of uses) usesBySku.set(u.skuId, [...(usesBySku.get(u.skuId) ?? []), u]);
  const inSetsOf = (skuId: string): SkuInSet[] =>
    (usesBySku.get(skuId) ?? []).map((u) => ({
      setId: u.setItem.setId,
      variantId: u.variantId,
      set: u.setItem.set.name,
      variant: u.variant.name,
      quantity: u.setItem.quantity,
    }));

  const rows: InventoryRow[] = [];
  for (const p of products) {
    const base = {
      productId: p.id,
      product: p.name,
      category: p.category.name,
      supplier: p.supplier?.name ?? null,
      hasPhoto: p.mainImageId !== null,
      productActive: p.isActive,
      allowPieceRemoval: p.allowPieceRemoval,
      pieceRemovalRule: p.pieceRemovalRule,
    };
    if (p.sellAs === 'SINGLE') {
      const piece = p.pieces[0];
      for (const v of p.variants) {
        const s = p.skus.find((x) => x.variantId === v.id);
        if (!s || !piece) continue;
        const reserved = reservedBy.get(s.id) ?? 0;
        const at = locations(s, locationName);
        const available = availableQuantity([at.showroom, at.warehouse], reserved);
        const inSets = inSetsOf(s.id);
        const sku: SkuStock = {
          skuId: s.id,
          code: s.code,
          piece: piece.name,
          pieceId: piece.id,
          price: s.price.toFixed(2),
          avgCost: s.avgCost.toFixed(2),
          lowStockLevel: s.lowStockLevel,
          restockLevel: s.restockLevel,
          setNeed: Math.max(0, ...inSets.map((x) => x.quantity)),
          inSets,
          isActive: s.isActive,
          ...at,
          reserved,
          available,
          state: stockState(available, s.lowStockLevel),
        };
        rows.push({
          ...base,
          variantId: v.id,
          variant: v.name,
          sellAs: 'SINGLE',
          contents: null,
          active: p.isActive && v.isActive && s.isActive,
          onlyInSet: !p.sellOnItsOwn && inSets.length > 0,
          skus: [sku],
          pieces: [],
          showroom: sku.showroom,
          warehouse: sku.warehouse,
          reserved,
          available,
          damaged: at.damaged,
          state: sku.state,
          price: sku.price,
          piecesNow: null,
          cost: sku.avgCost,
        });
      }
      continue;
    }

    // A set: one row per colour version, counted from its pieces.
    for (const v of p.variants) {
      const pieces: SetPieceStock[] = p.setItems.flatMap((item) => {
        const link = item.skus.find((x) => x.variantId === v.id);
        if (!link) return [];
        const s = link.sku;
        const at = locations(s, locationName);
        const reserved = reservedBy.get(s.id) ?? 0;
        const available = availableQuantity([at.showroom, at.warehouse], reserved);
        return [
          {
            setItemId: item.id,
            itemId: item.itemId,
            name: item.item.name,
            skuId: s.id,
            code: s.code,
            variant: s.variant.name,
            quantity: item.quantity,
            priceInSet: link.priceInSet.toFixed(2),
            price: s.price.toFixed(2),
            avgCost: s.avgCost.toFixed(2),
            lowStockLevel: s.lowStockLevel,
            isActive: s.isActive && s.product.isActive && s.variant.isActive,
            onlyInSet: !item.item.sellOnItsOwn && inSetsOf(s.id).length > 0,
            ...at,
            reserved,
            available,
            state: stockState(available, s.lowStockLevel),
          },
        ];
      });
      if (pieces.length === 0) continue;
      const count = (pick: (s: SetPieceStock) => number) =>
        setAvailableQuantity(pieces.map((x) => ({ available: pick(x), quantity: x.quantity })));
      const available = count((x) => x.available);
      // Set purchase cost = Σ piece cost × quantity (SRS 3.2), in decimals.
      const cost = round2(sum(pieces.map((x) => money(x.avgCost).times(x.quantity))));
      const savedF = round2(sum(pieces.map((x) => money(x.priceInSet).times(x.quantity))));
      const nowF = round2(
        sum(
          pieces.map((x) =>
            priceInSetNow(
              x.price,
              p.setItems.find((i) => i.id === x.setItemId)!,
            ).times(x.quantity),
          ),
        ),
      );
      const short = pieces.some((x) => x.state !== 'ok');
      rows.push({
        ...base,
        variantId: v.id,
        variant: v.name,
        sellAs: 'SET',
        contents: `Set: ${pieces.map((x) => (x.quantity > 1 ? `${x.quantity} × ${x.name}` : x.name)).join(' + ')}`,
        active: p.isActive && v.isActive && pieces.every((x) => x.isActive),
        onlyInSet: false,
        skus: [],
        pieces,
        showroom: count((x) => x.showroom),
        warehouse: count((x) => x.warehouse),
        // Reservations belong to pieces (and may be for other sales), never to a set: each piece
        // shows its own under "pieces".
        reserved: 0,
        available,
        damaged: 0,
        state: available <= 0 ? 'out' : short ? 'low' : 'ok',
        price: (v.setPrice ?? savedF).toFixed(2),
        piecesNow: nowF.equals(savedF) ? null : nowF.toFixed(2),
        cost: cost.toFixed(2),
      });
    }
  }
  return rows;
}
