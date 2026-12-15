/**
 * Sets built from products that already exist (owner 2026-12-07, calculations.md §18) through the
 * API: the set builder, the set price fixed when saved, piece and set discounts, selling a set
 * complete or with pieces left out, and who may build sets or see cost.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { makeItem, makeSet } from './support/sets.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
let ayesha: ReturnType<TestApp['browser']>;
const ids = { beds: '', gst: '', sarah: '' };
type Item = Awaited<ReturnType<typeof makeItem>>;
let bed: Item;
let chair: Item;
const tag = `${Date.now() % 100_000}`;

beforeAll(async () => {
  // Its own database: the sales made here must not change what other test files count.
  await useOwnTestDatabase('sets');
  t = await startTestApp();
  owner = t.browser();
  ayesha = t.browser();
  await signIn(owner, 'owner', 'owner123');
  await signIn(ayesha, 'ayesha', 'ayesha123');
  ids.beds = (await t.prisma.category.findFirstOrThrow({ where: { name: 'Beds' } })).id;
  ids.gst = (await t.prisma.taxCategory.findFirstOrThrow({ where: { isTaxable: true } })).id;
  ids.sarah = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } })).id;
  // §18: Nordic Bed Queen (Oak) 1,099.00, cost 640.00 · Aria Dining Chair (Beige) 149.00, cost 82.00.
  bed = await makeItem(owner, {
    name: `Set Test Bed ${tag}`,
    categoryId: ids.beds,
    taxCategoryId: ids.gst,
    colour: 'Oak',
    price: '1099.00',
    cost: '640.00',
    showroom: 2,
  });
  chair = await makeItem(owner, {
    name: `Set Test Chair ${tag}`,
    categoryId: ids.beds,
    taxCategoryId: ids.gst,
    colour: 'Beige',
    price: '149.00',
    cost: '82.00',
    showroom: 4,
    warehouse: 6,
  });
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const post = (agent: typeof owner, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);
/** Bed + 4 chairs at 10% off each, set discount $35.40 (vector 18.1). */
const bedSet = (name: string, extra: Partial<Parameters<typeof makeSet>[1]> = {}) =>
  makeSet(owner, {
    name,
    categoryId: ids.beds,
    taxCategoryId: ids.gst,
    items: [
      { item: bed, quantity: 1 },
      { item: chair, quantity: 4, discount: { type: 'PERCENT', value: '10' } },
    ],
    setDiscount: { type: 'AMOUNT', value: '35.40' },
    version: 'Oak / Beige',
    ...extra,
  });
type SetView = {
  setDiscount: unknown;
  allowPieceRemoval: boolean;
  pieceRemovalRule: string;
  items: { id: string; itemId: string; quantity: number; discount: unknown }[];
  versions: {
    id: string;
    setPrice: string;
    piecesNow: string | null;
    available: number;
    cost?: string;
    profit?: string;
  }[];
};
const view = async (id: string, agent = owner) =>
  (await agent.get(`/api/sets/${id}`)).body as SetView;
const setLine = (
  variantId: string,
  setItemQuantities: { setItemId: string; quantity: number }[] = [],
  removedSetItemIds: string[] = [],
) => ({
  kind: 'SET',
  variantId,
  removedSetItemIds,
  setItemQuantities,
  quantity: 1,
  discount: null,
  fulfilment: 'PICKUP',
});
const cart = (line: object) => ({
  customerId: ids.sarah,
  lines: [line],
  billDiscount: null,
  deliveryCharge: '0',
});

