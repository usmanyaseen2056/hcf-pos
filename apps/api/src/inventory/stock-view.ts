/**
 * Products with their stock, for the Inventory list and the stock report.
 * Available = Showroom + Warehouse − Reserved; sets are counted from their pieces (calculations §11).
 */
import { availableQuantity, money, round2, setAvailableQuantity, sum } from '@hcf/core';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import type { Tx } from '../db/transaction.js';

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
  /** Set pieces: the most of this piece any active set size needs; 0 for single items. */
  setNeed: number;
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
  /** "Set: sofa + loveseat + chair" / "Table + chairs". */
  contents: string | null;
  productActive: boolean;
  active: boolean;
  skus: SkuStock[];
  /** Single items: that SKU's numbers. Sets: complete sets of the first set size. */
  showroom: number;
  warehouse: number;
  reserved: number;
  available: number;
  damaged: number;
  state: StockState;
  setSizes: {
    id: string;
    name: string;
    price: string;
    available: number;
    cost: string;
    components: { pieceId: string; quantity: number }[];
  }[];
  /** Single: the item's price. Sets: the lowest set size price ("from …" when several). */
  price: string;
  priceFrom: boolean;
  /** Single: the SKU's cost. Sets: the first set size's cost (Σ pieces). Caller hides it. */
  cost: string;
}

/** SKU state for the filters: Out when nothing is available, Low at or below the alert level. */
export function stockState(available: number, lowStockLevel: number): StockState {
  if (available <= 0) return 'out';
  if (lowStockLevel > 0 && available <= lowStockLevel) return 'low';
  return 'ok';
}

const productInclude = {
  category: true,
  supplier: true,
  pieces: { orderBy: { sortOrder: 'asc' } },
  variants: { orderBy: { name: 'asc' } },
  skus: { include: { stockLevels: { include: { location: true } } } },
  setSizes: {
    where: { isActive: true },
    orderBy: { sortOrder: 'asc' },
    include: { components: true },
  },
} satisfies Prisma.ProductInclude;

export async function loadInventory(
  db: PrismaClient | Tx,
  where: Prisma.ProductWhereInput,
  take = 500,
): Promise<InventoryRow[]> {
  const products = await db.product.findMany({
    where,
    include: productInclude,
    orderBy: { name: 'asc' },
    take,
  });
  const skuIds = products.flatMap((p) => p.skus.map((s) => s.id));
  const reservations = skuIds.length
    ? await db.stockReservation.groupBy({
        by: ['skuId'],
        where: { skuId: { in: skuIds }, status: 'ACTIVE' },
        _sum: { quantity: true },
      })
    : [];
  const reservedBy = new Map(reservations.map((r) => [r.skuId, r._sum.quantity ?? 0]));

  const rows: InventoryRow[] = [];
  for (const p of products) {
    for (const v of p.variants) {
      const skus: SkuStock[] = p.pieces.flatMap((piece) => {
        const s = p.skus.find((x) => x.variantId === v.id && x.pieceId === piece.id);
        if (!s) return [];
        const at = (name: string) => s.stockLevels.find((l) => l.location.name === name);
        const showroom = at('Showroom')?.onHand ?? 0;
        const warehouse = at('Warehouse')?.onHand ?? 0;
        const reserved = reservedBy.get(s.id) ?? 0;
        const available = availableQuantity([showroom, warehouse], reserved);
        const setNeed =
          p.sellAs === 'SET'
            ? Math.max(
                0,
                ...p.setSizes.flatMap((size) =>
                  size.components.filter((c) => c.pieceId === piece.id).map((c) => c.quantity),
                ),
              )
            : 0;
        return [
          {
            skuId: s.id,
            code: s.code,
            piece: piece.name,
            pieceId: piece.id,
            price: s.price.toFixed(2),
            avgCost: s.avgCost.toFixed(2),
            lowStockLevel: s.lowStockLevel,
            restockLevel: s.restockLevel,
            setNeed,
            isActive: s.isActive,
            showroom,
            warehouse,
            showroomDamaged: at('Showroom')?.damaged ?? 0,
            warehouseDamaged: at('Warehouse')?.damaged ?? 0,
            damaged: s.stockLevels.reduce((t, l) => t + l.damaged, 0),
            reserved,
            available,
            state: stockState(available, s.lowStockLevel),
          },
        ];
      });
      if (skus.length === 0) continue;
      const damaged = skus.reduce((t, s) => t + s.damaged, 0);
      const active = p.isActive && v.isActive && skus.some((s) => s.isActive);

      if (p.sellAs === 'SINGLE') {
        const s = skus[0]!;
        rows.push({
          productId: p.id,
          variantId: v.id,
          product: p.name,
          variant: v.name,
          category: p.category.name,
          supplier: p.supplier?.name ?? null,
          hasPhoto: p.mainImageId !== null,
          sellAs: 'SINGLE',
          contents: null,
          productActive: p.isActive,
          active,
          skus,
          showroom: s.showroom,
          warehouse: s.warehouse,
          reserved: s.reserved,
          available: s.available,
          damaged,
          state: s.state,
          setSizes: [],
          price: s.price,
          priceFrom: false,
          cost: s.avgCost,
        });
        continue;
      }

      const skuOfPiece = (pieceId: string) => skus.find((s) => s.pieceId === pieceId);
      const sets = p.setSizes.map((size) => {
        const count = (pick: (s: SkuStock) => number) =>
          size.components.length
            ? setAvailableQuantity(
                size.components.map((c) => {
                  const s = skuOfPiece(c.pieceId);
                  return { available: s ? pick(s) : 0, quantity: c.quantity };
                }),
              )
            : 0;
        // Set purchase cost = Σ piece cost × quantity (SRS 3.2), in decimals.
        const cost = round2(
          sum(
            size.components.map((c) =>
              money(skuOfPiece(c.pieceId)?.avgCost ?? '0').times(c.quantity),
            ),
          ),
        );
        return {
          id: size.id,
          name: size.name,
          price: size.price.toFixed(2),
          available: count((s) => s.available),
          showroom: count((s) => s.showroom),
          warehouse: count((s) => s.warehouse),
          cost: cost.toFixed(2),
          components: size.components.map((c) => ({ pieceId: c.pieceId, quantity: c.quantity })),
        };
      });
      const first = sets[0];
      const prices = sets.map((s) => s.price);
      const lowest = prices.reduce(
        (a, b) => (money(b).lessThan(money(a)) ? b : a),
        prices[0] ?? '0.00',
      );
      const setState: StockState =
        !first || first.available <= 0 ? 'out' : skus.some((s) => s.state !== 'ok') ? 'low' : 'ok';
      rows.push({
        productId: p.id,
        variantId: v.id,
        product: p.name,
        variant: v.name,
        category: p.category.name,
        supplier: p.supplier?.name ?? null,
        hasPhoto: p.mainImageId !== null,
        sellAs: 'SET',
        contents: `Set: ${p.pieces.map((x) => x.name.toLowerCase()).join(' + ')}`,
        productActive: p.isActive,
        active,
        skus,
        showroom: first?.showroom ?? 0,
        warehouse: first?.warehouse ?? 0,
        reserved: skus.reduce((t, s) => t + s.reserved, 0),
        available: first?.available ?? 0,
        damaged,
        state: setState,
        setSizes: sets.map(({ id, name, price, available, cost, components }) => ({
          id,
          name,
          price,
          available,
          cost,
          components,
        })),
        price: lowest,
        priceFrom: sets.length > 1,
        cost: first?.cost ?? '0.00',
      });
    }
  }
  return rows;
}
