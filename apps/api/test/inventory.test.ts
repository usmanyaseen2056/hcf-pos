/**
 * Phase 04 through the API: products, sets, stock changes, PINs, damaged stock, counts, import,
 * the stock report, and who may see purchase cost (checked on the server, not only on screen).
 */
import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADER, createUser, signIn, startTestApp, type TestApp } from './support/app.js';
import { makeItem, makeSet } from './support/sets.js';

let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
let maria: ReturnType<TestApp['browser']>;
let cashier: ReturnType<TestApp['browser']>;
let ids: {
  sideTables: string;
  sofas: string;
  gst: string;
  showroom: string;
  warehouse: string;
  ownerId: string;
  /** A Manager of these tests with STOCK_MANAGE and PIN 1357. Maria's PIN stays out of here, so
   *  other test files that count her approvals are not affected. */
  approverId: string;
};
const APPROVER_PIN = '1357';

beforeAll(async () => {
  t = await startTestApp();
  owner = t.browser();
  maria = t.browser();
  cashier = t.browser();
  await signIn(owner, 'owner', 'owner123');
  await signIn(maria, 'maria', 'maria123');
  const approver = await createUser(t.prisma, { role: 'Manager', pin: APPROVER_PIN });
  await t.prisma.userPermission.create({
    data: { userId: approver.id, permissionCode: 'STOCK_MANAGE', granted: true },
  });
  await signIn(cashier, 'ayesha', 'ayesha123');
  const categories = (await owner.get('/api/categories')).body as { id: string; name: string }[];
  const tax = (await owner.get('/api/tax-categories')).body as { id: string; isTaxable: boolean }[];
  const locations = (await owner.get('/api/inventory/locations')).body as {
    id: string;
    name: string;
  }[];
  const user = (u: string) => t.prisma.user.findUniqueOrThrow({ where: { username: u } });
  ids = {
    sideTables: categories.find((c) => c.name === 'Side Tables')!.id,
    sofas: categories.find((c) => c.name === 'Sofas')!.id,
    gst: tax.find((x) => x.isTaxable)!.id,
    showroom: locations.find((l) => l.name === 'Showroom')!.id,
    warehouse: locations.find((l) => l.name === 'Warehouse')!.id,
    ownerId: (await user('owner')).id,
    approverId: approver.id,
  };
});
afterAll(async () => {
  await t.close();
});

const tag = () => `${Date.now() % 1_000_000}${Math.floor(Math.random() * 100)}`;

function sideTable(name: string, codes: [string, string] = ['', '']) {
  return {
    name,
    categoryId: ids.sideTables,
    supplierId: null,
    newSupplierName: null,
    taxCategoryId: ids.gst,
    description: 'White marble top with gold pedestal base.',
    sellAs: 'SINGLE',
    attributes: { Shape: 'Round', 'Diameter (in)': 18 },
    isActive: true,
    pieces: [{ key: 'main', name, dimensions: null }],
    variants: [
      { key: 'w', name: 'White marble / Gold', isActive: true },
      { key: 'b', name: 'Black marble / Gold', isActive: true },
    ],
    skus: [
      {
        variantKey: 'w',
        pieceKey: 'main',
        code: codes[0],
        price: '249.00',
        cost: '95.00',
        lowStockLevel: 1,
        isActive: true,
        openingShowroom: 1,
        openingWarehouse: 3,
      },
      {
        variantKey: 'b',
        pieceKey: 'main',
        code: codes[1],
        price: '249.00',
        cost: '95.00',
        lowStockLevel: 1,
        isActive: true,
        openingShowroom: 0,
        openingWarehouse: 2,
      },
    ],
  };
}