describe('building a set from products (§18)', () => {
  it('18.1: F 1,635.40 − 35.40 = 1,600.00, fixed when saved; cost 968.00, profit 632.00 for the Owner only', async () => {
    const res = await bedSet(`Bed Set A ${tag}`);
    expect(res.status).toBe(201);
    const set = await view(res.body.id as string);
    expect(set).toMatchObject({
      setDiscount: { type: 'AMOUNT', value: '35.40' },
      // New sets: pieces may be left out, and then only the set discount is lost.
      allowPieceRemoval: true,
      pieceRemovalRule: 'INDIVIDUAL_PRICES',
    });
    expect(set.items.map((i) => [i.quantity, i.discount])).toEqual([
      [1, null],
      [4, { type: 'PERCENT', value: '10.00' }],
    ]);
    expect(set.versions[0]).toMatchObject({
      setPrice: '1600.00',
      piecesNow: null,
      available: 2, // 2 beds, 10 chairs
      cost: '968.00',
      profit: '632.00',
    });
    const links = await t.prisma.setItemSku.findMany({
      where: { variantId: set.versions[0]!.id },
      include: { setItem: true },
      orderBy: { setItem: { sortOrder: 'asc' } },
    });
    expect(links.map((l) => [l.skuId, l.priceInSet.toFixed(2)])).toEqual([
      [bed.skuId, '1099.00'],
      [chair.skuId, '134.10'],
    ]);
    // The set builder is for people who manage products; a cashier sells it from the sale screen,
    // where its tile has no cost.
    expect((await ayesha.get(`/api/sets/${res.body.id as string}`)).status).toBe(403);
    const tiles = (await ayesha.get('/api/sales/catalog')).body as { name: string }[];
    const tile = tiles.find((x) => x.name === `Bed Set A ${tag}`)!;
    expect(tile).toMatchObject({ price: '1600.00' });
    expect(JSON.stringify(tile)).not.toMatch(/"cost"|"profit"/);
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'PRODUCT_CREATED', entityId: res.body.id as string },
    });
    expect(log).toBeTruthy();
  });

  it('18.5: chairs $20.00 off each, set discount 5% → 80.75 off, 1,534.25', async () => {
    const res = await bedSet(`Bed Set B ${tag}`, {
      items: [
        { item: bed, quantity: 1 },
        { item: chair, quantity: 4, discount: { type: 'AMOUNT', value: '20' } },
      ],
      setDiscount: { type: 'PERCENT', value: '5' },
    });
    expect(res.status).toBe(201);
    expect((await view(res.body.id as string)).versions[0]!.setPrice).toBe('1534.25');
  });

  it('18.6: a discount bigger than the price is refused; a set cannot be a piece; Owner/PRODUCTS_MANAGE only', async () => {
    const tooBig = await bedSet(`Bed Set C ${tag}`, {
      setDiscount: { type: 'AMOUNT', value: '1635.41' },
    });
    expect(tooBig.status).toBe(400);
    const pieceTooBig = await bedSet(`Bed Set D ${tag}`, {
      items: [
        { item: bed, quantity: 1, discount: { type: 'AMOUNT', value: '1100.00' } },
        { item: chair, quantity: 4 },
      ],
    });
    expect(pieceTooBig.status).toBe(400);
    const a = await t.prisma.product.findFirstOrThrow({ where: { name: `Bed Set A ${tag}` } });
    const v = await t.prisma.variant.findFirstOrThrow({ where: { productId: a.id } });
    const setInSet = await makeSet(owner, {
      name: `Bed Set E ${tag}`,
      categoryId: ids.beds,
      taxCategoryId: ids.gst,
      items: [{ item: { productId: a.id, skuId: v.id }, quantity: 1 }],
    });
    expect(setInSet.status).toBe(400);
    expect(setInSet.body.message).toMatch(/is a set: a set is built from single items/);
    const cashier = await makeSet(ayesha, {
      name: `Bed Set F ${tag}`,
      categoryId: ids.beds,
      taxCategoryId: ids.gst,
      items: [{ item: bed, quantity: 1 }],
    });
    expect(cashier.status).toBe(403);
    // Sets are not made on the single-item form any more.
    const old = await post(owner, '/api/products', { sellAs: 'SET' });
    expect(old.status).toBe(400);
  });

  it('a changed item price does not change the set price; the set says so until it is saved again', async () => {
    const res = await bedSet(`Bed Set G ${tag}`);
    const id = res.body.id as string;
    const priceOf = (code: string, price: string) =>
      t.prisma.sku.update({ where: { code }, data: { price } });
    await priceOf(chair.code, '159.00');
    try {
      const set = await view(id);
      // 1,099.00 + 4 × (159.00 − 15.90) = 1,671.40
      expect(set.versions[0]).toMatchObject({ setPrice: '1600.00', piecesNow: '1671.40' });
      // Saved again with the same discounts: the new prices are used.
      const again = await owner
        .put(`/api/sets/${id}`)
        .set(APP_HEADER)
        .send({
          name: `Bed Set G ${tag}`,
          categoryId: ids.beds,
          taxCategoryId: ids.gst,
          description: null,
          allowPieceRemoval: true,
          pieceRemovalRule: 'INDIVIDUAL_PRICES',
          setDiscount: { type: 'AMOUNT', value: '35.40' },
          items: set.items.map((i) => ({
            id: i.id,
            itemId: i.itemId,
            quantity: i.quantity,
            discount: i.discount,
          })),
          versions: [
            {
              id: set.versions[0]!.id,
              name: 'Oak / Beige',
              isActive: true,
              skus: { [bed.productId]: bed.skuId, [chair.productId]: chair.skuId },
            },
          ],
        });
      expect(again.status).toBe(200);
      expect((await view(id)).versions[0]).toMatchObject({
        setPrice: '1636.00',
        piecesNow: null,
      });
    } finally {
      await priceOf(chair.code, '149.00');
    }
  });
});

