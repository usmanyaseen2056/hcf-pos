/** The seed: base is safe anywhere, demo never runs in production, and running either twice changes nothing. */
import { setAvailableQuantity } from '@hcf/core';
import { verify } from '@node-rs/argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createPrismaClient } from '../src/prisma/create-prisma-client.js';
import { PERMISSIONS, ROLE_TEMPLATES, seedBase, seedBaseInTx } from '../src/seed/base.js';
import { DemoSeedRefusedError, seedDemo } from '../src/seed/demo.js';
import { fillBusinessPlaceholders } from '../src/seed/business-placeholders.js';
import {
  DEMO_BUSINESS,
  DEMO_COUNTER_STARTS,
  DEMO_PRODUCTS,
  DEMO_SETS,
} from '../src/seed/demo-data.js';
import { testDatabaseUrl } from './support/test-database.js';

let prisma: PrismaClient;

/** Only the demo products: other test files commit their own fixture rows to the same test database. */
const demoProduct = { name: { in: [...DEMO_PRODUCTS, ...DEMO_SETS].map((p) => p.name) } };

async function counts() {
  const [products, skus, movements, levels, customers, users, permissions, counters] =
    await Promise.all([
      prisma.product.count({ where: demoProduct }),
      prisma.sku.count({ where: { product: demoProduct } }),
      prisma.stockMovement.count({ where: { sku: { product: demoProduct } } }),
      prisma.stockLevel.aggregate({
        where: { sku: { product: demoProduct } },
        _sum: { onHand: true, damaged: true },
      }),
      prisma.customer.count(),
      prisma.user.count(),
      prisma.permission.count(),
      prisma.documentCounter.findMany({ orderBy: { key: 'asc' } }),
    ]);
  return {
    products,
    skus,
    movements,
    levels: levels._sum,
    customers,
    users,
    permissions,
    counters,
  };
}

/** Sets available for a set in one colour version, from its items' stock (calculations.md §11, §18). */
async function setsAvailable(product: string, variant: string): Promise<number> {
  const set = await prisma.variant.findFirstOrThrow({
    where: { name: variant, product: { name: product, sellAs: 'SET' } },
    include: {
      setItemSkus: { include: { setItem: true, sku: { include: { stockLevels: true } } } },
    },
  });
  return setAvailableQuantity(
    set.setItemSkus.map((x) => ({
      available: x.sku.stockLevels.reduce((total, level) => total + level.onHand, 0),
      quantity: x.setItem.quantity,
    })),
  );
}

