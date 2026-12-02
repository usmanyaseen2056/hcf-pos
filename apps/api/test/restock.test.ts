/**
 * Inventory → Re-stock through the API (calculations.md §15): which SKUs are listed, the suggested
 * quantity, sets blocked by a piece, grouping by supplier, the Excel file, the Owner dashboard count,
 * and who may see the list and the purchase cost (checked on the server).
 */
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADER, createUser, signIn, startTestApp, type TestApp } from './support/app.js';

let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
let cashier: ReturnType<TestApp['browser']>;
/** A Manager with STOCK_MANAGE but not SEE_COST_PROFIT. */
let stockManager: ReturnType<TestApp['browser']>;
/** A Manager without STOCK_MANAGE. */
let plainManager: ReturnType<TestApp['browser']>;
let ids: { sofas: string; gst: string };
const supplier = `Restock Supplier ${Date.now() % 100_000}`;

interface Line {
  skuId: string;
  code: string;
  product: string;
  variant: string;
  piece: string | null;
  supplier: string | null;
  available: number;
  target: number;
  suggested: number;
  soldLast30Days: number;
  onOrder: number;
  reasons: string[];
  blocked: string[];
  lastCost?: string;
}
interface List {
  count: number;
  groups: { supplier: string | null; lines: Line[] }[];
}

const lines = (list: List) => list.groups.flatMap((g) => g.lines);

beforeAll(async () => {
  t = await startTestApp();
  owner = t.browser();
  cashier = t.browser();
  stockManager = t.browser();
  plainManager = t.browser();
  await signIn(owner, 'owner', 'owner123');
  await signIn(cashier, 'ayesha', 'ayesha123');
  const manager = await createUser(t.prisma, { role: 'Manager' });
  await t.prisma.userPermission.create({
    data: { userId: manager.id, permissionCode: 'STOCK_MANAGE', granted: true },
  });
  await signIn(stockManager, manager.username, manager.password);
  const other = await createUser(t.prisma, { role: 'Manager' });
  await signIn(plainManager, other.username, other.password);
  const categories = (await owner.get('/api/categories')).body as { id: string; name: string }[];
  const tax = (await owner.get('/api/tax-categories')).body as { id: string; isTaxable: boolean }[];
  ids = {
    sofas: categories.find((c) => c.name === 'Sofas')!.id,
    gst: tax.find((x) => x.isTaxable)!.id,
  };
});
afterAll(async () => {
  await t.close();
});

/** A dining set: table + 4 or 6 chairs, with the given stock, alert and Re-stock to per piece. */
function diningSet(
  name: string,
  table: { stock: number; low: number; restock: number },
  chair: { stock: number; low: number; restock: number },
) {
  const sku = (key: string, price: string, cost: string, s: typeof table) => ({
    variantKey: 'g',
    pieceKey: key,
    code: '',
    price,
    cost,
    lowStockLevel: s.low,
    restockLevel: s.restock,
    isActive: true,
    openingShowroom: 0,
    openingWarehouse: s.stock,
  });
  return {
    name,
    categoryId: ids.sofas,
    supplierId: null,
    newSupplierName: supplier,
    taxCategoryId: ids.gst,
    description: null,
    sellAs: 'SET',
    attributes: {},
    allowPieceRemoval: false,
    pieceRemovalRule: 'KEEP_SET_DISCOUNT',
    isActive: true,
    pieces: [
      { key: 't', name: 'Table', dimensions: null, sellSeparately: true },
      { key: 'c', name: 'Chair', dimensions: null, sellSeparately: true },
    ],
    variants: [{ key: 'g', name: 'Grey', isActive: true }],
    skus: [sku('t', '899.00', '400.00', table), sku('c', '199.00', '80.00', chair)],
    setSizes: [
      {
        name: 'Table + 4 chairs',
        price: '1499.00',
        isActive: true,
        components: [
          { pieceKey: 't', quantity: 1 },
          { pieceKey: 'c', quantity: 4 },
        ],
      },
      {
        name: 'Table + 6 chairs',
        price: '1799.00',
        isActive: true,
        components: [
          { pieceKey: 't', quantity: 1 },
          { pieceKey: 'c', quantity: 6 },
        ],
      },
    ],
  };
}

