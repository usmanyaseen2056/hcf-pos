/**
 * SRS §24 acceptance items that had no API-level test of their own (see docs/ACCEPTANCE.md).
 * 7. Set availability is correct after selling a piece separately.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
let ayesha: ReturnType<TestApp['browser']>;

interface Tile {
  kind: 'ITEM' | 'SET';
  name: string;
  variant: string;
  available: number;
  pieces?: { name: string; skuId: string; quantity: number; available: number }[];
}

beforeAll(async () => {
  await useOwnTestDatabase('accept');
  t = await startTestApp();
  ayesha = t.browser();
  await signIn(ayesha, 'ayesha', 'ayesha123');
});

afterAll(async () => {
  await t?.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const catalog = async () => (await ayesha.get('/api/sales/catalog').set(APP_HEADER)).body as Tile[];

describe('SRS §24 item 7', () => {
  it('selling one piece of a set on its own lowers the set’s availability to what the pieces allow', async () => {
    const before = await catalog();
    const set = before.find((x) => x.kind === 'SET' && x.available > 0 && x.pieces?.length)!;
    expect(set, 'a sample set with stock').toBeDefined();
    // The piece that limits the set the most once one is sold: sell that one alone.
    const piece = set.pieces!.reduce((a, b) =>
      Math.floor((b.available - 1) / b.quantity) < Math.floor((a.available - 1) / a.quantity)
        ? b
        : a,
    );
    const customer = await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } });
    const sale = await ayesha
      .post('/api/sales')
      .set(APP_HEADER)
      .send({
        customerId: customer.id,
        lines: [
          { kind: 'ITEM', skuId: piece.skuId, quantity: 1, discount: null, fulfilment: 'PICKUP' },
        ],
        billDiscount: null,
        deliveryCharge: '0',
      });
    expect(sale.status).toBe(201);

    const after = (await catalog()).find(
      (x) => x.kind === 'SET' && x.name === set.name && x.variant === set.variant,
    )!;
    const expected = Math.min(
      ...set.pieces!.map((p) =>
        Math.floor((p.skuId === piece.skuId ? p.available - 1 : p.available) / p.quantity),
      ),
    );
    expect(after.pieces!.find((p) => p.skuId === piece.skuId)!.available).toBe(piece.available - 1);
    expect(after.available).toBe(expected);
  });
});