/** Sofa, Loveseat and Chair (Grey) as single items, and a set of one of each: 3,599.99 (§18.7). */
async function sofaSet(
  name: string,
  stock: { sofa: number; loveseat: number; chair: number; sofaShowroom?: number },
) {
  const item = (n: string, price: string, cost: string, warehouse: number, showroom = 0) =>
    makeItem(owner, {
      name: `${name} ${n}`,
      categoryId: ids.sofas,
      taxCategoryId: ids.gst,
      newSupplierName: 'Test Sofa Supplier',
      price,
      cost,
      warehouse,
      showroom,
    });
  const sofa = await item('Sofa', '1699.99', '900.00', stock.sofa, stock.sofaShowroom);
  const loveseat = await item('Loveseat', '1299.99', '650.00', stock.loveseat);
  const chair = await item('Chair', '799.99', '350.00', stock.chair);
  const res = await makeSet(owner, {
    name,
    categoryId: ids.sofas,
    taxCategoryId: ids.gst,
    items: [sofa, loveseat, chair].map((x) => ({ item: x, quantity: 1 })),
    setDiscount: { type: 'AMOUNT', value: '199.98' },
    pieceRemovalRule: 'KEEP_SET_DISCOUNT',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: (res.body as { id: string }).id, sofa, loveseat, chair };
}

async function product(id: string, agent = owner) {
  return (await agent.get(`/api/products/${id}`)).body as {
    skus: {
      id: string;
      code: string;
      cost?: string;
      stock: { showroom: number; warehouse: number; available: number };
    }[];
    variants: { id: string }[];
  };
}

describe('checklist 1: a single item in 2 finishes with stock in both locations', () => {
  it('creates both SKUs with opening stock written as stock movements, and logs it', async () => {
    const name = `Gold Pedestal Side Table ${tag()}`;
    const res = await owner.post('/api/products').set(APP_HEADER).send(sideTable(name));
    expect(res.status).toBe(201);
    const p = await product((res.body as { id: string }).id);
    expect(p.skus.map((s) => [s.stock.showroom, s.stock.warehouse])).toEqual(
      expect.arrayContaining([
        [1, 3],
        [0, 2],
      ]),
    );
    // Made-up SKU codes: product-colour, unique.
    expect(p.skus.map((s) => s.code)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^GLD-WHT/)]),
    );
    const movements = await t.prisma.stockMovement.findMany({
      where: { skuId: { in: p.skus.map((s) => s.id) } },
    });
    expect(movements.map((m) => [m.reason, m.qtyChange]).sort()).toEqual([
      ['OPENING', 1],
      ['OPENING', 2],
      ['OPENING', 3],
    ]);
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'PRODUCT_CREATED', entityId: (res.body as { id: string }).id },
    });
    expect(log.details).toMatchObject({ name, skus: 2, newSkus: 2, openingStock: 6 });
  });

  it('refuses a SKU code that is already used, and the same product name twice in a category', async () => {
    const name = `Twin Table ${tag()}`;
    expect((await owner.post('/api/products').set(APP_HEADER).send(sideTable(name))).status).toBe(
      201,
    );
    const again = await owner.post('/api/products').set(APP_HEADER).send(sideTable(name));
    expect(again.status).toBe(400);
    expect((again.body as { message: string }).message).toMatch(/already exists in Side Tables/);
    const used = await owner
      .post('/api/products')
      .set(APP_HEADER)
      .send(sideTable(`Other ${tag()}`, ['MIL-3-GRY', '']));
    expect(used.status).toBe(400);
    expect((used.body as { message: string }).message).toBe(
      'SKU MIL-3-GRY is already used by another product.',
    );
  });

  it('"Generate" SKU (client 2026-12-31): the usual code, unique in the shop and in the form', async () => {
    const suggest = (body: object, who = owner) =>
      who.post('/api/products/sku-suggestion').set(APP_HEADER).send(body);
    const code = async (body: object) => {
      const r = await suggest(body);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return (r.body as { code: string }).code;
    };
    // Product "Zq <tag>" + finish "Black": ZQ… letters from the name, then BLC.
    const product = `Zq ${tag()}`;
    const base = await code({ product, variant: 'Black', taken: [] });
    expect(base).toMatch(/^ZQ[0-9]-BLC$/);
    // Another row of this form has it → -2.
    expect(await code({ product, variant: 'Black', taken: [base.toLowerCase()] })).toBe(
      `${base}-2`,
    );
    // Another product has it → -2; on that product itself, its own codes do not count.
    const made = await owner
      .post('/api/products')
      .set(APP_HEADER)
      .send(sideTable(`Gen Table ${tag()}`, [base, '']));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(await code({ product, variant: 'Black', taken: [] })).toBe(`${base}-2`);
    const productId = (made.body as { id: string }).id;
    expect(await code({ product, variant: 'Black', productId, taken: [] })).toBe(base);
    // Only staff who manage products may ask; both names are needed.
    expect((await suggest({ product, variant: 'Black', taken: [] }, cashier)).status).toBe(403);
    expect((await suggest({ product: '', variant: 'Black', taken: [] })).status).toBe(400);
  });
});

