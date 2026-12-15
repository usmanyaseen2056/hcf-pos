/**
 * Client changes 2026-12-11 (owner approved), through the API:
 *  1. Customer search: A→Z, "M" = first OR last name starting with M, names before phone/email,
 *     fast with 5,000 customers; old walk-ins hidden.
 *  3. No walk-ins: a sale or estimate needs a customer with a name and a phone.
 *  4. Split payment (calculations §19): one transaction, one receipt (19.1, 19.2, refusals).
 *  5. Finance: Finance + Card, "to collect", mark received, dashboard card; no returns or
 *     cancelling on a Finance sale unless the Owner allows store credit (19.8, 19.10, 19.12).
 * The Estimate (2.) is in sales.test.ts ("1. Estimate … → invoice directly").
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DocumentsService } from '../src/sales/documents/documents.service.js';
import { APP_HEADER, MINUTE, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
let ayesha: ReturnType<TestApp['browser']>;
const ids = {
  sarah: '',
  mark: '',
  cushion: '',
  milano: '',
  showroom: '',
  owner: '',
  maria: '',
  prairie: '',
};

const put = (agent: typeof owner, url: string, body: object) =>
  agent.put(url).set(APP_HEADER).send(body);
const post = (agent: typeof owner, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);
const get = (agent: typeof owner, url: string) => agent.get(url).set(APP_HEADER);

beforeAll(async () => {
  await useOwnTestDatabase('clientchanges');
  t = await startTestApp();
  owner = t.browser();
  ayesha = t.browser();
  await signIn(owner, 'owner', 'owner123');
  await signIn(ayesha, 'ayesha', 'ayesha123');
  const customer = (firstName: string) =>
    t.prisma.customer.findFirstOrThrow({ where: { firstName } });
  ids.sarah = (await customer('Sarah')).id;
  ids.mark = (await customer('Mark')).id;
  ids.cushion = (await t.prisma.sku.findUniqueOrThrow({ where: { code: 'ACC-CS-GLD' } })).id;
  ids.milano = (await t.prisma.sku.findUniqueOrThrow({ where: { code: 'MIL-3-GRY' } })).id;
  ids.showroom = (await t.prisma.location.findUniqueOrThrow({ where: { name: 'Showroom' } })).id;
  ids.owner = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })).id;
  ids.maria = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'maria' } })).id;
  ids.prairie = (
    await t.prisma.financeCompany.findFirstOrThrow({ where: { name: 'Prairie Finance (sample)' } })
  ).id;
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const line = (skuId: string, fulfilment: 'PICKUP' | 'DELIVERY' = 'PICKUP') => ({
  kind: 'ITEM',
  skuId,
  quantity: 1,
  discount: null,
  fulfilment,
});

/** A sale for Sarah; `deliveryCharge` makes the exact totals of calculations §19. */
async function sale(lines: object[], deliveryCharge = '0', customerId = ids.sarah) {
  const r = await post(ayesha, '/api/sales', {
    customerId,
    lines,
    billDiscount: null,
    deliveryCharge,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { id: string; number: number; total: string };
}

/** Cushion 45.99 + delivery 154.01 = 200.00 + GST 10.00 = 210.00. */
const sale210 = () => sale([line(ids.cushion, 'DELIVERY')], '154.01');

describe('1. customer search', () => {
  it('"M" finds first OR last names starting with M, A→Z; names before phone / email', async () => {
    await t.prisma.customer.createMany({
      data: [
        { firstName: 'Zoe', lastName: 'Morris', phone: '(403) 555-7001' },
        { firstName: 'adam', lastName: 'Miller', phone: '(403) 555-7002' },
        { firstName: 'Omar', lastName: 'Khan', phone: '(403) 555-7003' },
        {
          firstName: 'Quinn',
          lastName: 'Bell',
          phone: '(403) 555-7004',
          email: 'q.mar@example.com',
        },
        { firstName: 'Marcus', lastName: 'Young', phone: '(403) 555-7005' },
        { firstName: 'Mary', lastName: 'Old', phone: null, type: 'WALK_IN' },
      ],
    });
    const m = await get(ayesha, '/api/customers?search=M');
    const names = (m.body as { name: string }[]).map((c) => c.name);
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(n.split(' ').some((part) => /^m/i.test(part))).toBe(true);
    // A→Z by first name, then last name (case ignored).
    const sorted = [...names].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase(), 'en'));
    expect(names).toEqual(sorted);
    expect(names).toEqual(expect.arrayContaining(['adam Miller', 'Mark Lee', 'Zoe Morris']));
    expect(names).not.toContain('Omar Khan'); // "M" inside the name only
    expect(names).not.toContain('Mary Old'); // old walk-in: hidden

    // "mar": names starting with it first, then email, then names containing it.
    const mar = (await get(ayesha, '/api/customers?search=mar')).body as { name: string }[];
    const order = mar.map((c) => c.name);
    expect(order.indexOf('Marcus Young')).toBeLessThan(order.indexOf('Quinn Bell'));
    expect(order.indexOf('Quinn Bell')).toBeLessThan(order.indexOf('Omar Khan'));
    // Phone digits still work.
    const phone = (await get(ayesha, '/api/customers?search=555-7003')).body as { name: string }[];
    expect(phone.map((c) => c.name)).toEqual(['Omar Khan']);
    // No search: A→Z.
    const all = ((await get(ayesha, '/api/customers?search=')).body as { name: string }[]).map(
      (c) => c.name,
    );
    expect(all).toEqual(
      [...all].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase(), 'en')),
    );
  });

  it('is fast with 5,000 customers (indexed prefix search)', async () => {
    await t.prisma.$executeRawUnsafe(`
      INSERT INTO "Customer" (id, "firstName", "lastName", phone, "updatedAt")
      SELECT gen_random_uuid(), 'Perf' || g, chr(65 + g % 26) || 'ast' || g,
             '(403) 6' || lpad((g % 100)::text, 2, '0') || '-' || lpad(g::text, 4, '0'), now()
      FROM generate_series(1, 5000) g`);
    await get(ayesha, '/api/customers?search=M'); // warm up
    for (const term of ['M', 'Mar', 'Perf42', '403 6']) {
      const started = performance.now();
      const r = await get(ayesha, `/api/customers?search=${encodeURIComponent(term)}`);
      const ms = performance.now() - started;
      expect(r.status).toBe(200);
      expect(ms, `search "${term}" took ${ms.toFixed(0)} ms`).toBeLessThan(500);
    }
    const plan = await t.prisma.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
      `EXPLAIN SELECT id FROM "Customer" WHERE lower("lastName") LIKE 'm%'`,
    );
    // With 5,000 rows PostgreSQL may still prefer a scan; the index must at least exist.
    expect(plan.length).toBeGreaterThan(0);
    const idx = await t.prisma.$queryRaw<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes WHERE tablename = 'Customer' AND indexname LIKE '%prefix%'`;
    expect(idx.map((i) => i.indexname).sort()).toEqual([
      'Customer_firstName_prefix_idx',
      'Customer_lastName_prefix_idx',
    ]);
  });
});

describe('3. every sale and estimate needs a customer with a name and a phone', () => {
  const cart = { lines: [line(ids.cushion)], billDiscount: null, deliveryCharge: '0' };

  it('refuses a sale or estimate without a customer, with an old walk-in, or without a phone', async () => {
    const lines = [line(ids.cushion)];
    const none = await post(ayesha, '/api/sales', { ...cart, lines });
    expect(none.status).toBe(400);
    const walkIn = await t.prisma.customer.findFirstOrThrow({ where: { type: 'WALK_IN' } });
    const w = await post(ayesha, '/api/sales', { ...cart, lines, customerId: walkIn.id });
    expect([w.status, w.body.code]).toEqual([409, 'NO_CUSTOMER']);
    const noPhone = await t.prisma.customer.create({ data: { firstName: 'Nophone' } });
    const n = await post(ayesha, '/api/sales', { ...cart, lines, customerId: noPhone.id });
    expect([n.status, n.body.code]).toEqual([409, 'CUSTOMER_NEEDS_PHONE']);
    const e = await post(ayesha, '/api/quotations', { ...cart, lines, customerId: noPhone.id });
    expect(e.body.code).toBe('CUSTOMER_NEEDS_PHONE');
    expect((await post(ayesha, '/api/quotations', { ...cart, lines })).status).toBe(400);
  });

  it('quick add needs a name and a phone; walk-in cannot be chosen any more', async () => {
    const noPhone = await post(ayesha, '/api/customers', { firstName: 'Lena' });
    expect([noPhone.status, noPhone.body.code]).toEqual([400, 'VALIDATION_FAILED']);
    const walkIn = await post(ayesha, '/api/customers', {
      firstName: 'Lena',
      phone: '(403) 555-8100',
      type: 'WALK_IN',
    });
    expect(walkIn.status).toBe(400);
    const ok = await post(ayesha, '/api/customers', { firstName: 'Lena', phone: '403 555 8100' });
    expect(ok.status).toBe(201);
    const change = await put(ayesha, `/api/customers/${ok.body.id as string}`, {
      firstName: 'Lena',
      phone: '403 555 8100',
      type: 'WALK_IN',
    });
    expect([change.status, change.body.code]).toEqual([400, 'VALIDATION_FAILED']);
  });
});

describe('4. split payment (calculations §19)', () => {
  it('19.1 split $210.00 = $100 cash + $110 card: one transaction, one receipt', async () => {
    const s = await sale210();
    expect(s.total).toBe('210.00');
    const before = await t.prisma.documentCounter.findUniqueOrThrow({ where: { key: 'RECEIPT' } });
    const r = await post(ayesha, `/api/invoices/${s.id}/payments/split`, {
      rows: [
        { method: 'CASH', amount: '100.00' },
        { method: 'CARD', amount: '110.00' },
      ],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      receipt: `R-${before.nextNumber}`,
      amount: '210.00',
      cashRounding: '0.00',
      balanceAfter: '0.00',
      parts: [
        { receipt: `R-${before.nextNumber}`, method: 'CASH', amount: '100.00' },
        { receipt: `R-${before.nextNumber + 1}`, method: 'CARD', amount: '110.00' },
      ],
    });
    const payments = await t.prisma.payment.findMany({
      where: { forInvoiceId: s.id },
      orderBy: { number: 'asc' },
    });
    expect(payments.map((p) => [p.method, p.amount.toFixed(2), p.splitId])).toEqual([
      ['CASH', '100.00', payments[0]!.id],
      ['CARD', '110.00', payments[0]!.id],
    ]);
    // One printed receipt, the first R-number, listing both methods.
    const docs = t.app.get(DocumentsService);
    const html = (await docs.html('receipt', payments[1]!.id)).html;
    expect(html).toContain(`R-${before.nextNumber}`);
    expect(html).toContain('Cash');
    expect(html).toContain('Card');
    expect(html).toContain('210.00');
  });

  it('19.2 Card 110.00 + Cash 100.05 on 210.03 → cash rounding +0.02', async () => {
    const s = await sale([line(ids.cushion, 'DELIVERY')], '154.04');
    expect(s.total).toBe('210.03');
    const r = await post(ayesha, `/api/invoices/${s.id}/payments/split`, {
      rows: [
        { method: 'CARD', amount: '110.00' },
        { method: 'CASH', amount: '100.05' },
      ],
    });
    expect(r.body).toMatchObject({ cashRounding: '0.02', balanceAfter: '0.00', change: '0.00' });
    const cash = await t.prisma.payment.findFirstOrThrow({
      where: { forInvoiceId: s.id, method: 'CASH' },
    });
    expect([cash.amount.toFixed(2), cash.cashRounding.toFixed(2)]).toEqual(['100.03', '0.02']);
  });

  it('refused splits save nothing (all rows in one transaction)', async () => {
    const s = await sale210();
    const counter = async () =>
      (await t.prisma.documentCounter.findUniqueOrThrow({ where: { key: 'RECEIPT' } })).nextNumber;
    const before = await counter();
    for (const rows of [
      [
        { method: 'CARD', amount: '110.00' },
        { method: 'CARD', amount: '110.00' },
      ],
      [
        { method: 'CASH', amount: '10.00' },
        { method: 'CASH', amount: '10.00' },
      ],
      [
        { method: 'CARD', amount: '110.00' },
        { method: 'FINANCE', amount: '50.00' }, // no finance company
      ],
    ]) {
      const r = await post(ayesha, `/api/invoices/${s.id}/payments/split`, { rows });
      expect(r.status, JSON.stringify(r.body)).toBe(409);
    }
    expect(await t.prisma.payment.count({ where: { forInvoiceId: s.id } })).toBe(0);
    expect(await counter()).toBe(before);
  });
});

describe('5. Finance', () => {
  let financeSaleId = '';

  it('Settings → Finance companies: add (Settings permission), same name refused, never deleted', async () => {
    expect(
      (await post(ayesha, '/api/settings/finance-companies', { name: 'Test Finance' })).status,
    ).toBe(403);
    const add = await post(owner, '/api/settings/finance-companies', {
      name: 'Test Finance',
      phone: '(403) 555-0399',
    });
    expect(add.status).toBe(201);
    const twice = await post(owner, '/api/settings/finance-companies', { name: 'test finance' });
    expect(twice.body.code).toBe('DUPLICATE_NAME');
    const off = await owner
      .put(`/api/settings/finance-companies/${add.body.id as string}`)
      .set(APP_HEADER)
      .send({ name: 'Test Finance', isActive: false });
    expect(off.status).toBe(200);
    const forSale = (await get(ayesha, '/api/finance/companies')).body as { name: string }[];
    expect(forSale.map((c) => c.name)).not.toContain('Test Finance');
    await expect(
      t.prisma.financeCompany.delete({ where: { id: add.body.id as string } }),
    ).rejects.toThrow();
    expect(
      await t.prisma.activityLog.count({
        where: { action: { in: ['FINANCE_COMPANY_ADDED', 'FINANCE_COMPANY_CHANGED'] } },
      }),
    ).toBe(2);
  });

  it('19.8 Finance $2,000 + Card $256.45: paid, to collect, mark received, dashboard total', async () => {
    // Milano 1,299.00 + delivery 850.00 = 2,149.00 + GST 107.45 = 2,256.45.
    const s = await sale([line(ids.milano, 'DELIVERY')], '850.00');
    expect(s.total).toBe('2256.45');
    financeSaleId = s.id;
    const tooMuch = await post(ayesha, `/api/invoices/${s.id}/payments/split`, {
      rows: [
        { method: 'FINANCE', amount: '2000.00', financeCompanyId: ids.prairie },
        { method: 'CARD', amount: '300.00' },
      ],
    });
    expect(tooMuch.status).toBe(409); // 19.10
    const r = await post(ayesha, `/api/invoices/${s.id}/payments/split`, {
      rows: [
        {
          method: 'FINANCE',
          amount: '2000.00',
          financeCompanyId: ids.prairie,
          reference: 'PF-7781',
        },
        { method: 'CARD', amount: '256.45' },
      ],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ balanceAfter: '0.00', cashRounding: '0.00' });
    const inv = await get(ayesha, `/api/invoices/${s.id}`);
    expect(inv.body.totals.balance).toBe('0.00');

    // A cashier cannot see the list; the Owner can.
    expect((await get(ayesha, '/api/finance/to-collect')).status).toBe(403);
    const open = await get(owner, '/api/finance/to-collect');
    const row = (
      open.body.rows as {
        id: string;
        company: string;
        amount: string;
        reference: string;
        invoice: { label: string };
        customer: { name: string };
      }[]
    ).find((x) => x.invoice.label === `#${s.number}`)!;
    expect(row).toMatchObject({
      company: 'Prairie Finance (sample)',
      amount: '2000.00',
      reference: 'PF-7781',
      customer: { name: 'Sarah Thompson' },
    });
    const dash = await get(owner, '/api/dashboard/owner');
    expect(dash.body.financeToCollect).toMatchObject({ total: open.body.total });
    expect(Number(dash.body.financeToCollect.total)).toBeGreaterThanOrEqual(2000);

    // Printed (client 2026-12-12): "Payment on <date> using Finance (Company), ref …: $2,000.00".
    const docs = t.app.get(DocumentsService);
    const invoiceHtml = (await docs.html('invoice', s.id)).html;
    expect(invoiceHtml).toMatch(
      /Payment on \w+ \d{1,2}, \d{4} using Finance \(Prairie Finance \(sample\)\), ref PF-7781:<\/td><td class="v">\$2,000\.00/,
    );
    const receiptHtml = (await docs.html('receipt', row.id)).html;
    expect(receiptHtml).toContain('Finance (Prairie Finance (sample))');

    // Mark received closes it (date not in the future), with an Activity log row.
    const future = await post(owner, `/api/finance/${row.id}/received`, {
      receivedOn: '2030-01-01',
    });
    expect(future.body.code).toBe('BAD_DATE');
    const ok = await post(owner, `/api/finance/${row.id}/received`, { receivedOn: '2026-11-26' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const again = await post(owner, `/api/finance/${row.id}/received`, {
      receivedOn: '2026-11-26',
    });
    expect(again.body.code).toBe('ALREADY_RECEIVED');
    const after = (await get(owner, '/api/finance/to-collect')).body as {
      rows: { id: string }[];
    };
    expect(after.rows.map((x) => x.id)).not.toContain(row.id);
    const received = (await get(owner, '/api/finance/to-collect?show=RECEIVED')).body as {
      rows: { id: string; receivedOn: string; receivedBy: string }[];
    };
    expect(received.rows.find((x) => x.id === row.id)).toMatchObject({
      receivedOn: '2026-11-26',
      receivedBy: 'Owner',
    });
    expect(
      await t.prisma.activityLog.count({
        where: { action: 'FINANCE_RECEIVED', entityId: row.id },
      }),
    ).toBe(1);
  });

  it('19.9 Finance is never rounded and never pending; more than owed is refused', async () => {
    const s = await sale([line(ids.cushion)]);
    const pending = await post(ayesha, `/api/invoices/${s.id}/payments`, {
      method: 'FINANCE',
      amount: s.total,
      financeCompanyId: ids.prairie,
      pending: true,
    });
    expect(pending.body.code).toBe('PENDING_ETRANSFER_ONLY');
    const more = await post(ayesha, `/api/invoices/${s.id}/payments`, {
      method: 'FINANCE',
      amount: '100.00',
      financeCompanyId: ids.prairie,
    });
    expect(more.body.code).toBe('FINANCE_TOO_MUCH');
    const ok = await post(ayesha, `/api/invoices/${s.id}/payments`, {
      method: 'FINANCE',
      amount: s.total,
      financeCompanyId: ids.prairie,
    });
    expect(ok.body).toMatchObject({ amount: s.total, cashRounding: '0.00', balanceAfter: '0.00' });
  });

  it('19.12 no returns on a Finance sale; the Owner (PIN) may allow store credit only', async () => {
    // Paid by Finance, picked up.
    const s = await sale([line(ids.cushion)]);
    await post(ayesha, `/api/invoices/${s.id}/payments`, {
      method: 'FINANCE',
      amount: s.total,
      financeCompanyId: ids.prairie,
    });
    const comps = await t.prisma.invoiceLineComponent.findMany({
      where: { line: { invoiceId: s.id } },
    });
    const items = comps.map((c) => ({ componentId: c.id, quantity: c.quantity }));
    const d = await post(owner, `/api/invoices/${s.id}/deliveries`, {
      type: 'PICKUP',
      date: '2026-11-26',
      items,
    });
    await post(owner, `/api/deliveries/${d.body.id as string}/done`, {
      items,
      receivedByName: 'Sarah Thompson',
      fromLocationId: ids.showroom,
    });
    const returnable = await get(ayesha, `/api/invoices/${s.id}/returnable`);
    expect(returnable.body).toMatchObject({ financeSale: true, refundMethods: [] });

    const token = async (who: 'maria' | 'owner') => {
      const r = await post(ayesha, '/api/approvals', {
        approverId: who === 'maria' ? ids.maria : ids.owner,
        pin: who === 'maria' ? '2468' : '1234',
        action: 'RETURN',
        details: { invoice: s.id },
      });
      expect(r.status).toBe(200);
      return r.body.token as string;
    };
    const ret = (approvalToken: string, refundMethod: string) =>
      post(ayesha, '/api/returns', {
        invoiceId: s.id,
        items: items.map((i) => ({ ...i, locationId: ids.showroom })),
        reason: 'Changed mind',
        refundMethod,
        approvalToken,
      });
    const manager = await ret(await token('maria'), 'STORE_CREDIT');
    expect([manager.status, manager.body.code]).toEqual([403, 'FINANCE_NO_RETURNS']);
    const card = await ret(await token('owner'), 'CARD');
    expect(card.body.code).toBe('FINANCE_STORE_CREDIT_ONLY');
    const credit = await ret(await token('owner'), 'STORE_CREDIT');
    expect(credit.status, JSON.stringify(credit.body)).toBe(201);
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'FINANCE_RETURN_ALLOWED', entityId: s.id },
    });
    expect(log.details).toMatchObject({
      kind: 'RETURN',
      approvedBy: 'Owner',
      refund: 'Store credit only',
    });
  });

  it('cancelling a Finance sale: refused, Owner PIN → store credit only', async () => {
    const s = await sale([line(ids.cushion)]);
    await post(ayesha, `/api/invoices/${s.id}/payments`, {
      method: 'FINANCE',
      amount: s.total,
      financeCompanyId: ids.prairie,
    });
    const base = { reason: 'Customer changed mind' };
    const maria = await post(owner, `/api/invoices/${s.id}/cancel`, {
      ...base,
      advance: 'STORE_CREDIT',
      approverId: ids.maria,
      pin: '2468',
    });
    expect([maria.status, maria.body.code]).toEqual([403, 'FINANCE_NO_RETURNS']);
    const ok = await post(owner, `/api/invoices/${s.id}/cancel`, {
      ...base,
      advance: 'STORE_CREDIT',
      approverId: ids.owner,
      pin: '1234',
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ refunds: [], storeCredit: s.total });
    expect(financeSaleId).not.toBe('');
  });
});

