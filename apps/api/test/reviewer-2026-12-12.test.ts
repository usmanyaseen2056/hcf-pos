/**
 * Reviewer's browser test (2026-12-12), through the API: the exact rest typed as cash in a split,
 * "Payments collected" that adds up, and "Payment due" = On receipt unless chosen.
 */
import { money, sum } from '@hcf/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_TIME_ZONE, shopDate } from '../src/common/shop-time.js';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
let sarah = '';
let milano = '';

beforeAll(async () => {
  await useOwnTestDatabase('reviewer');
  t = await startTestApp();
  owner = t.browser();
  await signIn(owner, 'owner', 'owner123');
  sarah = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } })).id;
  milano = (await t.prisma.sku.findUniqueOrThrow({ where: { code: 'MIL-3-GRY' } })).id;
  await t.prisma.stockLevel.updateMany({
    where: { skuId: milano },
    data: { onHand: { increment: 10 } },
  });
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const post = (url: string, body: object) => owner.post(url).set(APP_HEADER).send(body);
const sell = async (deliveryCharge: string) => {
  const r = await post('/api/sales', {
    customerId: sarah,
    lines: [{ kind: 'ITEM', skuId: milano, quantity: 1, discount: null, fulfilment: 'DELIVERY' }],
    billDiscount: null,
    deliveryCharge,
  });
  expect(r.status).toBe(201);
  return r.body as { id: string; total: string };
};

describe('reviewer 2026-12-12', () => {
  it('split: Card 2,000.00 + Cash 569.83 on $2,569.83 → confirmed, paid, rounding +0.02', async () => {
    const sale = await sell('1148.46'); // 1,299.00 + 1,148.46 = 2,447.46 + GST 122.37
    expect(sale.total).toBe('2569.83');
    const r = await post(`/api/invoices/${sale.id}/payments/split`, {
      rows: [
        { method: 'CARD', amount: '2000.00' },
        { method: 'CASH', amount: '569.83' },
      ],
    });
    expect(r.status).toBe(201);
    const cash = await t.prisma.payment.findFirstOrThrow({
      where: { forInvoiceId: sale.id, method: 'CASH' },
    });
    expect([
      cash.amount.toFixed(2),
      cash.cashRounding.toFixed(2),
      cash.tendered?.toFixed(2),
      cash.changeGiven?.toFixed(2),
    ]).toEqual(['569.83', '0.02', '569.85', '0.00']);
    const inv = await t.prisma.invoice.findUniqueOrThrow({ where: { id: sale.id } });
    expect([inv.total.toFixed(2), inv.amountPaid.toFixed(2)]).toEqual(['2569.83', '2569.83']);
  });

  it('dashboard: the payment methods add up to "Payments collected", Finance included', async () => {
    const company = await post('/api/settings/finance-companies', { name: 'Reviewer Finance' });
    const sale = await sell('0');
    const paid = await post(`/api/invoices/${sale.id}/payments`, {
      method: 'FINANCE',
      amount: sale.total,
      financeCompanyId: (company.body as { id: string }).id,
    });
    expect(paid.status).toBe(201);
    const body = (await owner.get('/api/dashboard')).body as {
      paymentsToday: Record<string, string>;
      paymentsTotal: string;
    };
    expect(body.paymentsToday.FINANCE).toBe(sale.total);
    expect(money(body.paymentsTotal).greaterThan(0)).toBe(true);
    expect(sum(Object.values(body.paymentsToday)).toFixed(2)).toBe(body.paymentsTotal);
  });

  it('payment due: the invoice date by default ("On receipt"); Settings days still work', async () => {
    const due = async (id: string) => {
      const i = await t.prisma.invoice.findUniqueOrThrow({ where: { id } });
      const day = (d: Date) => Date.parse(`${d.toISOString().slice(0, 10)}T00:00:00Z`);
      const issued = Date.parse(`${shopDate(i.issuedAt, DEFAULT_TIME_ZONE)}T00:00:00Z`);
      return (day(i.paymentDueDate) - issued) / 864e5;
    };
    expect(await due((await sell('0')).id)).toBe(0);
    await t.prisma.businessSettings.update({ where: { id: 1 }, data: { paymentDueDays: 15 } });
    expect(await due((await sell('0')).id)).toBe(15);
  });
});
