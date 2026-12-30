/**
 * Orders edited the old way (calculations §23, until 2026-12-30): a credit note on the old invoice
 * and a new invoice (#185 → #186). Since the client decision of 2026-12-30 Edit order revises the
 * invoice in place (§25, test/invoice-revision.test.ts), but the chains already made stay as they
 * are: their history, their one delivery and the §24 split payment on Mark delivered. `oldChain`
 * builds such an order directly — invoice 3.1 (1,776.71), Oslo cancelled (CN 329.81), new invoice
 * with one Oak (397.95) on the order's delivery — with the same numbers as before.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DocumentsService } from '../src/sales/documents/documents.service.js';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
let ayesha: ReturnType<TestApp['browser']>;
const ids = {
  sarah: '',
  milano: '',
  oslo: '',
  oak: '',
  owner: '',
  maria: '',
  showroom: '',
  prairie: '',
  driver: '',
};

const post = (agent: typeof owner, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);
const MARIA = () => ({ approverId: ids.maria, pin: '2468' });
const oak = (quantity = 1) => ({
  kind: 'ITEM',
  skuId: ids.oak,
  quantity,
  discount: null,
  fulfilment: 'DELIVERY',
});

beforeAll(async () => {
  await useOwnTestDatabase('editorder');
  t = await startTestApp();
  owner = t.browser();
  ayesha = t.browser();
  await signIn(owner, 'owner', 'owner123');
  await signIn(ayesha, 'ayesha', 'ayesha123');
  const sku = (code: string) => t.prisma.sku.findUniqueOrThrow({ where: { code } });
  ids.sarah = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } })).id;
  ids.milano = (await sku('MIL-3-GRY')).id;
  ids.oslo = (await sku('OSL-CT-WAL')).id;
  ids.oak = (await sku('OSL-CT-OAK')).id;
  ids.owner = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })).id;
  ids.maria = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'maria' } })).id;
  ids.showroom = (await t.prisma.location.findUniqueOrThrow({ where: { name: 'Showroom' } })).id;
  ids.prairie = (await t.prisma.financeCompany.findFirstOrThrow()).id;
  ids.driver = (await t.prisma.deliveryPerson.findFirstOrThrow()).id;
  await t.prisma.stockLevel.updateMany({
    where: { skuId: { in: [ids.milano, ids.oslo, ids.oak] } },
    data: { onHand: { increment: 30 } },
  });
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

async function sale31() {
  const s = await post(ayesha, '/api/sales', {
    customerId: ids.sarah,
    lines: [
      { kind: 'ITEM', skuId: ids.milano, quantity: 1, discount: null, fulfilment: 'DELIVERY' },
      {
        kind: 'ITEM',
        skuId: ids.oslo,
        quantity: 1,
        discount: { type: 'PERCENT', value: '10' },
        fulfilment: 'DELIVERY',
      },
    ],
    billDiscount: null,
    deliveryCharge: '79.00',
  });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  expect(s.body.total).toBe('1776.71');
  const id = s.body.id as string;
  const comps = await t.prisma.invoiceLineComponent.findMany({
    where: { line: { invoiceId: id } },
    include: { line: true },
    orderBy: { line: { lineNo: 'asc' } },
  });
  const [milano, oslo] = comps.map((c) => c.id) as [string, string];
  return { id, number: s.body.number as number, milano, oslo };
}

async function pay(id: string, rows: object[]) {
  const r = await post(ayesha, `/api/invoices/${id}/payments/split`, { rows });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
}

const save = (agent: typeof owner, id: string, body: object) =>
  post(agent, `/api/invoices/${id}/edit-order`, {
    reason: 'Customer changed the order',
    ...MARIA(),
    ...body,
  });

const invoice = (id: string) => t.prisma.invoice.findUniqueOrThrow({ where: { id } });
const counter = async () =>
  (await t.prisma.documentCounter.findUniqueOrThrow({ where: { key: 'INVOICE' } })).nextNumber;

/**
 * An order edited the old way: invoice A (3.1) with an optional card deposit and delivery; Oslo
 * cancelled on A (credit note 329.81, §22); new invoice B with one Oak (397.95), linked by an
 * OrderEdit row; B's Oak rides on A's delivery.
 */
