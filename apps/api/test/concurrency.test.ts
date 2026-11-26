/**
 * Two cashiers at the same moment: the database rules still hold (real commits, two connections).
 */
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { insertFixtures, insertInvoice, type Fixtures } from './support/fixtures.js';
import { testDatabaseUrl } from './support/test-database.js';

let a: pg.Client;
let b: pg.Client;
let fx: Fixtures;

beforeAll(async () => {
  a = new pg.Client({ connectionString: testDatabaseUrl() });
  b = new pg.Client({ connectionString: testDatabaseUrl() });
  await Promise.all([a.connect(), b.connect()]);
  fx = await insertFixtures(a); // committed
});

afterAll(async () => {
  await Promise.all([a.end(), b.end()]);
});

describe('payment allocation limit with two cashiers at once', () => {
  it('two 30.00 allocations racing on a payment with 40.00 left: one succeeds, the other is refused', async () => {
    // The fixture payment is 100.00 with 60.00 already allocated → 40.00 left.
    const invoice2 = await insertInvoice(a, fx);
    const invoice3 = await insertInvoice(a, fx);
    const allocate = `INSERT INTO "PaymentAllocation" ("paymentId", "invoiceId", amount) VALUES ($1, $2, 30.00)`;

    await a.query('BEGIN');
    await b.query('BEGIN');
    await a.query(allocate, [fx.payment, invoice2]); // locks the payment row
    const second = b.query(allocate, [fx.payment, invoice3]); // waits for the lock…
    await new Promise((resolve) => setTimeout(resolve, 200));
    await a.query('COMMIT'); // …then sees 60 + 30 + 30 = 120 > 100

    await expect(second).rejects.toThrow(/ALLOCATION_LIMIT/);
    await b.query('ROLLBACK');

    const { rows } = await a.query<{ total: string }>(
      `SELECT sum(amount)::text AS total FROM "PaymentAllocation" WHERE "paymentId" = $1`,
      [fx.payment],
    );
    expect(rows[0]?.total).toBe('90.00');
  });
});

describe('store credit with two cashiers at once', () => {
  it('two 20.00 uses racing on 25.00 of store credit: only one goes through', async () => {
    const use = `INSERT INTO "StoreCreditTransaction" (id, "customerId", amount, source) VALUES (gen_random_uuid(), $1, -20.00, 'USED_IN_PAYMENT')`;
    await a.query('BEGIN');
    await b.query('BEGIN');
    await a.query(use, [fx.customer]);
    const second = b.query(use, [fx.customer]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await a.query('COMMIT');

    await expect(second).rejects.toThrow(/STORE_CREDIT_NEGATIVE/);
    await b.query('ROLLBACK');
  });
});
