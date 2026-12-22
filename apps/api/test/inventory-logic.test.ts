/**
 * Inventory mistakes found by the owner's review (2026-12-22), through the API:
 *  - a set is saved in ONE transaction, its pieces new products or ones the shop already sells;
 *  - each colour of a set has its own set price, saved exactly as typed;
 *  - a set colour can add a new colour to a piece that exists;
 *  - saving a product without touching its cost keeps the 4-decimal average cost;
 *  - a room being counted is locked; the count includes switched-off items that still have stock;
 *  - the Inventory cards count what the buttons show; a set row reserves nothing of its own.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADER, createUser, signIn, startTestApp, type TestApp } from './support/app.js';
import { makeItem } from './support/sets.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
const ids = { sofas: '', gst: '', showroom: '', warehouse: '', approver: '' };
const PIN = '2468';
type Item = Awaited<ReturnType<typeof makeItem>>;
let chair: Item;

beforeAll(async () => {
  // Its own database: an open stock count locks stock for every other test in the same database.
  await useOwnTestDatabase('invlogic');
  t = await startTestApp();
  owner = t.browser();
  await signIn(owner, 'owner', 'owner123');
  const approver = await createUser(t.prisma, { role: 'Manager', pin: PIN });
  await t.prisma.userPermission.create({
    data: { userId: approver.id, permissionCode: 'STOCK_MANAGE', granted: true },
  });
  ids.approver = approver.id;
  ids.sofas = (await t.prisma.category.findFirstOrThrow({ where: { name: 'Sofas' } })).id;
  ids.gst = (await t.prisma.taxCategory.findFirstOrThrow({ where: { isTaxable: true } })).id;
  ids.showroom = (await t.prisma.location.findUniqueOrThrow({ where: { name: 'Showroom' } })).id;
  ids.warehouse = (await t.prisma.location.findUniqueOrThrow({ where: { name: 'Warehouse' } })).id;
  chair = await makeItem(owner, {
    name: 'Logic Accent Chair',
    categoryId: ids.sofas,
    taxCategoryId: ids.gst,
    colour: 'Grey',
    price: '200.00',
    cost: '90.00',
    showroom: 4,
  });
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const post = (agent: typeof owner, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);
const put = (agent: typeof owner, url: string, body: object) =>
  agent.put(url).set(APP_HEADER).send(body);
const newSku = (price: string, extra: object = {}) => ({
  code: '',
  price,
  cost: '900.00',
  lowStockLevel: 1,
  restockLevel: 0,
  openingShowroom: 2,
  openingWarehouse: 0,
  ...extra,
});
/** A sofa made with the set + 2 of the accent chair the shop already sells. */
const setBody = (name: string, versions: object[]) => ({
  name,
  categoryId: ids.sofas,
  taxCategoryId: ids.gst,
  description: null,
  attributes: {},
  isActive: true,
  allowPieceRemoval: false,
  pieceRemovalRule: 'INDIVIDUAL_PRICES',
  setDiscount: null,
  items: [
    { key: 'sofa', newItem: { name: 'Sofa', dimensions: null }, quantity: 1, discount: null },
    { key: chair.productId, itemId: chair.productId, quantity: 2, discount: null },
  ],
  versions,
});
type SetView = {
  items: {
    id: string;
    itemId: string;
    name: string;
    colours: { skuId: string; variant: string; price: string; showroom: number }[];
  }[];
  versions: { id: string; name: string; setPrice: string; skus: Record<string, string> }[];
};
const setOf = async (id: string) => (await owner.get(`/api/sets/${id}`)).body as SetView;