describe('the Re-stock list', () => {
  let list: List;
  const name = `Restock Dining ${Date.now() % 100_000}`;

  beforeAll(async () => {
    // Table: 1 left, alert 1, Re-stock to 4 → Low, order 3. Chair: 4 left, alert 2 → blocks the
    // 6-chair set (vector 15.8), order 2. A third set with plenty of stock is not listed.
    const saved = await owner
      .post('/api/products')
      .set(APP_HEADER)
      .send(diningSet(name, { stock: 1, low: 1, restock: 4 }, { stock: 4, low: 2, restock: 0 }));
    expect(saved.status).toBe(201);
    const fine = await owner
      .post('/api/products')
      .set(APP_HEADER)
      .send(
        diningSet(
          `${name} Plenty`,
          { stock: 9, low: 1, restock: 4 },
          { stock: 20, low: 2, restock: 0 },
        ),
      );
    expect(fine.status).toBe(201);
    const res = await owner.get('/api/inventory/restock');
    expect(res.status).toBe(200);
    list = res.body as List;
  });

  it('suggests Re-stock to − available − on order for a low piece (15.1)', () => {
    const table = lines(list).find((l) => l.product === name && l.piece === 'Table')!;
    expect(table).toMatchObject({
      available: 1,
      target: 4,
      suggested: 3,
      reasons: ['low'],
      soldLast30Days: 0,
      onOrder: 0, // no purchase orders in this test
    });
  });

  it('lists the chair that blocks "Table + 6 chairs" and suggests only the missing pieces (15.8)', () => {
    const chair = lines(list).find((l) => l.product === name && l.piece === 'Chair')!;
    expect(chair).toMatchObject({ available: 4, target: 6, suggested: 2, reasons: ['blocks-set'] });
    expect(chair.blocked).toEqual([
      'Table + 6 chairs blocked: needs 6 × Chair (Grey), only 4 available',
    ]);
    expect(lines(list).filter((l) => l.product === `${name} Plenty`)).toEqual([]);
  });

  it('shows the demo Beige sofa set blocked by its sold-out chair, and not its other pieces (15.7)', () => {
    const beige = lines(list).filter(
      (l) => l.product === 'Modern Sofa Set' && l.variant === 'Beige',
    );
    expect(beige.map((l) => l.piece)).toEqual(['Chair']);
    expect(beige[0]).toMatchObject({ available: 0, suggested: 4, reasons: ['out', 'blocks-set'] });
    expect(beige[0]!.blocked).toEqual(['Set blocked: Chair (Beige) out of stock']);
  });

  it('groups by supplier, and the count matches the lines', () => {
    const group = list.groups.find((g) => g.supplier === supplier)!;
    expect(group.lines.map((l) => l.piece)).toEqual(['Chair', 'Table']);
    expect(list.count).toBe(lines(list).length);
    const names = list.groups.map((g) => g.supplier);
    expect(names).toEqual(
      [...names].sort((a, b) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b))),
    );
  });

  it('shows the last purchase cost to the Owner only', async () => {
    const table = lines(list).find((l) => l.product === name && l.piece === 'Table')!;
    expect(table.lastCost).toBe('400.00');
    const res = await stockManager.get('/api/inventory/restock');
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/lastCost|avgCost|"cost"/);
    expect(lines(res.body as List).length).toBe(lines(list).length);
  });

  it('is refused without STOCK_MANAGE: Cashier and a Manager who was not given it', async () => {
    for (const who of [cashier, plainManager]) {
      expect((await who.get('/api/inventory/restock')).status).toBe(403);
      expect((await who.post('/api/inventory/restock.xlsx').set(APP_HEADER).send({})).status).toBe(
        403,
      );
    }
  });

  it('exports the whole list to Excel with the quantities changed on screen', async () => {
    const table = lines(list).find((l) => l.product === name && l.piece === 'Table')!;
    const res = await owner
      .post('/api/inventory/restock.xlsx')
      .set(APP_HEADER)
      .send({ quantities: { [table.skuId]: 7 } })
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as ArrayBuffer);
    const sheet = wb.getWorksheet('Re-stock')!;
    const rows: unknown[][] = [];
    sheet.eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
    expect(rows.some((r) => r[0] === `Supplier: ${supplier}`)).toBe(true);
    const tableRow = rows.find((r) => r[0] === table.code)!;
    // SKU | Item | Showroom | Warehouse | Available | Sold | On order | Order qty | Cost | Note
    expect(tableRow.slice(2, 9)).toEqual([0, 1, 1, 0, 0, 7, 400]);
    const skuRows = rows.filter(
      (r) => typeof r[0] === 'string' && lines(list).some((l) => l.code === r[0]),
    );
    expect(skuRows.length).toBe(list.count);
  });

  it('puts "Re-stock needed: N items" on the Owner dashboard', async () => {
    const res = await owner.get('/api/dashboard/owner');
    expect(res.body.restockNeeded).toBe(list.count);
  });
});

describe('"Re-stock to" on products', () => {
  it('must be more than the low-stock alert, or empty', async () => {
    const res = await owner
      .post('/api/products')
      .set(APP_HEADER)
      .send(
        diningSet(
          `Restock Bad ${Date.now() % 100_000}`,
          { stock: 1, low: 2, restock: 2 },
          { stock: 1, low: 1, restock: 0 },
        ),
      );
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(
      'Re-stock to (2) must be more than the low-stock alert (2), or empty.',
    );
  });

  it('is saved and read back with the product', async () => {
    const name = `Restock Saved ${Date.now() % 100_000}`;
    const saved = await owner
      .post('/api/products')
      .set(APP_HEADER)
      .send(diningSet(name, { stock: 5, low: 1, restock: 6 }, { stock: 12, low: 4, restock: 18 }));
    expect(saved.status).toBe(201);
    const product = (await owner.get(`/api/products/${saved.body.id as string}`)).body as {
      skus: { restockLevel: number; lowStockLevel: number }[];
    };
    expect(product.skus.map((s) => [s.lowStockLevel, s.restockLevel]).sort()).toEqual([
      [1, 6],
      [4, 18],
    ]);
  });
});