describe('checklist 2: a 3-piece sofa set; sets available = the lowest piece stock', () => {
  it('counts complete sets from the pieces and shows cost, profit and customer saves to the Owner', async () => {
    const made = await sofaSet(`Tess Sofa Set ${tag()}`, { sofa: 5, loveseat: 3, chair: 4 });
    const set = (await owner.get(`/api/sets/${made.id}`)).body as {
      setDiscount: unknown;
      versions: { setPrice: string; available: number; cost?: string; profit?: string }[];
    };
    expect(set.setDiscount).toEqual({ type: 'AMOUNT', value: '199.98' });
    expect(set.versions[0]).toMatchObject({
      setPrice: '3599.99',
      available: 3,
      cost: '1900.00',
      profit: '1699.99',
    });
    // The set builder (with cost and profit) is not open to a cashier.
    expect((await cashier.get(`/api/sets/${made.id}`)).status).toBe(403);
    // The pieces stay single items: each still sold alone.
    expect((await product(made.chair.productId)).skus[0]!.stock.warehouse).toBe(4);
  });
});

describe('checklist 3–5: transfer, adjustment with PIN, never negative', () => {
  let skuId: string;
  beforeAll(async () => {
    const res = await owner
      .post('/api/products')
      .set(APP_HEADER)
      .send(sideTable(`Move Table ${tag()}`));
    skuId = (await product((res.body as { id: string }).id)).skus.find(
      (s) => s.stock.warehouse === 3,
    )!.id;
  });
  const levels = async () => {
    const h = (await owner.get(`/api/inventory/skus/${skuId}`)).body as {
      showroom: number;
      warehouse: number;
      movements: {
        reason: string;
        qtyChange: number;
        document: string;
        by: string;
        location: string;
      }[];
    };
    return h;
  };

  it('3. moves 1 from Warehouse to Showroom: both numbers change and the history shows it', async () => {
    const res = await maria
      .post('/api/inventory/transfers')
      .set(APP_HEADER)
      .send({
        fromLocationId: ids.warehouse,
        toLocationId: ids.showroom,
        lines: [{ skuId, quantity: 1 }],
      });
    expect(res.status).toBe(201);
    expect((res.body as { number: string }).number).toMatch(/^TR-\d+$/);
    const h = await levels();
    expect([h.showroom, h.warehouse]).toEqual([2, 2]);
    expect(h.movements.slice(0, 2)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'TRANSFER_OUT',
          qtyChange: -1,
          location: 'Warehouse',
          by: 'Maria S.',
        }),
        expect.objectContaining({
          reason: 'TRANSFER_IN',
          qtyChange: 1,
          location: 'Showroom',
          document: (res.body as { number: string }).number,
        }),
      ]),
    );
  });

  it('4. an adjustment without a PIN is refused; a wrong PIN too; with a Manager PIN it is done', async () => {
    const body = {
      skuId,
      locationId: ids.showroom,
      type: 'REMOVE',
      quantity: 1,
      reason: 'Lost / stolen',
      note: 'missing after event',
    };
    const noPin = await owner.post('/api/inventory/adjustments').set(APP_HEADER).send(body);
    expect(noPin.status).toBe(403);
    expect((noPin.body as { code: string }).code).toBe('PIN_REQUIRED');
    const wrong = await owner
      .post('/api/inventory/adjustments')
      .set(APP_HEADER)
      .send({ ...body, approverId: ids.approverId, pin: '0000' });
    expect((wrong.body as { code: string }).code).toBe('APPROVAL_REFUSED');
    expect([(await levels()).showroom]).toEqual([2]);

    const ok = await owner
      .post('/api/inventory/adjustments')
      .set(APP_HEADER)
      .send({ ...body, approverId: ids.approverId, pin: APPROVER_PIN });
    expect(ok.status).toBe(201);
    expect((await levels()).showroom).toBe(1);
    const adjustment = await t.prisma.stockAdjustment.findUniqueOrThrow({
      where: { id: (ok.body as { id: string }).id },
    });
    expect(adjustment).toMatchObject({
      reason: 'Lost / stolen',
      approvedById: ids.approverId,
      createdById: ids.ownerId,
    });
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'STOCK_ADJUSTED', entityId: adjustment.id },
    });
    expect(log.details).toMatchObject({
      change: '−1',
      reason: 'Lost / stolen',
      approvedBy: ids.approverId,
    });
  });

  it('5. stock can never go negative: adjustment and transfer are refused, nothing changes', async () => {
    const before = await levels();
    const adjust = await owner.post('/api/inventory/adjustments').set(APP_HEADER).send({
      skuId,
      locationId: ids.showroom,
      type: 'REMOVE',
      quantity: 5,
      reason: 'Other',
      approverId: ids.ownerId,
      pin: '1234',
    });
    expect(adjust.status).toBe(409);
    expect(adjust.body).toEqual({
      code: 'STOCK_NEGATIVE',
      message: 'Not enough stock: only 1 for sale here. Stock can never go below zero.',
    });
    const transfer = await maria
      .post('/api/inventory/transfers')
      .set(APP_HEADER)
      .send({
        fromLocationId: ids.showroom,
        toLocationId: ids.warehouse,
        lines: [{ skuId, quantity: 9 }],
      });
    expect((transfer.body as { code: string }).code).toBe('STOCK_NEGATIVE');
    const after = await levels();
    expect([after.showroom, after.warehouse, after.movements.length]).toEqual([
      before.showroom,
      before.warehouse,
      before.movements.length,
    ]);
    // The transfer number was not used up either (numbers are never skipped).
  });

  it('a cashier cannot change stock at all (server-side)', async () => {
    const res = await cashier
      .post('/api/inventory/transfers')
      .set(APP_HEADER)
      .send({
        fromLocationId: ids.warehouse,
        toLocationId: ids.showroom,
        lines: [{ skuId, quantity: 1 }],
      });
    expect(res.status).toBe(403);
  });
});