describe('Add set: one save, pieces new or already sold (owner 2026-12-22)', () => {
  let setId = '';

  it('makes the new Sofa and uses the chair the shop has (same SKU, same stock)', async () => {
    const res = await post(
      owner,
      '/api/sets',
      setBody('Logic Lounge Set', [
        {
          name: 'Grey',
          setPrice: '1800.00',
          skus: { sofa: newSku('1500.00'), [chair.productId]: chair.skuId },
        },
      ]),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    setId = (res.body as { id: string }).id;
    const set = await setOf(setId);
    expect(set.items.map((i) => i.name)).toEqual(['Logic Lounge Set — Sofa', 'Logic Accent Chair']);
    expect(set.items[1]!.itemId).toBe(chair.productId);
    expect(set.versions[0]!.skus[chair.productId]).toBe(chair.skuId);
    // 1,500 + 2 × 200 = 1,900 one by one; the set price is what was typed.
    expect(set.versions[0]!.setPrice).toBe('1800.00');
    const sofa = set.items[0]!.colours[0]!;
    expect(sofa).toMatchObject({ variant: 'Grey', price: '1500.00', showroom: 2 });
    // No second chair product was made.
    expect(await t.prisma.product.count({ where: { name: { contains: 'Accent Chair' } } })).toBe(1);
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'PRODUCT_CREATED', entityId: setId },
    });
    expect(JSON.stringify(log.details)).toContain('Logic Lounge Set — Sofa');
  });

  it('a set price above the pieces is refused, and NOTHING is left half-made', async () => {
    const before = await t.prisma.product.count();
    const skus = await t.prisma.sku.count();
    const movements = await t.prisma.stockMovement.count();
    const res = await post(
      owner,
      '/api/sets',
      setBody('Logic Broken Set', [
        {
          name: 'Grey',
          setPrice: '2000.00', // pieces: 1,500 + 2 × 200 = 1,900
          skus: { sofa: newSku('1500.00'), [chair.productId]: chair.skuId },
        },
      ]),
    );
    expect(res.status).toBe(400);
    expect((res.body as { message: string }).message).toContain(
      'The set price of "Grey" ($2000.00) is more than its pieces cost one by one in the set ($1900.00)',
    );
    expect(await t.prisma.product.count()).toBe(before);
    expect(await t.prisma.sku.count()).toBe(skus);
    expect(await t.prisma.stockMovement.count()).toBe(movements);
    // Save again with a good price: it works (no "already exists" from a half-made piece).
    const ok = await post(
      owner,
      '/api/sets',
      setBody('Logic Broken Set', [
        {
          name: 'Grey',
          setPrice: '1850.00',
          skus: { sofa: newSku('1500.00'), [chair.productId]: chair.skuId },
        },
      ]),
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
  });

  it('edit: a new colour with its own set price; the chair gets that colour, with opening stock', async () => {
    const set = await setOf(setId);
    const sofaItem = set.items[0]!;
    const grey = set.versions[0]!;
    const res = await put(owner, `/api/sets/${setId}`, {
      ...setBody('Logic Lounge Set', []),
      items: [
        {
          id: sofaItem.id,
          key: sofaItem.itemId,
          itemId: sofaItem.itemId,
          quantity: 1,
          discount: null,
        },
        {
          id: set.items[1]!.id,
          key: chair.productId,
          itemId: chair.productId,
          quantity: 2,
          discount: null,
        },
      ],
      versions: [
        { id: grey.id, name: 'Grey', setPrice: '1800.00', skus: grey.skus },
        {
          name: 'Beige',
          setPrice: '1990.00',
          skus: {
            [sofaItem.itemId]: newSku('1600.00', { openingShowroom: 1 }),
            [chair.productId]: newSku('220.00', { cost: '95.00', openingShowroom: 3 }),
          },
        },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = await setOf(setId);
    expect(after.versions.map((v) => [v.name, v.setPrice])).toEqual([
      ['Beige', '1990.00'],
      ['Grey', '1800.00'],
    ]);
    const beigeChair = after.items[1]!.colours.find((c) => c.variant === 'Beige')!;
    expect(beigeChair).toMatchObject({ price: '220.00', showroom: 3 });
    // The Grey chair is the same as before: nothing else of the item changed.
    const greyChair = after.items[1]!.colours.find((c) => c.variant === 'Grey')!;
    expect(greyChair).toMatchObject({ skuId: chair.skuId, price: '200.00', showroom: 4 });
  });

  it('only people who may see costs can type a cost for a new piece', async () => {
    // A Manager who may build sets, without SEE_COST_PROFIT.
    const builder = await createUser(t.prisma, { role: 'Manager' });
    await t.prisma.userPermission.create({
      data: { userId: builder.id, permissionCode: 'PRODUCTS_MANAGE', granted: true },
    });
    const agent = t.browser();
    await signIn(agent, builder.username, builder.password);
    const res = await post(
      agent,
      '/api/sets',
      setBody('Logic Manager Set', [
        {
          name: 'Grey',
          setPrice: '1800.00',
          skus: { sofa: newSku('1500.00'), [chair.productId]: chair.skuId },
        },
      ]),
    );
    expect(res.status).toBe(403);
    expect((res.body as { code: string }).code).toBe('COST_NOT_ALLOWED');
  });
});

describe('purchase cost keeps its 4 decimals (owner review #7)', () => {
  it('saving a product without a cost leaves the average cost as it was', async () => {
    await t.prisma.sku.update({ where: { id: chair.skuId }, data: { avgCost: '123.4567' } });
    const p = (await owner.get(`/api/products/${chair.productId}`)).body as {
      name: string;
      categoryId: string;
      taxCategoryId: string;
      pieces: { id: string; name: string; dimensions: string | null }[];
      variants: { id: string; name: string; isActive: boolean }[];
      skus: {
        id: string;
        variantKey: string;
        pieceKey: string;
        code: string;
        price: string;
        lowStockLevel: number;
        restockLevel: number;
        isActive: boolean;
      }[];
    };
    const res = await put(owner, `/api/products/${chair.productId}`, {
      name: p.name,
      categoryId: p.categoryId,
      taxCategoryId: p.taxCategoryId,
      supplierId: null,
      description: null,
      attributes: {},
      isActive: true,
      pieces: p.pieces.map((x) => ({
        id: x.id,
        key: x.id,
        name: x.name,
        dimensions: x.dimensions,
      })),
      variants: p.variants.map((v) => ({
        id: v.id,
        key: v.id,
        name: v.name,
        isActive: v.isActive,
      })),
      skus: p.skus.map((s) => ({
        id: s.id,
        variantKey: s.variantKey,
        pieceKey: s.pieceKey,
        code: s.code,
        price: s.price,
        lowStockLevel: s.lowStockLevel,
        restockLevel: s.restockLevel,
        isActive: s.isActive,
      })),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const sku = await t.prisma.sku.findUniqueOrThrow({ where: { id: chair.skuId } });
    expect(sku.avgCost.toFixed(4)).toBe('123.4567');
  });
});

describe('stock count: the room is locked while counting (owner review #8, #9)', () => {
  let item: Item;
  let off: Item;
  const adjust = (locationId: string) =>
    post(owner, '/api/inventory/adjustments', {
      skuId: item.skuId,
      locationId,
      type: 'ADD',
      quantity: 1,
      reason: 'Found',
      note: null,
      approverId: ids.approver,
      pin: PIN,
    });

  it('items being counted cannot change in that room; the other room is free', async () => {
    item = await makeItem(owner, {
      name: 'Logic Count Ottoman',
      categoryId: ids.sofas,
      taxCategoryId: ids.gst,
      price: '99.00',
      showroom: 1,
      warehouse: 3,
    });
    // Switched off, but 2 are still in the Warehouse: they must be counted.
    off = await makeItem(owner, {
      name: 'Logic Old Footstool',
      categoryId: ids.sofas,
      taxCategoryId: ids.gst,
      price: '49.00',
      warehouse: 2,
    });
    await t.prisma.sku.update({ where: { id: off.skuId }, data: { isActive: false } });

    const start = await post(owner, '/api/inventory/counts', {
      locationId: ids.warehouse,
      categoryIds: [ids.sofas],
    });
    expect(start.status).toBe(201);
    const count = (await owner.get(`/api/inventory/counts/current?locationId=${ids.warehouse}`))
      .body as { id: string; lines: { skuId: string; systemQty: number }[] };
    expect(count.lines.find((l) => l.skuId === off.skuId)).toMatchObject({ systemQty: 2 });

    const blocked = await adjust(ids.warehouse);
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({
      code: 'COUNT_IN_PROGRESS',
      message: `The Warehouse is being counted: ${item.code} cannot change there until the count is approved or cancelled.`,
    });
    const moved = await post(owner, '/api/inventory/transfers', {
      fromLocationId: ids.warehouse,
      toLocationId: ids.showroom,
      lines: [{ skuId: item.skuId, quantity: 1 }],
      note: null,
    });
    expect(moved.status).toBe(409);
    expect((await adjust(ids.showroom)).status).toBe(201);

    // Counted 3 (right) and the footstool 1 (one is missing): only the real difference is booked.
    const approved = await post(owner, `/api/inventory/counts/${count.id}/approve`, {
      lines: [
        { skuId: item.skuId, countedQty: 3 },
        { skuId: off.skuId, countedQty: 1 },
      ],
      approverId: ids.approver,
      pin: PIN,
    });
    expect(approved.body).toEqual({ differences: 1 });
    expect((await adjust(ids.warehouse)).status).toBe(201);
    const level = await t.prisma.stockLevel.findFirstOrThrow({
      where: { skuId: item.skuId, locationId: ids.warehouse },
    });
    expect(level.onHand).toBe(4);
  });
});

describe('Inventory list and cards (owner review #10–#13)', () => {
  type Row = { sellAs: string; state: string; reserved: number; active: boolean };
  it('the cards count what the buttons show; a set row reserves nothing of its own', async () => {
    const summary = (await owner.get('/api/inventory/summary')).body as {
      lowStock: number;
      outOfStock: number;
      damaged: number;
      damagedUndecided: number;
    };
    const rows = (filter: string) =>
      owner.get(`/api/inventory?filter=${filter}`).then((r) => (r.body as { rows: Row[] }).rows);
    expect(summary.lowStock).toBe((await rows('low')).length);
    expect(summary.outOfStock).toBe((await rows('out')).length);
    const undecided = await t.prisma.damagedItem.aggregate({
      where: { closedAt: null, decision: null },
      _sum: { quantity: true },
    });
    expect(summary.damagedUndecided).toBe(undecided._sum.quantity ?? 0);
    expect(summary.damagedUndecided).toBeLessThanOrEqual(summary.damaged);

    const all = await owner.get('/api/inventory?filter=all');
    expect((all.body as { limited: boolean }).limited).toBe(false);
    const sets = (all.body as { rows: Row[] }).rows.filter((r) => r.sellAs === 'SET');
    expect(sets.length).toBeGreaterThan(0);
    for (const s of sets) expect(s.reserved).toBe(0);
  });
});
