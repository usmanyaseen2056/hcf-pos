/**
 * Pieces made inside a set are not products of their own on screen (owner 2026-12-22):
 *  - Add set makes its new pieces with "Also sell on its own" off; products that exist keep it on;
 *  - the sale screen's catalogue marks such a piece `onlyInSet` (the screen hides it unless its
 *    exact name or SKU is searched) while an active set uses it; ticking the box, or switching the
 *    set off, makes it a normal tile again; it can still be sold;
 *  - the Inventory list shows the set as one row with the piece under it, never the piece alone; a
 *    piece that matches the search or a filter brings its set, opened;
 *  - the migration switches the box off for pieces Add set made before ("<set> — <piece>").
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { makeItem } from './support/sets.js';

let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
const ids = { sofas: '', gst: '', setId: '', sofaId: '', sofaSku: '', sofaCode: '' };
let stool: Awaited<ReturnType<typeof makeItem>>;

type Tile = { kind: 'ITEM' | 'SET'; skuId?: string; productId: string; onlyInSet?: boolean };
type Piece = { itemId: string; code: string; onlyInSet: boolean; damaged: number };
type Row = {
  productId: string;
  sellAs: 'SINGLE' | 'SET';
  openPieces: boolean;
  pieces: Piece[];
};
const catalog = async () => (await owner.get('/api/sales/catalog')).body as Tile[];
const inventory = async (query = '') => {
  const res = await owner.get(`/api/inventory${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (res.body as { rows: Row[] }).rows;
};

beforeAll(async () => {
  t = await startTestApp();
  owner = t.browser();
  await signIn(owner, 'owner', 'owner123');
  ids.sofas = (await t.prisma.category.findFirstOrThrow({ where: { name: 'Sofas' } })).id;
  ids.gst = (await t.prisma.taxCategory.findFirstOrThrow({ where: { isTaxable: true } })).id;
  stool = await makeItem(owner, {
    name: 'Hidden Test Stool',
    categoryId: ids.sofas,
    taxCategoryId: ids.gst,
    colour: 'Oak',
    price: '150.00',
    cost: '60.00',
    showroom: 5,
  });
  const res = await owner
    .post('/api/sets')
    .set(APP_HEADER)
    .send({
      name: 'Hidden Test Set',
      categoryId: ids.sofas,
      taxCategoryId: ids.gst,
      description: null,
      attributes: {},
      isActive: true,
      allowPieceRemoval: true,
      pieceRemovalRule: 'INDIVIDUAL_PRICES',
      setDiscount: null,
      items: [
        { key: 'sofa', newItem: { name: 'Sofa', dimensions: null }, quantity: 1, discount: null },
        { key: stool.productId, itemId: stool.productId, quantity: 1, discount: null },
      ],
      versions: [
        {
          name: 'Oak',
          setPrice: '1100.00',
          skus: {
            sofa: {
              code: '',
              price: '1000.00',
              cost: '500.00',
              lowStockLevel: 1,
              restockLevel: 0,
              openingShowroom: 3,
              openingWarehouse: 0,
            },
            [stool.productId]: stool.skuId,
          },
        },
      ],
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  ids.setId = (res.body as { id: string }).id;
  const sofa = await t.prisma.product.findFirstOrThrow({
    where: { name: 'Hidden Test Set — Sofa' },
    include: { skus: true },
  });
  ids.sofaId = sofa.id;
  ids.sofaSku = sofa.skus[0]!.id;
  ids.sofaCode = sofa.skus[0]!.code;
});
afterAll(async () => {
  await t.close();
});

describe('"Also sell on its own" (owner 2026-12-22)', () => {
  it('is off for a piece Add set made and on for the product the shop already sold', async () => {
    const sofa = (await owner.get(`/api/products/${ids.sofaId}`)).body as { sellOnItsOwn: boolean };
    const own = (await owner.get(`/api/products/${stool.productId}`)).body as {
      sellOnItsOwn: boolean;
    };
    expect(sofa.sellOnItsOwn).toBe(false);
    expect(own.sellOnItsOwn).toBe(true);
  });

  it('the sale screen gets the set tile, and the made piece marked onlyInSet', async () => {
    const tiles = await catalog();
    expect(tiles.some((x) => x.kind === 'SET' && x.productId === ids.setId)).toBe(true);
    expect(tiles.find((x) => x.skuId === ids.sofaSku)?.onlyInSet).toBe(true);
    expect(tiles.find((x) => x.skuId === stool.skuId)?.onlyInSet).toBe(false);
  });

  it('a hidden piece can still be sold alone (searched by its SKU)', async () => {
    const res = await owner
      .post('/api/sales/price')
      .set(APP_HEADER)
      .send({
        customerId: null,
        deliveryFee: '0',
        billDiscount: null,
        lines: [
          { kind: 'ITEM', skuId: ids.sofaSku, quantity: 1, discount: null, fulfilment: 'PICKUP' },
        ],
      });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as { lines: { lineTotal: string }[] }).lines[0]!.lineTotal).toBe('1000.00');
  });

  it('ticking the box makes the piece a normal tile and a normal Inventory row', async () => {
    try {
      await tickBox();
    } finally {
      await t.prisma.product.update({ where: { id: ids.sofaId }, data: { sellOnItsOwn: false } });
    }
  });

  async function tickBox() {
    const detail = (await owner.get(`/api/products/${ids.sofaId}`)).body as object;
    const on = await owner
      .put(`/api/products/${ids.sofaId}`)
      .set(APP_HEADER)
      .send({ ...detail, sellOnItsOwn: true });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect((await catalog()).find((x) => x.skuId === ids.sofaSku)?.onlyInSet).toBe(false);
    expect((await inventory()).some((r) => r.productId === ids.sofaId)).toBe(true);
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'PRODUCT_UPDATED', entityId: ids.sofaId },
      orderBy: { at: 'desc' },
    });
    expect(log.details).toMatchObject({ sellOnItsOwn: true });
    // Saving without the field keeps it.
    const without = (await owner.get(`/api/products/${ids.sofaId}`)).body as Record<
      string,
      unknown
    >;
    delete without.sellOnItsOwn;
    const kept = await owner.put(`/api/products/${ids.sofaId}`).set(APP_HEADER).send(without);
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
    expect(
      (await t.prisma.product.findUniqueOrThrow({ where: { id: ids.sofaId } })).sellOnItsOwn,
    ).toBe(true);
  }

  it('when its set is switched off the piece is a normal tile again (nothing hides it)', async () => {
    await t.prisma.product.update({ where: { id: ids.setId }, data: { isActive: false } });
    try {
      expect((await catalog()).find((x) => x.skuId === ids.sofaSku)?.onlyInSet).toBe(false);
    } finally {
      await t.prisma.product.update({ where: { id: ids.setId }, data: { isActive: true } });
    }
  });
});

describe('Inventory: the set is one row, its pieces under it (owner 2026-12-22)', () => {
  it('lists the set with both pieces and no row for the made piece', async () => {
    const rows = await inventory();
    expect(rows.some((r) => r.productId === ids.sofaId)).toBe(false);
    // The stool is sold on its own: its own row stays.
    expect(rows.some((r) => r.productId === stool.productId)).toBe(true);
    const set = rows.find((r) => r.productId === ids.setId)!;
    expect(set.openPieces).toBe(false);
    expect(set.pieces.map((p) => [p.itemId, p.onlyInSet])).toEqual([
      [ids.sofaId, true],
      [stool.productId, false],
    ]);
  });

  it('a search that finds only the piece brings its set, opened', async () => {
    const rows = await inventory(`?search=${encodeURIComponent('Set — Sofa')}`);
    expect(rows.map((r) => [r.productId, r.openPieces])).toEqual([[ids.setId, true]]);
    // Searching the set itself: listed, not opened.
    const own = await inventory(`?search=${encodeURIComponent('Hidden Test Set')}`);
    expect(own.map((r) => [r.productId, r.openPieces])).toEqual([[ids.setId, false]]);
  });

  it('a damaged unit of the piece shows its set under "Damaged"', async () => {
    const showroom = await t.prisma.location.findUniqueOrThrow({ where: { name: 'Showroom' } });
    const where = { skuId_locationId: { skuId: ids.sofaSku, locationId: showroom.id } };
    await t.prisma.stockLevel.update({ where, data: { damaged: 1 } });
    try {
      const rows = await inventory('?filter=damaged');
      expect(rows.some((r) => r.productId === ids.sofaId)).toBe(false);
      const set = rows.find((r) => r.productId === ids.setId)!;
      expect(set.openPieces).toBe(true);
      expect(set.pieces.find((p) => p.itemId === ids.sofaId)?.damaged).toBe(1);
    } finally {
      await t.prisma.stockLevel.update({ where, data: { damaged: 0 } });
    }
  });

  it('the cards count the rows the list shows', async () => {
    const summary = (await owner.get('/api/inventory/summary')).body as {
      lowStock: number;
      outOfStock: number;
      variants: number;
    };
    expect(summary.lowStock).toBe((await inventory('?filter=low')).length);
    expect(summary.outOfStock).toBe((await inventory('?filter=out')).length);
    expect(summary.variants).toBe((await inventory()).length);
  });
});

describe('Migration: pieces Add set made before are switched off', () => {
  it('turns off "<set> — <piece>" items of a set and nothing else', async () => {
    await t.prisma.product.update({ where: { id: ids.sofaId }, data: { sellOnItsOwn: true } });
    const sql = readFileSync(
      path.join(
        import.meta.dirname,
        '..',
        'prisma',
        'migrations',
        '20261222100000_product_sell_on_its_own',
        'migration.sql',
      ),
      'utf8',
    );
    const update = sql.slice(sql.indexOf('UPDATE "Product"'));
    await t.prisma.$executeRawUnsafe(update);
    const flag = async (id: string) =>
      (await t.prisma.product.findUniqueOrThrow({ where: { id } })).sellOnItsOwn;
    expect(await flag(ids.sofaId)).toBe(false);
    expect(await flag(stool.productId)).toBe(true);
    expect(await flag(ids.setId)).toBe(true);
  });
});