describe('checklist 6: cashiers never get purchase cost, even through the API', () => {
  it('the inventory list, a product and a SKU history carry no cost for a cashier', async () => {
    const list = await cashier.get('/api/inventory');
    expect(list.status).toBe(200);
    const text = JSON.stringify(list.body);
    expect(text).not.toMatch(/"cost"|"avgCost"|"stockValue"|"unitCost"/);
    const id = (list.body as { rows: { productId: string; skus: { skuId: string }[] }[] }).rows[0]!;
    expect(JSON.stringify((await cashier.get(`/api/products/${id.productId}`)).body)).not.toMatch(
      /"cost"|"profit"/,
    );
    expect(
      JSON.stringify((await cashier.get(`/api/inventory/skus/${id.skus[0]!.skuId}`)).body),
    ).not.toMatch(/unitCost/);
    // The Owner does get them.
    expect(JSON.stringify((await owner.get('/api/inventory')).body)).toMatch(/"cost"/);
  });

  it('a cashier cannot add products, import, or open the stock value report', async () => {
    expect((await cashier.post('/api/products').set(APP_HEADER).send(sideTable('X'))).status).toBe(
      403,
    );
    expect((await cashier.get('/api/products/import/template')).status).toBe(403);
    expect((await cashier.get('/api/reports/stock')).status).toBe(403);
  });
});

describe('inventory list', () => {
  it('shows demo stock: Modern Sofa Grey 1 + 4 → 5 sets; Milano Charcoal is low; damaged items', async () => {
    type Rows = {
      rows: {
        product: string;
        variant: string;
        available: number;
        showroom: number;
        warehouse: number;
      }[];
    };
    const res = await owner.get('/api/inventory?search=MOD-SOF-GRY');
    const row = (res.body as Rows).rows.find(
      (r) => r.product === 'Modern Sofa Set' && r.variant === 'Grey',
    )!;
    expect([row.showroom, row.warehouse, row.available]).toEqual([1, 4, 5]);
    const low = await owner.get('/api/inventory?filter=low&search=Milano');
    expect((low.body as Rows).rows.map((r) => r.variant)).toEqual(['Charcoal']);
    const damaged = await owner.get('/api/inventory?filter=damaged');
    expect((damaged.body as Rows).rows.map((r) => r.product)).toEqual(
      expect.arrayContaining(['Aria Dining Chair', 'Luna Recliner']),
    );
  });
});