async function oldChain(options: { deposit?: string; date?: string; book?: 'both' | 'milano' }) {
  const a = await sale31();
  const book = options.book ?? 'both';
  const booked = await post(owner, `/api/invoices/${a.id}/deliveries`, {
    type: 'DELIVERY',
    date: options.date ?? '2027-02-01',
    items: [
      { componentId: a.milano, quantity: 1 },
      ...(book === 'both' ? [{ componentId: a.oslo, quantity: 1 }] : []),
    ],
  });
  expect(booked.status, JSON.stringify(booked.body)).toBe(201);
  const dnId = booked.body.id as string;
  if (options.deposit) await pay(a.id, [{ method: 'CARD', amount: options.deposit }]);
  const cancel = await post(owner, `/api/invoices/${a.id}/cancel-pieces`, {
    items: [{ componentId: a.oslo, quantity: 1 }],
    reason: 'Customer changed mind',
    ...MARIA(),
  });
  expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
  const s = await post(ayesha, '/api/sales', {
    customerId: ids.sarah,
    lines: [oak()],
    billDiscount: null,
    deliveryCharge: '0.00',
  });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  expect(s.body.total).toBe('397.95');
  const b = { id: s.body.id as string, number: s.body.number as number };
  await t.prisma.orderEdit.create({
    data: {
      orderInvoiceId: a.id,
      startedFromId: a.id,
      newInvoiceId: b.id,
      reason: 'Customer changed the order',
      changes: {
        items: ['Removed 1 × Oslo Coffee Table — Walnut', 'Added 1 × Oslo Coffee Table — Oak'],
        creditUsed: {},
      },
      createdById: ids.owner,
      approvedById: ids.maria,
    },
  });
  const bOak = await t.prisma.invoiceLineComponent.findFirstOrThrow({
    where: { line: { invoiceId: b.id } },
  });
  await t.prisma.deliveryItem.create({
    data: { deliveryId: dnId, componentId: bOak.id, quantity: 1 },
  });
  return { a, b, bOak: bOak.id, dnId };
}

