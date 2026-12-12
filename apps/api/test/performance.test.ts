import { describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './support/app.js';

const enabled = process.env.HCF_PERFORMANCE === '1';

describe.runIf(enabled)('go-live performance at 10,000 SKUs and 50,000 customers', () => {
  let t: TestApp;

  it('searches a large catalog and customer table within the acceptance limit', async () => {
    t = await startTestApp();
    try {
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
        SELECT gen_random_uuid(), 'PERF-' || g.code || '-' || substr(md5(random()::text), 1, 8),
               g."productId", g."variantId", pe.id, 100, 0, 0, 0, true
        FROM (
          SELECT v."productId", v.id AS "variantId", row_number() OVER () AS code
          FROM v
        ) g
        JOIN pe ON pe."productId" = g."productId"
      `);

      await t.prisma.$executeRawUnsafe(`
        INSERT INTO "Customer" (id, "firstName", "lastName", phone, "type", "marketingConsent", "isActive", "createdAt", "updatedAt")
        SELECT gen_random_uuid(), 'Performance', 'Customer ' || g,
               '403555' || lpad(g::text, 4, '0'), 'REGULAR', false, true, now(), now()
        FROM generate_series(1, 50000) g
      `);

      const customerStart = performance.now();
      const customers = await t.prisma.customer.findMany({
        where: { OR: [{ lastName: { contains: 'Customer 4999', mode: 'insensitive' } }] },
        take: 20,
      });
      const customerMs = performance.now() - customerStart;

      const skuStart = performance.now();
      const skus = await t.prisma.sku.findMany({
        where: { code: { startsWith: 'PERF-' } },
        take: 20,
      });
      const skuMs = performance.now() - skuStart;

      expect(customers.length).toBeGreaterThan(0);
      expect(skus.length).toBeGreaterThan(0);
      expect(customerMs).toBeLessThan(2000);
      expect(skuMs).toBeLessThan(2000);
    } finally {
      await t.close();
    }
  }, 240_000);
});