describe('inventory list: owner testing fixes', () => {
  type Sku = {
    piece: string;
    showroom: number;
    showroomDamaged: number;
    warehouse: number;
    available: number;
    damaged: number;
  };
  type Row = { product: string; variant: string; available: number; skus: Sku[] };

  it('11.6 damaged units are never for sale: Aria has 2 in the Showroom, 1 damaged → 1 for sale there', async () => {
    const res = await owner.get('/api/inventory?search=ARI-DC-BEI');
    const aria = (res.body as { rows: Row[] }).rows.find((r) => r.product === 'Aria Dining Chair')!;
    const s = aria.skus[0]!;
    expect(s.showroom + s.showroomDamaged).toBe(2); // the units in the Showroom
    // 1 for sale in the Showroom + 1 in the Warehouse (sale screen mock-up: "2 available").
    expect([s.damaged, s.showroom, s.warehouse, aria.available]).toEqual([1, 1, 1, 2]);
  });

  it('11.7 a set whose pieces are in different locations is still 1 set', async () => {
    const name = `Split Sofa ${tag()}`;
    // The Sofa is in the Showroom, the rest in the Warehouse.
    await sofaSet(name, { sofa: 0, sofaShowroom: 1, loveseat: 1, chair: 1 });
    const res = await owner.get(`/api/inventory?search=${encodeURIComponent(name)}`);
    const row = (res.body as { rows: Row[] }).rows.find((r) => r.product === name)!;
    expect(row.available).toBe(1);
  });
});

describe('damaged stock: the Owner decides', () => {
  it('lists the demo damaged items waiting for a decision', async () => {
    const list = (await owner.get('/api/inventory/damaged')).body as {
      code: string;
      source: string;
      note: string;
    }[];
    expect(list).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'ARI-DC-BEI',
          source: 'Customer return',
          note: 'Scratch on seat',
        }),
        expect.objectContaining({
          code: 'LUN-RC-BRN',
          source: 'Showroom',
          note: 'Mechanism stuck',
        }),
      ]),
    );
  });

  it('back to sellable moves the unit back; return to supplier waits; write off removes; a PIN is needed', async () => {
    const res = await owner
      .post('/api/products')
      .set(APP_HEADER)
      .send(sideTable(`Damage Table ${tag()}`));
    const sku = (await product((res.body as { id: string }).id)).skus.find(
      (s) => s.stock.warehouse === 3,
    )!;
    for (let i = 0; i < 3; i += 1) {
      const moved = await owner
        .post('/api/inventory/adjustments')
        .set(APP_HEADER)
        .send({
          skuId: sku.id,
          locationId: ids.warehouse,
          type: 'TO_DAMAGED',
          quantity: 1,
          reason: 'Damaged',
          note: `dent ${i}`,
          approverId: ids.ownerId,
          pin: '1234',
        });
      expect(moved.status).toBe(201);
    }
    const level = () =>
      t.prisma.stockLevel.findFirstOrThrow({ where: { skuId: sku.id, locationId: ids.warehouse } });
    expect(await level()).toMatchObject({ onHand: 0, damaged: 3 });
    const mine = (
      (await owner.get('/api/inventory/damaged')).body as {
        id: string;
        skuId: string;
        note: string;
        source: string;
      }[]
    )
      .filter((d) => d.skuId === sku.id)
      .sort((a, b) => a.note.localeCompare(b.note));
    expect(mine.map((d) => d.source)).toEqual(['Warehouse', 'Warehouse', 'Warehouse']);
    const decisions = [
      { id: mine[0]!.id, decision: 'BACK_TO_SELLABLE' },
      { id: mine[1]!.id, decision: 'RETURN_TO_SUPPLIER' },
      { id: mine[2]!.id, decision: 'WRITE_OFF' },
    ];
    expect(
      (await owner.post('/api/inventory/damaged/decisions').set(APP_HEADER).send({ decisions }))
        .status,
    ).toBe(403);
    const ok = await owner
      .post('/api/inventory/damaged/decisions')
      .set(APP_HEADER)
      .send({ decisions, approverId: ids.ownerId, pin: '1234' });
    expect(ok.status).toBe(200);
    // 1 back for sale, 1 still damaged (waiting for the supplier), 1 written off.
    expect(await level()).toMatchObject({ onHand: 1, damaged: 1 });
    const open = (
      (await owner.get('/api/inventory/damaged')).body as {
        skuId: string;
        decision: string | null;
      }[]
    ).filter((d) => d.skuId === sku.id);
    expect(open.map((d) => d.decision)).toEqual(['RETURN_TO_SUPPLIER']);
  });
});