beforeAll(() => {
  prisma = createPrismaClient(testDatabaseUrl());
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe('seed', () => {
  it('the demo seed refuses to run when NODE_ENV=production', async () => {
    const before = await counts();
    await expect(seedDemo(prisma, { NODE_ENV: 'production' })).rejects.toThrow(
      DemoSeedRefusedError,
    );
    expect(await counts()).toEqual(before); // nothing was added
  });

  it('the base seed on its own starts every document counter at 1 (a real installation)', async () => {
    class Rollback extends Error {}
    let counters: { key: string; prefix: string; nextNumber: number }[] = [];
    await prisma
      .$transaction(async (tx) => {
        await tx.documentCounter.deleteMany(); // pretend: brand-new database
        await seedBaseInTx(tx);
        counters = await tx.documentCounter.findMany({ orderBy: { key: 'asc' } });
        throw new Rollback(); // leave the test database as it was
      })
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error;
      });
    expect(counters).toHaveLength(10);
    expect(counters.every((c) => c.nextNumber === 1)).toBe(true);
    expect(counters.find((c) => c.key === 'INVOICE')?.prefix).toBe('');
    expect(counters.find((c) => c.key === 'QUOTATION')?.prefix).toBe('Q-');
  });

  it('base + demo load the sample data; running them again adds nothing', async () => {
    await seedBase(prisma, { counterStarts: { ...DEMO_COUNTER_STARTS } });
    await seedDemo(prisma, {});
    const first = await counts();

    await seedBase(prisma, { counterStarts: { INVOICE: 1 } });
    await seedDemo(prisma, {});
    expect(await counts()).toEqual(first);

    // Gold Pedestal Side Table is added by the owner in Phase 04 step 1; the Accent Cushion Set
    // (80 mm receipt mock-up) was added for the Phase 05 cash-sale test.
    // 2026-12-07: sets are built from single items (calculations §18). 13 single items (the set
    // pieces are items now, plus the Test Bistro Chair and Small Table) and 4 sets.
    expect(first.products).toBe(17);
    expect(first.skus).toBe(24);
    expect(first.permissions).toBe(Object.keys(PERMISSIONS).length);
    // 82 units in the mock-ups, less the 3 Beige sofa chairs that are sold out for the Re-stock list;
    // 2 of the rest are damaged (Aria, Luna): kept apart from the units for sale. Phase 05 added
    // 1 Aria chair in the Warehouse (sale screen: "2 available") and 12 cushion sets.
    // 2026-12-07: + 4 Test Bistro Chairs and 1 Small Table in the Showroom.
    expect(first.levels).toEqual({ onHand: 95, damaged: 2 });
  });

  it('document counters start at the demo numbers and are never reset', async () => {
    const counters = Object.fromEntries((await counts()).counters.map((c) => [c.key, c]));
    expect(counters.ESTIMATE?.nextNumber).toBe(17);
    expect(counters.QUOTATION?.prefix).toBe('Q-');
    expect(counters.CREDIT_NOTE?.nextNumber).toBe(12);
    expect(counters.RECEIPT?.nextNumber).toBe(312);
    expect(counters.DELIVERY_NOTE?.nextNumber).toBe(71);
    expect(counters.PURCHASE_ORDER?.nextNumber).toBe(31);
    expect(counters.GOODS_RECEIPT?.nextNumber).toBe(1);
    expect(Object.keys(counters)).toHaveLength(10);
  });

  it('every opening stock level is backed by stock movements (rule 8)', async () => {
    const mismatches = await prisma.$queryRaw<{ code: string }[]>`
      SELECT s.code FROM "StockLevel" l JOIN "Sku" s ON s.id = l."skuId"
      WHERE l."onHand" <> coalesce((SELECT sum(m."qtyChange") FROM "StockMovement" m
              WHERE m."skuId" = l."skuId" AND m."locationId" = l."locationId" AND m.status = 'SELLABLE'), 0)
         OR l.damaged <> coalesce((SELECT sum(m."qtyChange") FROM "StockMovement" m
              WHERE m."skuId" = l."skuId" AND m."locationId" = l."locationId" AND m.status = 'DAMAGED'), 0)`;
    expect(mismatches).toEqual([]);
  });

  it('sets available match the mock-ups and vectors 11.3 / 11.4', async () => {
    expect(await setsAvailable('Modern Sofa Set', 'Grey')).toBe(5);
    expect(await setsAvailable('Modern Sofa Set', 'Black')).toBe(2);
    // The Beige chair is sold out (Re-stock list: "Set blocked: Modern Sofa Set (Beige)").
    expect(await setsAvailable('Modern Sofa Set', 'Beige')).toBe(0);
    expect(await setsAvailable('Ria Dining Collection', 'Beige')).toBe(3);
    expect(await setsAvailable('Ria Dining Collection — 6 chairs', 'Beige')).toBe(2);
    // Set prices fixed when the sets were saved (calculations §18.7, §18.8).
    const price = async (name: string, v: string) =>
      (
        await prisma.variant.findFirstOrThrow({ where: { name: v, product: { name } } })
      ).setPrice?.toFixed(2);
    expect(await price('Modern Sofa Set', 'Grey')).toBe('3599.99');
    expect(await price('Test Bistro Set', 'Walnut')).toBe('799.00');
  });

  it('test users can sign in with the README passwords; roles follow SRS 2.2', async () => {
    const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } });
    expect(await verify(owner.passwordHash, 'owner123')).toBe(true);
    expect(await verify(owner.pinHash as string, '1234')).toBe(true);
    expect(owner.mustChangePassword).toBe(false);

    const cashier = await prisma.role.findUniqueOrThrow({
      where: { name: 'Cashier' },
      include: { permissions: true },
    });
    const codes = cashier.permissions.map((p) => p.permissionCode);
    expect(codes.sort()).toEqual([...ROLE_TEMPLATES.Cashier].sort());
    expect(codes).not.toContain('SEE_COST_PROFIT');

    const maria = await prisma.user.findUniqueOrThrow({
      where: { username: 'maria' },
      include: { permissions: true },
    });
    expect(maria.permissions.map((p) => p.permissionCode).sort()).toEqual(
      ['APPROVE_DISCOUNT', 'PURCHASING', 'RETURNS', 'STOCK_MANAGE'].sort(),
    );
  });

  it('sample customers from the mock-ups are there', async () => {
    const sarah = await prisma.customer.findFirstOrThrow({
      where: { firstName: 'Sarah', lastName: 'Thompson' },
    });
    expect(sarah.phone).toBe('(403) 555-0142');
    const priya = await prisma.customer.findFirstOrThrow({ where: { firstName: 'Priya' } });
    expect(priya.type).toBe('CREDIT');
    expect(priya.creditLimit?.toFixed(2)).toBe('2000.00');
  });

  it('old placeholders are swapped for the confirmed details; typed details are never overwritten', async () => {
    const before = await prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
    await prisma.businessSettings.update({
      where: { id: 1 },
      data: {
        postalCode: '[Postal code]',
        gstNumber: '[GST number]',
        phone: null,
        email: '',
        website: null,
      },
    });
    expect((await fillBusinessPlaceholders(prisma)).sort()).toEqual([
      'email',
      'gstNumber',
      'phone',
      'postalCode',
      'website',
    ]);
    const swapped = await prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
    expect(swapped.postalCode).toBe(DEMO_BUSINESS.postalCode);
    expect(swapped.gstNumber).toBe(DEMO_BUSINESS.gstNumber);
    expect(swapped.phone).toBe(DEMO_BUSINESS.phone);
    expect(swapped.email).toBe(DEMO_BUSINESS.email);
    expect(swapped.website).toBe(DEMO_BUSINESS.website);

    const typed = {
      postalCode: 'T1X 0A1',
      gstNumber: '123456789',
      phone: '403-000-0000',
      email: 'shop@example.com',
      website: 'example.com',
    };
    await prisma.businessSettings.update({ where: { id: 1 }, data: typed });
    expect(await fillBusinessPlaceholders(prisma)).toEqual([]);
    expect(await prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } })).toMatchObject(
      typed,
    );

    await prisma.businessSettings.update({
      where: { id: 1 },
      data: {
        postalCode: before.postalCode,
        gstNumber: before.gstNumber,
        phone: before.phone,
        email: before.email,
        website: before.website,
      },
    });
  });
});
