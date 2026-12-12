/**
 * Test helpers: make single items and sets through the API, the way the Owner does in Inventory
 * (a set is built from items that already exist — calculations.md §18).
 */
import { expect } from 'vitest';
import { APP_HEADER, type TestApp } from './app.js';

type Agent = ReturnType<TestApp['browser']>;
type Discount = { type: 'PERCENT' | 'AMOUNT'; value: string } | null;

export interface ItemOptions {
  name: string;
  categoryId: string;
  taxCategoryId: string;
  newSupplierName?: string | null;
  colour?: string;
  price: string;
  cost?: string;
  showroom?: number;
  warehouse?: number;
  lowStockLevel?: number;
  restockLevel?: number;
}

/** A single item in one colour. Returns its product id and SKU. */
export async function makeItem(agent: Agent, o: ItemOptions) {
  const res = await agent
    .post('/api/products')
    .set(APP_HEADER)
    .send({
      name: o.name,
      categoryId: o.categoryId,
      supplierId: null,
      newSupplierName: o.newSupplierName ?? null,
      taxCategoryId: o.taxCategoryId,
      description: null,
      attributes: {},
      isActive: true,
      pieces: [{ key: 'main', name: o.name, dimensions: null }],
      variants: [{ key: 'v', name: o.colour ?? 'Grey', isActive: true }],
      skus: [
        {
          variantKey: 'v',
          pieceKey: 'main',
          code: '',
          price: o.price,
          cost: o.cost ?? '0.00',
          lowStockLevel: o.lowStockLevel ?? 1,
          restockLevel: o.restockLevel ?? 0,
          isActive: true,
          openingShowroom: o.showroom ?? 0,
          openingWarehouse: o.warehouse ?? 0,
        },
      ],
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = (res.body as { id: string }).id;
  const p = (await agent.get(`/api/products/${id}`)).body as {
    skus: { id: string; code: string }[];
  };
  return { productId: id, skuId: p.skus[0]!.id, code: p.skus[0]!.code };
}

export interface SetOptions {
  name: string;
  categoryId: string;
  taxCategoryId: string;
  items: { item: { productId: string; skuId: string }; quantity: number; discount?: Discount }[];
  setDiscount?: Discount;
  allowPieceRemoval?: boolean;
  pieceRemovalRule?: 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES';
  version?: string;
}

/** A set with one colour version made of the given items' SKUs. */
export async function makeSet(agent: Agent, o: SetOptions) {
  const res = await agent
    .post('/api/sets')
    .set(APP_HEADER)
    .send({
      name: o.name,
      categoryId: o.categoryId,
      taxCategoryId: o.taxCategoryId,
      description: null,
      allowPieceRemoval: o.allowPieceRemoval ?? true,
      pieceRemovalRule: o.pieceRemovalRule ?? 'INDIVIDUAL_PRICES',
      setDiscount: o.setDiscount ?? null,
      items: o.items.map((x) => ({
        itemId: x.item.productId,
        quantity: x.quantity,
        discount: x.discount ?? null,
      })),
      versions: [
        {
          name: o.version ?? 'Grey',
          isActive: true,
          skus: Object.fromEntries(o.items.map((x) => [x.item.productId, x.item.skuId])),
        },
      ],
    });
  return res;
}