describe('stock count with approval', () => {
  it('differences become adjustments with reason "Stock count <date>" after the PIN', async () => {
    const made = await owner
      .post('/api/products')
      .set(APP_HEADER)
      .send(sideTable(`Count Table ${tag()}`));
    const mySku = (await product((made.body as { id: string }).id)).skus.find(
      (s) => s.stock.warehouse === 3,
    )!;
    const start = await maria
      .post('/api/inventory/counts')
      .set(APP_HEADER)
      .send({ locationId: ids.warehouse, categoryIds: [ids.sideTables] });
    expect(start.status).toBe(201);
    const count = (await maria.get(`/api/inventory/counts/current?locationId=${ids.warehouse}`))
      .body as {
      id: string;
      lines: { skuId: string; systemQty: number; countedQty: number }[];
    };
    const line = count.lines.find((l) => l.skuId === mySku.id)!;
    expect(line).toMatchObject({ systemQty: 3, countedQty: 3 });
    const again = await maria
      .post('/api/inventory/counts')
      .set(APP_HEADER)
      .send({ locationId: ids.warehouse, categoryIds: [] });
    expect((again.body as { code: string }).code).toBe('COUNT_OPEN');

    const lines = [{ skuId: line.skuId, countedQty: 2 }];
    expect(
      (
        await maria
          .post(`/api/inventory/counts/${count.id}/approve`)
          .set(APP_HEADER)
          .send({ lines })
      ).status,
    ).toBe(403);
    const ok = await maria
      .post(`/api/inventory/counts/${count.id}/approve`)
      .set(APP_HEADER)
      .send({ lines, approverId: ids.approverId, pin: APPROVER_PIN });
    expect(ok.body).toEqual({ differences: 1 });
    const level = await t.prisma.stockLevel.findFirstOrThrow({
      where: { skuId: line.skuId, locationId: ids.warehouse },
    });
    expect(level.onHand).toBe(2);
    const adjustment = await t.prisma.stockAdjustment.findFirstOrThrow({
      where: { lines: { some: { skuId: line.skuId } }, reason: { startsWith: 'Stock count' } },
    });
    expect(adjustment.reason).toBe('Stock count 2026-11-26');
    expect(adjustment.approvedById).toBe(ids.approverId);
    expect(
      (await maria.get(`/api/inventory/counts/current?locationId=${ids.warehouse}`)).body,
    ).toEqual({ id: null });
  });
});