describe('selling a set built from products', () => {
  let set: SetView;
  beforeAll(async () => {
    const res = await bedSet(`Bed Set S ${tag}`);
    set = await view(res.body.id as string);
  });
  const chairItem = () => set.items.find((i) => i.itemId === chair.productId)!;

  it('18.1/18.2 complete: 1,600.00 + GST 80.00 = 1,680.00; Bed 1,075.21 · Chair × 4 524.79', async () => {
    const priced = await post(ayesha, '/api/sales/price', cart(setLine(set.versions[0]!.id)));
    expect(priced.status).toBe(200);
    expect(priced.body.totals).toMatchObject({
      subtotal: '1600.00',
      taxTotal: '80.00',
      total: '1680.00',
    });
    expect(
      (priced.body.lines[0].components as { quantity: number; allocatedAmount: string }[]).map(
        (c) => [c.quantity, c.allocatedAmount],
      ),
    ).toEqual([
      [1, '1075.21'],
      [4, '524.79'],
    ]);
  });

  it('18.3 bed + 3 of 4 chairs (default rule): 1,501.30 + GST 75.07 = 1,576.37; the line explains it', async () => {
    const priced = await post(
      ayesha,
      '/api/sales/price',
      cart(setLine(set.versions[0]!.id, [{ setItemId: chairItem().id, quantity: 3 }])),
    );
    expect(priced.status).toBe(200);
    expect(priced.body.lines[0]).toMatchObject({
      unitPrice: '1501.30',
      priceNote:
        'Pieces left out: the set discount ($35.40) no longer applies; each piece keeps its own discount.',
    });
    expect(priced.body.totals).toMatchObject({ taxTotal: '75.07', total: '1576.37' });
    expect(
      (priced.body.lines[0].components as { allocatedAmount: string }[]).map(
        (c) => c.allocatedAmount,
      ),
    ).toEqual(['1099.00', '402.30']);
  });

  it('selling it takes stock from the items, which stay sellable alone', async () => {
    const sale = cart(setLine(set.versions[0]!.id, [{ setItemId: chairItem().id, quantity: 3 }]));
    const res = await post(ayesha, '/api/sales', sale);
    expect(res.status).toBe(201);
    expect(res.body.total).toBe('1576.37');
    const reserved = await t.prisma.stockReservation.findMany({
      where: { component: { line: { invoiceId: res.body.id as string } }, status: 'ACTIVE' },
      orderBy: { quantity: 'asc' },
    });
    expect(reserved.map((r) => [r.skuId, r.quantity])).toEqual([
      [bed.skuId, 1],
      [chair.skuId, 3],
    ]);
    // The chair is still sold alone, from the same stock: 10 − 3 = 7 left.
    const tiles = (await owner.get('/api/sales/catalog')).body as {
      kind: string;
      name: string;
      available: number;
    }[];
    expect(
      tiles.find((x) => x.kind === 'ITEM' && x.name === `Set Test Chair ${tag}`),
    ).toMatchObject({ available: 7 });
  });
});
