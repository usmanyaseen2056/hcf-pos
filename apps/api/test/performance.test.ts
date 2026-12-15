/**
 * SRS §15 / §24 item 16: with 10,000 SKUs and 50,000 customers, searching takes under 1 second and
 * saving an invoice under 2 seconds — measured through the API, as the shop PCs use it.
 * Slow to set up (60,000 rows), so it runs with HCF_PERFORMANCE=1: `pnpm performance:check`
 * (and in CI on Ubuntu and Windows).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const enabled = process.env.HCF_PERFORMANCE === '1';
const sharedDatabase = testDatabaseUrl();

describe.runIf(enabled)('go-live performance at 10,000 SKUs and 50,000 customers', () => {
  let t: TestApp;
  let ayesha: ReturnType<TestApp['browser']>;

  beforeAll(async () => {
    await useOwnTestDatabase('perf');
    t = await startTestApp();
    await t.prisma.$executeRawUnsafe(`
      WITH cats AS (SELECT id FROM "Category" LIMIT 1),
      tax AS (SELECT id FROM "TaxCategory" LIMIT 1),
      p AS (
        INSERT INTO "Product" (id, name, "categoryId", "taxCategoryId", "sellAs", attributes, "allowPieceRemoval", "pieceRemovalRule", "isActive", "createdAt", "updatedAt")
        SELECT gen_random_uuid(), 'Performance Item ' || g, (SELECT id FROM cats),
               (SELECT id FROM tax), 'SINGLE', '{}', true, 'INDIVIDUAL_PRICES', true, now(), now()
        FROM generate_series(1, 10000) g
        RETURNING id
      ),
      v AS (
        INSERT INTO "Variant" (id, "productId", name, "isActive")
        SELECT gen_random_uuid(), id, 'Grey', true FROM p
        RETURNING id, "productId"
      ),
      pe AS (
        INSERT INTO "Piece" (id, "productId", name, "sortOrder")
        SELECT gen_random_uuid(), id, 'One piece', 0 FROM p
        RETURNING id, "productId"
      )
      INSERT INTO "Sku" (id, code, "productId", "variantId", "pieceId", price, "avgCost", "lowStockLevel", "restockLevel", "isActive")
      SELECT gen_random_uuid(), 'PERF-' || g.code, g."productId", g."variantId", pe.id, 100, 0, 0, 0, true
      FROM (SELECT v."productId", v.id AS "variantId", row_number() OVER () AS code FROM v) g
      JOIN pe ON pe."productId" = g."productId"
    `);
    await t.prisma.$executeRawUnsafe(`
      INSERT INTO "Customer" (id, "firstName", "lastName", phone, "type", "marketingConsent", "isActive", "createdAt", "updatedAt")
      SELECT gen_random_uuid(), 'Performance', 'Customer ' || g,
             '587' || lpad(g::text, 7, '0'), 'REGULAR', false, true, now(), now()
      FROM generate_series(1, 50000) g
    `);
    await t.prisma.$executeRawUnsafe('ANALYZE');
    ayesha = t.browser();
    await signIn(ayesha, 'ayesha', 'ayesha123');
  }, 300_000);

  afterAll(async () => {
    await t?.close();
    process.env.DATABASE_URL = sharedDatabase;
  });

  /** The best of three tries (the first warms the caches, as on a PC that has been on a while). */
  async function timed(fn: () => Promise<{ status: number }>): Promise<number> {
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      const res = await fn();
      expect(res.status).toBeLessThan(300);
      best = Math.min(best, performance.now() - start);
    }
    return best;
  }
  const get = (url: string) => ayesha.get(url).set(APP_HEADER);

  it('customer search (name and phone) under 1 second', async () => {
    expect(await timed(() => get('/api/customers?search=Customer%2049999'))).toBeLessThan(1000);
    expect(await timed(() => get('/api/customers?search=5870049999'))).toBeLessThan(1000);
    const found = (await get('/api/customers?search=Customer%2049999')).body as unknown[];
    expect(found.length).toBeGreaterThan(0);
  });

  it('product search in Inventory under 1 second', async () => {
    expect(await timed(() => get('/api/inventory?search=PERF-9999'))).toBeLessThan(1000);
  });

  it('Inventory summary cards (whole shop, once per screen) under 2 seconds', async () => {
    expect(await timed(() => get('/api/inventory/summary'))).toBeLessThan(2000);
  });

  // The sale screen loads its product list ONCE when it opens; typing in its search box then
  // filters on the PC with no server call (instant). That one load gets the 2-second budget.
  it('opening the sale screen loads all 10,000 products under 2 seconds', async () => {
    const ms = await timed(() => get('/api/sales/catalog'));
    expect((await get('/api/sales/catalog')).body.length).toBeGreaterThan(10_000);
    expect(ms).toBeLessThan(2000);
  });

  it('saving an invoice under 2 seconds', async () => {
    const customer = await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } });
    const sku = await t.prisma.sku.findUniqueOrThrow({ where: { code: 'ACC-CS-GLD' } });
    const ms = await timed(() =>
      ayesha
        .post('/api/sales')
        .set(APP_HEADER)
        .send({
          customerId: customer.id,
          lines: [
            { kind: 'ITEM', skuId: sku.id, quantity: 1, discount: null, fulfilment: 'PICKUP' },
          ],
          billDiscount: null,
          deliveryCharge: '0',
        }),
    );
    expect(ms).toBeLessThan(2000);
  });
});