describe('checklist 7: Excel import', () => {
  const sample = readFileSync(
    new URL('../../../docs/templates/sample-products-one-bad-row.xlsx', import.meta.url),
  );
  const check = (agent: typeof owner, bytes: Buffer) =>
    agent.post('/api/products/import/check').set(APP_HEADER).attach('file', bytes, 'sample.xlsx');
  const run = (agent: typeof owner, bytes: Buffer, mode?: string) => {
    const req = agent
      .post('/api/products/import')
      .set(APP_HEADER)
      .attach('file', bytes, 'sample.xlsx');
    return mode ? req.field('mode', mode) : req;
  };

  it('the check lists the bad row with its number and the existing item as skipped', async () => {
    const res = await check(owner, sample);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      totalRows: 10, // 7 product rows + 3 rows on the "Sets" sheet
      ready: 8,
      needFixing: 1,
      duplicates: 1,
      problems: [
        { row: 7, message: 'Category “Side Table” unknown — did you mean “Side Tables”?' },
      ],
      duplicateRows: [{ row: 8, item: 'Milano Sofa 3-Seater · Grey', sku: 'MIL-3-GRY' }],
    });
  });

  it('imports nothing while a row is bad; a Manager may not skip bad rows', async () => {
    const before = await t.prisma.product.count();
    const refused = await run(owner, sample);
    expect(refused.status).toBe(409);
    expect((refused.body as { code: string }).code).toBe('IMPORT_HAS_PROBLEMS');
    expect(await t.prisma.product.count()).toBe(before);
    const managerUser = await createUser(t.prisma, { role: 'Manager' });
    await t.prisma.userPermission.create({
      data: { userId: managerUser.id, permissionCode: 'PRODUCTS_MANAGE', granted: true },
    });
    const managerBrowser = t.browser();
    await signIn(managerBrowser, managerUser.username, managerUser.password);
    expect((await check(managerBrowser, sample)).status).toBe(200);
    const manager = await run(managerBrowser, sample, 'good-only');
    expect((manager.body as { code: string }).code).toBe('OWNER_ONLY');
    expect(await t.prisma.product.count()).toBe(before);
  });

  it('the Owner imports the good rows only: products, set, stock and suppliers; the existing item is unchanged', async () => {
    const milano = await t.prisma.sku.findUniqueOrThrow({
      where: { code: 'MIL-3-GRY' },
      include: { stockLevels: true },
    });
    const res = await run(owner, sample, 'good-only');
    expect(res.status).toBe(200);
    expect((res.body as { imported: unknown }).imported).toEqual({
      products: 4,
      sets: 1,
      colours: 0,
      skus: 5,
      openingUnits: 20,
      suppliers: 0,
    });
    // Bistro Dining Set = Bistro Table + 2 Bistro Chairs: 777.00 − 78.00 = 699.00; no stock of its own.
    const bistro = await t.prisma.product.findFirstOrThrow({
      where: { name: 'Bistro Dining Set' },
      include: {
        variants: true,
        skus: true,
        setItems: { include: { item: true, skus: { include: { sku: true } } } },
      },
    });
    expect(bistro.sellAs).toBe('SET');
    expect(bistro.skus).toEqual([]);
    expect(bistro.variants.map((v) => [v.name, v.setPrice?.toFixed(2)])).toEqual([
      ['Black', '699.00'],
    ]);
    expect(
      bistro.setItems.map((i) => [i.item.name, i.quantity, i.skus[0]!.sku.code]).sort(),
    ).toEqual([
      ['Bistro Chair', 2, 'BIS-CHR-BLK'],
      ['Bistro Table', 1, 'BIS-TBL-BLK'],
    ]);
    expect(await t.prisma.product.count({ where: { name: 'Cleo Side Table' } })).toBe(0);
    const milanoAfter = await t.prisma.sku.findUniqueOrThrow({
      where: { code: 'MIL-3-GRY' },
      include: { stockLevels: true },
    });
    expect(milanoAfter.price.toFixed(2)).toBe(milano.price.toFixed(2));
    expect(milanoAfter.stockLevels.map((l) => l.onHand).sort()).toEqual(
      milano.stockLevels.map((l) => l.onHand).sort(),
    );

    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'PRODUCTS_IMPORTED' },
      orderBy: { id: 'desc' },
    });
    expect(log.details).toMatchObject({
      fileName: 'sample.xlsx',
      mode: 'good-only',
      rowsInFile: 10,
      rowsImported: 8,
      duplicatesSkipped: 1,
      badRowsSkipped: 1,
      newProducts: 4,
    });
    expect(log.userId).toBe(ids.ownerId);
  });

  it('importing the same file again changes nothing: everything already exists', async () => {
    const res = await check(owner, sample);
    expect(res.body).toMatchObject({ ready: 0, duplicates: 9, needFixing: 1 });
  });

  it('the downloaded template is the same file and is accepted without problems', async () => {
    const res = await owner
      .get('/api/products/import/template')
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Instructions', 'Products', 'Lists', 'Sets']);
    const checked = await check(owner, res.body as Buffer);
    expect((checked.body as { problems: unknown[] }).problems).toEqual([]);
  });

  it('refuses files that are not spreadsheets', async () => {
    const res = await check(owner, Buffer.from('%PDF-1.4'));
    expect(res.status).toBe(400);
    expect((res.body as { code: string }).code).toBe('IMPORT_FILE_REFUSED');
  });
});

describe('stock value & low-stock report', () => {
  it('totals per category, the reorder list, and an Excel export', async () => {
    const res = await owner.get('/api/reports/stock');
    expect(res.status).toBe(200);
    const body = res.body as {
      totals: { units: number; valueAtCost: string };
      byCategory: { category: string; units: number }[];
      reorder: { code: string; available: number; minimum: number }[];
    };
    expect(body.totals.units).toBe(body.byCategory.reduce((t, c) => t + c.units, 0));
    expect(body.totals.valueAtCost).toMatch(/^\d+\.\d{2}$/);
    expect(body.reorder.map((r) => r.code)).toContain('MIL-3-CHR');
    const xlsx = await owner.get('/api/reports/stock.xlsx');
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
  });
});