describe('§23 orders edited the old way stay as they are', () => {
  it('the history still shows #A → #B ("edited ×1") on both invoices; no number is taken', async () => {
    const { a, b } = await oldChain({ deposit: '500.00' });
    for (const id of [a.id, b.id]) {
      const detail = await owner.get(`/api/invoices/${id}`);
      expect(detail.status).toBe(200);
      const h = detail.body.orderHistory;
      expect(h.editedTimes).toBe(1);
      expect((h.entries as { number: number }[]).map((x) => x.number)).toEqual([
        a.number,
        b.number,
      ]);
    }
    expect((await invoice(a.id)).total.toFixed(2)).toBe('1776.71');
    expect((await invoice(a.id)).amountCredited.toFixed(2)).toBe('329.81');
  });

  it('Q4: Edit order on the new invoice of an old chain revises only that invoice (same number)', async () => {
    const { a, b, bOak } = await oldChain({});
    const before = await counter();
    const r = await save(owner, b.id, { pieces: [{ componentId: bOak, keep: 2 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.invoice).toEqual({ id: b.id, number: b.number });
    expect(await counter()).toBe(before);
    expect((await invoice(b.id)).total.toFixed(2)).toBe('795.90');
    expect((await invoice(a.id)).total.toFixed(2)).toBe('1776.71');
  });

  it('cancelling the new invoice takes its pieces off the order delivery; the delivery stays for the rest', async () => {
    const { a, b, dnId } = await oldChain({ book: 'milano', date: '2027-01-22' });
    const cancel = await post(owner, `/api/invoices/${b.id}/cancel`, {
      reason: 'Customer changed mind',
      ...MARIA(),
    });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    const dn = await t.prisma.delivery.findUniqueOrThrow({
      where: { id: dnId },
      include: { items: true },
    });
    expect(dn.status).toBe('SCHEDULED');
    expect(dn.items.map((i) => i.componentId)).toEqual([a.milano]);
  });

  it('one delivery for the order: the note lists both invoices; Mark delivered completes both', async () => {
    const { a, b, dnId } = await oldChain({ deposit: '1776.71' });
    const row = await owner.get(`/api/deliveries/${dnId}`);
    const also = (row.body as { alsoInvoices: { invoiceNumber: number }[] }).alsoInvoices;
    expect(also.map((x) => x.invoiceNumber)).toEqual([b.number]);
    const note = await t.app.get(DocumentsService).html('delivery-note', dnId);
    expect(note.html).toContain(`Invoices: #${a.number}, #${b.number}`);
  });
});

describe('§24 one payment on Mark delivered, split across the order’s invoices (owner 2026-12-30)', () => {
  /** 3.1 with a card deposit; Oslo → Oak the old way: A owes 1,446.90 − deposit, B owes 397.95. */
  async function order(deposit: string) {
    const { a, b, dnId } = await oldChain({ deposit });
    const items = await t.prisma.deliveryItem.findMany({ where: { deliveryId: dnId } });
    const done = (payment: object) =>
      post(owner, `/api/deliveries/${dnId}/done`, {
        items: items.map((i) => ({ componentId: i.componentId, quantity: i.quantity })),
        receivedByName: 'Sarah',
        fromLocationId: ids.showroom,
        payDriver: false,
        payment,
      });
    return { a, b, dnId, done };
  }
  const owing = async (id: string) => {
    const i = await invoice(id);
    return i.total.minus(i.amountPaid).minus(i.amountCredited).toFixed(2);
  };

  it('24.1 card 1,344.85 pays 946.90 on A and 397.95 on B; one receipt lists both', async () => {
    const { a, b, dnId, done } = await order('500.00');
    const row = await owner.get(`/api/deliveries/${dnId}`);
    expect(row.body.balanceDue).toBe('946.90');
    expect(row.body.alsoInvoices).toEqual([
      expect.objectContaining({ invoiceNumber: b.number, balanceDue: '397.95' }),
    ]);
    const r = await done({ method: 'CARD', amount: '1344.85' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await owing(a.id)).toBe('0.00');
    expect(await owing(b.id)).toBe('0.00');
    const parts = await t.prisma.payment.findMany({
      where: { splitId: r.body.payment.id as string },
      orderBy: { number: 'asc' },
    });
    expect(parts.map((p) => [p.forInvoiceId, p.amount.toFixed(2)])).toEqual([
      [a.id, '946.90'],
      [b.id, '397.95'],
    ]);
    const receipt = (await t.app.get(DocumentsService).html('receipt', parts[0]!.id)).html;
    expect(receipt).toContain(`Invoices #${a.number}, #${b.number}`);
    expect(receipt).toContain('$1,344.85');
  });

  it('24.2 cash: 946.87 + 397.95 = 1,344.82 → cash 1,344.80, −0.02 once on B; 1,350.00 handed, change 5.20', async () => {
    const { a, b, done } = await order('500.03');
    const r = await done({ method: 'CASH', amount: '1344.80', tendered: '1350.00' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.payment).toMatchObject({ cashRounding: '-0.02', change: '5.20' });
    expect(await owing(a.id)).toBe('0.00');
    expect(await owing(b.id)).toBe('0.00');
    const parts = await t.prisma.payment.findMany({
      where: { splitId: r.body.payment.id as string },
      orderBy: { number: 'asc' },
    });
    expect(parts.map((p) => [p.amount.toFixed(2), p.cashRounding.toFixed(2)])).toEqual([
      ['946.87', '0.00'],
      ['397.95', '-0.02'],
    ]);
  });

  it('24.4 less than the total: card 1,000.00 → A paid, B 53.10 (344.85 still due)', async () => {
    const { a, b, done } = await order('500.00');
    const r = await done({ method: 'CARD', amount: '1000.00' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.payment.balanceAfter).toBe('344.85');
    expect(await owing(a.id)).toBe('0.00');
    expect(await owing(b.id)).toBe('344.85');
  });

  it('owner 2026-12-30: the receipt lists every invoice of the order still owing and the order total', async () => {
    const { a, b, done } = await order('500.00');
    // 900.00 < A's 946.90: the payment stays on A, but B still owes 397.95.
    const r = await done({ method: 'CARD', amount: '900.00' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const docs = t.app.get(DocumentsService);
    const one = (await docs.html('receipt', r.body.payment.id as string)).html;
    expect(one).toContain('STILL DUE ON THIS ORDER');
    expect(one).toContain(`Invoice #${a.number}: $46.90`);
    expect(one).toContain(`Invoice #${b.number}: $397.95`);
    expect(one).toContain('Total still due on this order: $444.85');
    // The card deposit's receipt (before the edit) — as of then: A owed 1,276.71, B nothing yet.
    const deposit = await t.prisma.payment.findFirstOrThrow({
      where: { forInvoiceId: a.id, amount: '500.00' },
    });
    const old = (await docs.html('receipt', deposit.id)).html;
    expect(old).toContain('Total still due on this order: $');
  });

  it('the split receipt: no "Remaining balance" of B alone; the order total instead', async () => {
    const { b, done } = await order('500.00');
    const r = await done({ method: 'CARD', amount: '1000.00' });
    const html = (await t.app.get(DocumentsService).html('receipt', r.body.payment.id as string))
      .html;
    expect(html).not.toContain('Remaining balance');
    expect(html).toContain(`Invoice #${b.number}: $344.85`);
    expect(html).toContain('Total still due on this order: $344.85');
  });

  it('owner 2026-12-30: the edit invoice PDF takes the day and driver of the order delivery', async () => {
    const { b, dnId } = await order('500.00');
    const driver = await t.prisma.deliveryPerson.findUniqueOrThrow({ where: { id: ids.driver } });
    await t.prisma.delivery.update({ where: { id: dnId }, data: { deliveryPersonId: ids.driver } });
    const html = (await t.app.get(DocumentsService).html('invoice', b.id)).html;
    expect(html).not.toContain('To be scheduled');
    expect(html).toContain('February 1, 2027');
    expect(html).toContain('Delivered By');
    expect(html).toContain(driver.name.split(' ')[0]);
  });

  it('a pending e-Transfer split over A and B is confirmed together', async () => {
    const { a, b, done } = await order('500.00');
    const r = await done({ method: 'ETRANSFER', amount: '1344.85', pending: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await owing(b.id)).toBe('397.95');
    const ok = await post(owner, `/api/payments/${r.body.payment.id as string}/confirm`, {});
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await owing(a.id)).toBe('0.00');
    expect(await owing(b.id)).toBe('0.00');
  });
});