describe('cancelled order: the money goes back the way it was paid (2026-12-14, §21)', () => {
  const cancel = (id: string, who: 'owner' | 'maria', body: object = {}) =>
    post(owner, `/api/invoices/${id}/cancel`, {
      reason: 'Customer changed mind',
      approverId: ids[who],
      pin: who === 'owner' ? '1234' : '2468',
      ...body,
    });
  const result = async (id: string) => {
    const refunds = await t.prisma.refund.findMany({
      where: { creditNote: { invoiceId: id } },
      orderBy: { method: 'asc' },
    });
    const cn = await t.prisma.creditNote.findFirstOrThrow({ where: { invoiceId: id } });
    const credit = await t.prisma.storeCreditTransaction.findMany({ where: { sourceId: cn.id } });
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'ORDER_CANCELLED', entityId: id },
    });
    return {
      refunds: refunds
        .map((r) => [r.method, r.amount.toFixed(2), r.cashRounding.toFixed(2)])
        .sort((a, b) => a[0]!.localeCompare(b[0]!)),
      credit: credit.map((c) => c.amount.toFixed(2)),
      log: log.details as Record<string, unknown>,
    };
  };

  it('card + cash: shown before confirming, then each method gets its own money (21.2)', async () => {
    // 45.99 + 154.04 = 200.03 + GST 10.00 = 210.03: card 110.00, cash pays the 100.03 left.
    const s = await sale([line(ids.cushion, 'DELIVERY')], '154.04');
    expect(s.total).toBe('210.03');
    const card = { method: 'CARD', amount: '110.00' };
    expect((await post(ayesha, `/api/invoices/${s.id}/payments`, card)).status).toBe(201);
    const stale = await cancel(s.id, 'maria', { paidShown: '0.00' });
    expect([stale.status, stale.body.code]).toEqual([409, 'PAYMENTS_CHANGED']);
    const cash = { method: 'CASH', amount: '100.03', tendered: '100.05' };
    const paid = await post(ayesha, `/api/invoices/${s.id}/payments`, cash);
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);

    const shown = (await get(owner, `/api/invoices/${s.id}`)).body;
    const split = {
      refunds: [
        { method: 'CARD', label: 'Card', paid: '110.00', cashRounding: '0.00', refund: '110.00' },
        { method: 'CASH', label: 'Cash', paid: '100.03', cashRounding: '0.02', refund: '100.05' },
      ],
      storeCredit: '0.00',
    };
    expect(shown.cancelRefund).toEqual(split);
    const done = await cancel(s.id, 'maria', { paidShown: shown.totals.amountPaid });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject(split);
    const r = await result(s.id);
    expect(r.refunds).toEqual([
      ['CARD', '110.00', '0.00'],
      ['CASH', '100.05', '0.02'],
    ]);
    expect(r.credit).toEqual([]);
    expect(r.log.advance).toBe('Card 110.00 · Cash 100.05 (cash rounding 0.02)');
    expect((await get(owner, `/api/invoices/${s.id}`)).body.cancelRefund).toBeNull();
  });

  it('finance + card + cash: everything becomes store credit, Owner PIN only (21.4, 21.10)', async () => {
    const s = await sale([line(ids.cushion, 'DELIVERY')], '154.04');
    const paid = await post(ayesha, `/api/invoices/${s.id}/payments/split`, {
      rows: [
        { method: 'FINANCE', amount: '50.00', financeCompanyId: ids.prairie },
        { method: 'CARD', amount: '60.00' },
        { method: 'CASH', amount: '100.05' },
      ],
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect((await get(owner, `/api/invoices/${s.id}`)).body.cancelRefund).toEqual({
      refunds: [],
      storeCredit: '210.03',
    });
    const maria = await cancel(s.id, 'maria');
    expect([maria.status, maria.body.code]).toEqual([403, 'FINANCE_NO_RETURNS']);
    const done = await cancel(s.id, 'owner');
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const r = await result(s.id);
    expect([r.refunds, r.credit]).toEqual([[], ['210.03']]);
    expect(r.log).toMatchObject({ advance: 'Store credit 210.03', storeCredit: '210.03' });
    const allowed = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'FINANCE_RETURN_ALLOWED', entityId: s.id },
    });
    expect(allowed.details).toMatchObject({
      kind: 'CANCEL',
      refund: 'Store credit 210.03',
    });
  });

  it('the credit note prints the store credit and the balance after it; a reprint says the same', async () => {
    const customer = await t.prisma.customer.create({
      data: { firstName: 'Nora', lastName: 'Proof', phone: '(403) 555-7099' },
    });
    const printed = async (invoiceId: string) => {
      const cn = await t.prisma.creditNote.findFirstOrThrow({ where: { invoiceId } });
      return (await t.app.get(DocumentsService).html('credit-note', cn.id)).html;
    };
    const cancelled = async (amount: string) => {
      const s = await sale([line(ids.cushion, 'DELIVERY')], '154.01', customer.id);
      await post(ayesha, `/api/invoices/${s.id}/payments`, { method: 'CARD', amount });
      const done = await cancel(s.id, 'owner', { advance: 'STORE_CREDIT' });
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      return s.id;
    };
    const first = await cancelled('150.00');
    expect(await printed(first)).toContain('Store credit $150.00 — balance now $150.00');
    t.clock.advance(MINUTE);
    const second = await cancelled('60.00');
    expect(await printed(second)).toContain('Store credit $60.00 — balance now $210.00');
    expect(await printed(first)).toContain('Store credit $150.00 — balance now $150.00');

    // Nothing became store credit: no such line.
    const s = await sale210();
    await post(ayesha, `/api/invoices/${s.id}/payments`, { method: 'CARD', amount: '60.00' });
    expect((await cancel(s.id, 'maria')).status).toBe(200);
    const html = await printed(s.id);
    expect(html).toContain('Refunded: Card');
    expect(html).not.toContain('Store credit $');
  });

  it('all to store credit: only with the Owner’s PIN (21.7)', async () => {
    const s = await sale210();
    await post(ayesha, `/api/invoices/${s.id}/payments`, { method: 'CARD', amount: '110.00' });
    const all = { advance: 'STORE_CREDIT' };
    const maria = await cancel(s.id, 'maria', all);
    expect([maria.status, maria.body.code]).toEqual([403, 'OWNER_ONLY_STORE_CREDIT']);
    expect((await cancel(s.id, 'owner', all)).status).toBe(200);
    const r = await result(s.id);
    expect([r.refunds, r.credit]).toEqual([[], ['110.00']]);
    expect(r.log).toMatchObject({
      advance: 'Store credit 110.00',
      ownerChose: 'All to store credit',
    });
  });
});