describe('logos', () => {
  it('the demo seed has the client logo: SVG on screens, PNG for printing', async () => {
    const screen = await owner.get('/api/assets/logo');
    expect(screen.headers['content-type']).toMatch(/image\/svg\+xml/);
    const print = await owner.get('/api/assets/print-logo');
    expect(print.headers['content-type']).toMatch(/image\/png/);
    expect(print.headers['content-security-policy']).toMatch(/sandbox/);
  });

  it('the printing logo must be PNG or JPG', async () => {
    const svg = readFileSync(
      new URL('../seed-assets/brand/home-comfort-furniture-logo.svg', import.meta.url),
    );
    const res = await owner
      .post('/api/settings/print-logo')
      .set(APP_HEADER)
      .attach('logo', svg, 'logo.svg');
    expect(res.status).toBe(400);
    expect((res.body as { message: string }).message).toBe(
      'The logo for printing must be a PNG or JPG.',
    );
  });
});

describe('add / edit product: owner testing fixes (B)', () => {
  const post = (body: object) => owner.post('/api/products').set(APP_HEADER).send(body);

  it('B1/B6 saves "grey" as "Grey" and makes the SKU from the finish', async () => {
    const body = sideTable(`Odin Side Table ${tag()}`);
    body.variants = [{ key: 'w', name: 'grey', isActive: true }];
    body.skus = [body.skus[0]!];
    const res = await post(body);
    expect(res.status).toBe(201);
    const variants = await t.prisma.variant.findMany({
      where: { productId: (res.body as { id: string }).id },
      include: { skus: true },
    });
    expect(variants.map((v) => v.name)).toEqual(['Grey']);
    expect(variants[0]!.skus[0]!.code).toMatch(/-GRY(-\d+)?$/);
  });

  it('B6 refuses the same finish twice, whatever the capitals', async () => {
    const body = sideTable(`Odin Twin ${tag()}`);
    body.variants = [
      { key: 'w', name: 'Grey', isActive: true },
      { key: 'b', name: 'grey', isActive: true },
    ];
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('Two colours / finishes have the same name');
  });

  it('B7 keeps dimensions as "W × D × H in" and refuses anything else', async () => {
    const body = sideTable(`Odin Dims ${tag()}`);
    body.pieces[0]!.dimensions = '18x18x22' as unknown as null;
    const res = await post(body);
    expect(res.status).toBe(201);
    const piece = await t.prisma.piece.findFirstOrThrow({
      where: { productId: (res.body as { id: string }).id },
    });
    expect(piece.dimensions).toBe('18 × 18 × 22 in');

    const bad = sideTable(`Odin Bad Dims ${tag()}`);
    bad.pieces[0]!.dimensions = '18 by 18' as unknown as null;
    const refused = await post(bad);
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain('width × depth × height in inches');
  });

  it('Beds: each piece has a size from the category’s list instead of W × D × H', async () => {
    const beds = (
      (await owner.get('/api/categories')).body as {
        id: string;
        name: string;
        usesDimensions: boolean;
        sizeOptions: string[];
      }[]
    ).find((c) => c.name === 'Beds')!;
    expect([beds.usesDimensions, beds.sizeOptions]).toEqual([
      false,
      ['Single', 'Double', 'Queen', 'King/Master'],
    ]);
    const bed = (dimensions: string) => {
      const body = sideTable(`Odin Bed ${tag()}`);
      body.categoryId = beds.id;
      body.attributes = {} as typeof body.attributes;
      body.pieces[0]!.dimensions = dimensions as unknown as null;
      return body;
    };
    const ok = await post(bed('queen'));
    expect(ok.status).toBe(201);
    const piece = await t.prisma.piece.findFirstOrThrow({
      where: { productId: (ok.body as { id: string }).id },
    });
    expect(piece.dimensions).toBe('Queen');
    const refused = await post(bed('60x80x14'));
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain(
      'Size \\"60x80x14\\" must be one of: Single, Double, Queen, King/Master',
    );
  });

  it('B7 a required category field must be filled in (Side Tables: Shape)', async () => {
    const body = sideTable(`Odin No Shape ${tag()}`);
    body.attributes = { 'Diameter (in)': 18 } as typeof body.attributes;
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('Shape is required for Side Tables');
  });
});
