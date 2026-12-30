/**
 * Edit order revises the invoice in place (client decision 2026-12-30, calculations §25), on invoice
 * 3.1 (Milano 1,299.00 + Oslo 349.00 −10% + delivery 79.00; GST 84.61; 1,776.71): vectors 25.1–25.12,
 * the stored versions, the money back off the newest payments (Q2), stock and the delivery, the
 * database lock (only inside a revision), permissions, the documents and the reports.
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
  bistro: '',
};
const ASSEMBLY = '7b6c1f0a-5a51-4d0e-9a51-000000000001';

const post = (agent: typeof owner, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);
const MARIA = () => ({ approverId: ids.maria, pin: '2468' });
const OWNER = () => ({ approverId: ids.owner, pin: '1234' });
const oak = (quantity = 1) => ({
  kind: 'ITEM',
  skuId: ids.oak,
  quantity,
  discount: null,
  fulfilment: 'DELIVERY',
});
/** A taxable service at 200.00 (vector 25.2's "item 200.00"). */
const service200 = { kind: 'SERVICE', serviceId: ASSEMBLY, price: '200.00', quantity: 1 };

beforeAll(async () => {
  await useOwnTestDatabase('revision');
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
  ids.bistro = (
    await t.prisma.variant.findFirstOrThrow({
      where: { name: 'Walnut', product: { name: 'Test Bistro Set' } },
    })
  ).id;
  const chairs = await t.prisma.sku.findMany({
    where: { code: { in: ['TST-CHR-WLN', 'TST-TBL-WLN'] } },
  });
  await t.prisma.stockLevel.updateMany({
    where: { skuId: { in: [ids.milano, ids.oslo, ids.oak, ...chairs.map((c) => c.id)] } },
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
  const [milanoLine, osloLine] = comps.map((c) => c.lineId) as [string, string];
  return { id, number: s.body.number as number, milano, oslo, milanoLine, osloLine };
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
const revise = async (id: string, body: object, agent = owner) => {
  const r = await save(agent, id, body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { revisionNo: number; toPay: string; back: string; total: string };
};

const invoice = (id: string) => t.prisma.invoice.findUniqueOrThrow({ where: { id } });
const owing = async (id: string) => {
  const i = await invoice(id);
  return i.total.minus(i.amountPaid).minus(i.amountCredited).toFixed(2);
};
const counter = async () =>
  (await t.prisma.documentCounter.findUniqueOrThrow({ where: { key: 'INVOICE' } })).nextNumber;
const liveLines = (invoiceId: string) =>
  t.prisma.invoiceLine.findMany({
    where: { invoiceId, removedInRevisionId: null },
    orderBy: { lineNo: 'asc' },
  });
const refundsOf = async (invoiceId: string) =>
  (
    await t.prisma.refund.findMany({
      where: { invoiceRevision: { invoiceId } },
      orderBy: { at: 'asc' },
    })
  ).map((r) => [r.method, r.amount.toFixed(2), r.cashRounding.toFixed(2)]);

describe('§25 Edit order revises the invoice in place', () => {
  it('25.1 paid by card; Walnut → Oak: still the same number, 1,844.85, 68.14 to pay; the old version is kept', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '1776.71' }]);
    const before = await counter();
    const body = { pieces: [{ componentId: inv.oslo, keep: 0 }], lines: [oak()] };
    const preview = await post(ayesha, `/api/invoices/${inv.id}/edit-order/preview`, body);
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body).toMatchObject({
      revisionNo: 1,
      before: { total: '1776.71' },
      after: { subtotal: '1757.00', taxTotal: '87.85', total: '1844.85' },
      difference: '68.14',
      toPay: '68.14',
      back: '0.00',
    });
    expect(preview.body.changes).toEqual([
      'Removed 1 × Oslo Coffee Table — Walnut',
      'Added 1 × Oslo Coffee Table — Oak',
    ]);
    // A cashier needs the PIN of someone with "Edit order".
    const noPin = await post(ayesha, `/api/invoices/${inv.id}/edit-order`, {
      ...body,
      reason: 'Customer changed the order',
    });
    expect(noPin.status).toBe(403);
    expect(noPin.body.code).toBe('PIN_REQUIRED');

    const r = await revise(inv.id, { ...body, shown: { toPay: '68.14', back: '0.00' } }, ayesha);
    expect(r).toMatchObject({ revisionNo: 1, total: '1844.85', toPay: '68.14', back: '0.00' });
    expect(await counter()).toBe(before); // no new number
    const i = await invoice(inv.id);
    expect(i).toMatchObject({ number: inv.number, revisionNo: 1 });
    expect([i.subtotal, i.taxTotal, i.total, i.amountPaid].map((d) => d.toFixed(2))).toEqual([
      '1757.00',
      '87.85',
      '1844.85',
      '1776.71',
    ]);
    expect(await owing(inv.id)).toBe('68.14');
    // The Oslo line is kept, hidden; the Oak is a new line.
    const oslo = await t.prisma.invoiceLine.findUniqueOrThrow({ where: { id: inv.osloLine } });
    expect(oslo.removedInRevisionId).not.toBeNull();
    expect((await liveLines(inv.id)).map((l) => [l.lineNo, l.description])).toEqual([
      [1, 'Milano Sofa 3-Seater'],
      [3, 'Oslo Coffee Table'],
    ]);
    // The revision: version 0 as it was, never changed.
    const rev = await t.prisma.invoiceRevision.findFirstOrThrow({ where: { invoiceId: inv.id } });
    expect(rev).toMatchObject({ revisionNo: 1, reason: 'Customer changed the order' });
    expect((rev.previous as { total: string }).total).toBe('1776.71');
    expect((rev.next as { total: string }).total).toBe('1844.85');
    expect([rev.subtotalDelta, rev.taxDelta].map((d) => d.toFixed(2))).toEqual(['64.90', '3.24']);
    await expect(
      t.prisma.invoiceRevision.update({ where: { id: rev.id }, data: { reason: 'x' } }),
    ).rejects.toThrow();
    // Stock: the Walnut no longer reserved, the Oak is.
    const reserved = async (componentId: string) =>
      (
        await t.prisma.stockReservation.aggregate({
          where: { componentId, status: 'ACTIVE' },
          _sum: { quantity: true },
        })
      )._sum.quantity ?? 0;
    expect(await reserved(inv.oslo)).toBe(0);
    const oakComp = await t.prisma.invoiceLineComponent.findFirstOrThrow({
      where: { line: { invoiceId: inv.id, lineNo: 3 } },
    });
    expect(await reserved(oakComp.id)).toBe(1);
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'ORDER_EDITED', entityId: inv.id },
    });
    expect(log.details).toMatchObject({ revision: 1, totalAfter: '1844.85', toPay: '68.14' });
    // The invoice page.
    const page = await owner.get(`/api/invoices/${inv.id}`);
    expect(page.body.revisionNo).toBe(1);
    expect(
      (page.body.lines as { description: string }[]).map(
        (l: { description: string }) => l.description,
      ),
    ).toEqual(['Milano Sofa 3-Seater', 'Oslo Coffee Table']);
    expect(page.body.revisions).toEqual([
      expect.objectContaining({ revisionNo: 0, total: '1776.71', superseded: true }),
      expect.objectContaining({ revisionNo: 1, total: '1844.85', superseded: false }),
    ]);
  });

  it('25.2 Oslo off, a 200.00 service on: 1,656.90; card 119.81 back, off the newest card payment', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '1000.00' }]);
    await pay(inv.id, [{ method: 'CARD', amount: '776.71' }]);
    const r = await revise(inv.id, {
      pieces: [{ componentId: inv.oslo, keep: 0 }],
      lines: [service200],
    });
    expect(r).toMatchObject({ total: '1656.90', toPay: '0.00', back: '119.81' });
    expect(await refundsOf(inv.id)).toEqual([['CARD', '119.81', '0.00']]);
    const allocations = await t.prisma.paymentAllocation.findMany({
      where: { invoiceId: inv.id },
      include: { payment: true },
      orderBy: { payment: { number: 'asc' } },
    });
    expect(allocations.map((a) => a.amount.toFixed(2))).toEqual(['1000.00', '656.90']);
    expect((await invoice(inv.id)).amountPaid.toFixed(2)).toBe('1656.90');
    expect(await owing(inv.id)).toBe('0.00');
  });

  it('25.3 card deposit 500.00; Walnut → Oak: 1,344.85 to pay', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '500.00' }]);
    const r = await revise(inv.id, {
      pieces: [{ componentId: inv.oslo, keep: 0 }],
      lines: [oak()],
    });
    expect(r.toPay).toBe('1344.85');
    expect(await owing(inv.id)).toBe('1344.85');
  });

  it('25.4 25.2 paid in cash (1,776.70): cash 119.80 back, cash rounding −0.01', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CASH', amount: '1776.70', tendered: '1776.70' }]);
    const r = await revise(inv.id, {
      pieces: [{ componentId: inv.oslo, keep: 0 }],
      lines: [service200],
    });
    expect(r.back).toBe('119.81');
    expect(await refundsOf(inv.id)).toEqual([['CASH', '119.80', '-0.01']]);
  });

  it('25.5 Finance sale: a Manager is refused (nothing written); the Owner: 68.14 to pay', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'FINANCE', amount: '1776.71', financeCompanyId: ids.prairie }]);
    const body = { pieces: [{ componentId: inv.oslo, keep: 0 }], lines: [oak()] };
    const manager = await save(owner, inv.id, body);
    expect(manager.status).toBe(403);
    expect(manager.body.code).toBe('FINANCE_NO_RETURNS');
    expect(await t.prisma.invoiceRevision.count({ where: { invoiceId: inv.id } })).toBe(0);
    const r = await revise(inv.id, { ...body, ...OWNER() });
    expect(r.toPay).toBe('68.14');
  });

  it('25.6 25.2 paid by Finance: store credit 119.81, exact', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'FINANCE', amount: '1776.71', financeCompanyId: ids.prairie }]);
    const r = await revise(inv.id, {
      pieces: [{ componentId: inv.oslo, keep: 0 }],
      lines: [service200],
      ...OWNER(),
    });
    expect(r.back).toBe('119.81');
    expect(await refundsOf(inv.id)).toEqual([]);
    const credit = await t.prisma.storeCreditTransaction.findFirstOrThrow({
      where: { source: 'INVOICE_REVISED', customerId: ids.sarah },
      orderBy: { at: 'desc' },
    });
    expect(credit.amount.toFixed(2)).toBe('119.81');
    const finance = await t.prisma.paymentAllocation.findFirstOrThrow({
      where: { invoiceId: inv.id },
    });
    expect(finance.amount.toFixed(2)).toBe('1656.90');
  });

  it('25.7 only a piece taken off a set (Test Bistro chair, paid by card): card 125.12 back; same number', async () => {
    const s = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [
        { kind: 'SET', variantId: ids.bistro, quantity: 1, discount: null, fulfilment: 'PICKUP' },
      ],
      billDiscount: null,
      deliveryCharge: '0',
    });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect(s.body.total).toBe('838.95');
    await pay(s.body.id as string, [{ method: 'CARD', amount: '838.95' }]);
    const chair = await t.prisma.invoiceLineComponent.findFirstOrThrow({
      where: { line: { invoiceId: s.body.id as string }, pieceName: 'Test Bistro Chair' },
    });
    const r = await revise(s.body.id as string, {
      pieces: [{ componentId: chair.id, keep: 3 }],
    });
    expect(r).toMatchObject({ total: '713.83', back: '125.12' });
    expect(await refundsOf(s.body.id as string)).toEqual([['CARD', '125.12', '0.00']]);
    const after = await t.prisma.invoiceLineComponent.findUniqueOrThrow({
      where: { id: chair.id },
    });
    expect([after.quantity, after.allocatedAmount.toFixed(2)]).toEqual([3, '357.47']);
    const line = (await liveLines(s.body.id as string))[0]!;
    expect([line.unitPrice, line.lineTotal].map((d) => d.toFixed(2))).toEqual(['679.84', '679.84']);
  });

  it('25.8 one extra Oslo at the same price and 10%: 2,106.51; 329.80 to pay (GST once)', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '1776.71' }]);
    const r = await revise(inv.id, { pieces: [{ componentId: inv.oslo, keep: 2 }] }, ayesha);
    expect(r).toMatchObject({ total: '2106.51', toPay: '329.80' });
    const line = await t.prisma.invoiceLine.findUniqueOrThrow({ where: { id: inv.osloLine } });
    expect([line.quantity, line.discountAmount.toFixed(2), line.lineTotal.toFixed(2)]).toEqual([
      2,
      '69.80',
      '628.20',
    ]);
  });

  it('25.9 Oslo 10% → 50.00 off: 1,760.85; card 15.86 back', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '1776.71' }]);
    const r = await revise(inv.id, {
      discounts: [{ lineId: inv.osloLine, discount: { type: 'AMOUNT', value: '50.00' } }],
      ...OWNER(),
    });
    expect(r).toMatchObject({ total: '1760.85', back: '15.86' });
    const line = await t.prisma.invoiceLine.findUniqueOrThrow({ where: { id: inv.osloLine } });
    expect([line.discountType, line.discountValue?.toFixed(2), line.lineTotal.toFixed(2)]).toEqual([
      'AMOUNT',
      '50.00',
      '299.00',
    ]);
  });

  it('25.10 a delivered piece is locked; new items join the scheduled delivery (same day, driver)', async () => {
    const inv = await sale31();
    const items = [{ componentId: inv.milano, quantity: 1 }];
    const pickup = await post(owner, `/api/invoices/${inv.id}/deliveries`, {
      type: 'PICKUP',
      date: '2026-12-29',
      items,
    });
    expect(pickup.status, JSON.stringify(pickup.body)).toBe(201);
    const done = await post(owner, `/api/deliveries/${pickup.body.id as string}/done`, {
      items,
      receivedByName: 'Customer',
      fromLocationId: ids.showroom,
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const booked = await post(owner, `/api/invoices/${inv.id}/deliveries`, {
      type: 'DELIVERY',
      date: '2027-01-15',
      deliveryPersonId: ids.driver,
      items: [{ componentId: inv.oslo, quantity: 1 }],
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const locked = await save(owner, inv.id, { pieces: [{ componentId: inv.milano, keep: 0 }] });
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe('NOT_CHANGEABLE');
    await revise(inv.id, { pieces: [{ componentId: inv.oslo, keep: 0 }], lines: [oak()] });
    const dn = await t.prisma.delivery.findUniqueOrThrow({
      where: { id: booked.body.id as string },
      include: { items: { include: { component: { include: { line: true } } } } },
    });
    expect(dn.status).toBe('SCHEDULED');
    expect(dn.items.map((x) => [x.component.line.description, x.component.line.lineNo])).toEqual([
      ['Oslo Coffee Table', 3],
    ]);
    expect(await t.prisma.delivery.count({ where: { invoiceId: inv.id } })).toBe(2);
    // The invoice: partly delivered (the Milano), the rest to come.
    expect((await invoice(inv.id)).status).toBe('PARTIALLY_FULFILLED');
  });

  it('25.11 two revisions: 25.1, the 68.14 paid, then the Oak off → 1,446.90; 397.95 back', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '1776.71' }]);
    await revise(inv.id, { pieces: [{ componentId: inv.oslo, keep: 0 }], lines: [oak()] });
    await pay(inv.id, [{ method: 'CARD', amount: '68.14' }]);
    const oakComp = await t.prisma.invoiceLineComponent.findFirstOrThrow({
      where: { line: { invoiceId: inv.id, lineNo: 3 } },
    });
    const r = await revise(inv.id, { pieces: [{ componentId: oakComp.id, keep: 0 }] });
    expect(r).toMatchObject({ revisionNo: 2, total: '1446.90', back: '397.95' });
    // The 68.14 payment first (newest), then the rest off the first card payment.
    const allocations = await t.prisma.paymentAllocation.findMany({
      where: { invoiceId: inv.id },
      orderBy: { payment: { number: 'asc' } },
    });
    expect(allocations.map((a) => a.amount.toFixed(2))).toEqual(['1446.90', '0.00']);
    const page = await owner.get(`/api/invoices/${inv.id}`);
    expect(
      (page.body.revisions as { revisionNo: number; total: string }[]).map(
        (v: { revisionNo: number; total: string }) => [v.revisionNo, v.total],
      ),
    ).toEqual([
      [0, '1776.71'],
      [1, '1844.85'],
      [2, '1446.90'],
    ]);
  });

  it('25.11 two revisions, the 68.14 NOT paid: 329.81 back', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '1776.71' }]);
    await revise(inv.id, { pieces: [{ componentId: inv.oslo, keep: 0 }], lines: [oak()] });
    const oakComp = await t.prisma.invoiceLineComponent.findFirstOrThrow({
      where: { line: { invoiceId: inv.id, lineNo: 3 } },
    });
    const r = await revise(inv.id, { pieces: [{ componentId: oakComp.id, keep: 0 }] });
    expect(r).toMatchObject({ total: '1446.90', back: '329.81' });
    expect(await owing(inv.id)).toBe('0.00');
  });
});

describe('§25 Give refund: the money back chosen on the refund screen (client 2026-12-30)', () => {
  const off = (inv: { oslo: string }) => ({
    pieces: [{ componentId: inv.oslo, keep: 0 }],
    lines: [service200],
  });
  async function paidByCard() {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '1776.71' }]);
    return inv;
  }

  it('the way it was paid (card 119.81, with reference): a Manager PIN is enough; refund receipt', async () => {
    const inv = await paidByCard();
    const r = await revise(inv.id, {
      ...off(inv),
      refunds: [{ method: 'CARD', amount: '119.81', reference: 'VISA 4242' }],
    });
    expect(r.back).toBe('119.81');
    const refunds = await t.prisma.refund.findMany({
      where: { invoiceRevision: { invoiceId: inv.id } },
    });
    expect(refunds.map((x) => [x.method, x.amount.toFixed(2), x.reference])).toEqual([
      ['CARD', '119.81', 'VISA 4242'],
    ]);
    const rev = await t.prisma.invoiceRevision.findFirstOrThrow({ where: { invoiceId: inv.id } });
    const doc = await t.app.get(DocumentsService).html('refund', rev.id);
    expect(doc.html).toContain('REFUND RECEIPT');
    expect(doc.html).toContain('VISA 4242');
    expect(doc.html).toContain('$119.81');
    expect(doc.html).toContain('$1,656.90');
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'ORDER_EDITED', entityId: inv.id },
    });
    expect((log.details as { back: string }).back).toBe('Card 119.81');
  });

  it('cash instead of card: a Manager is refused (nothing written); the Owner: cash 119.80, −0.01', async () => {
    const inv = await paidByCard();
    const body = { ...off(inv), refunds: [{ method: 'CASH', amount: '119.81' }] };
    const manager = await save(owner, inv.id, body);
    expect(manager.status).toBe(403);
    expect(manager.body.code).toBe('OWNER_ONLY_REFUND_METHOD');
    expect(await t.prisma.invoiceRevision.count({ where: { invoiceId: inv.id } })).toBe(0);
    expect((await invoice(inv.id)).total.toFixed(2)).toBe('1776.71');
    await revise(inv.id, { ...body, ...OWNER() });
    expect(await refundsOf(inv.id)).toEqual([['CASH', '119.80', '-0.01']]);
    // The card payment is what comes off the invoice.
    const a = await t.prisma.paymentAllocation.findFirstOrThrow({ where: { invoiceId: inv.id } });
    expect(a.amount.toFixed(2)).toBe('1656.90');
  });

  it('store credit, or a split card 100.00 + store credit 19.81: Owner only', async () => {
    const inv = await paidByCard();
    const split = {
      ...off(inv),
      refunds: [
        { method: 'CARD', amount: '100.00' },
        { method: 'STORE_CREDIT', amount: '19.81' },
      ],
    };
    expect((await save(owner, inv.id, split)).body.code).toBe('OWNER_ONLY_REFUND_METHOD');
    await revise(inv.id, { ...split, ...OWNER() });
    expect(await refundsOf(inv.id)).toEqual([['CARD', '100.00', '0.00']]);
    const rev = await t.prisma.invoiceRevision.findFirstOrThrow({ where: { invoiceId: inv.id } });
    const credit = await t.prisma.storeCreditTransaction.findFirstOrThrow({
      where: { source: 'INVOICE_REVISED', sourceId: rev.id },
    });
    expect(credit.amount.toFixed(2)).toBe('19.81');
  });

  it('refused: amounts not adding up; a Finance sale by card; rows with nothing to give back', async () => {
    const inv = await paidByCard();
    const short = await save(owner, inv.id, {
      ...off(inv),
      refunds: [{ method: 'CARD', amount: '100.00' }],
    });
    expect(short.status).toBe(409);
    expect(JSON.stringify(short.body)).toContain('add up to 119.81');
    const more = await save(owner, inv.id, {
      pieces: [{ componentId: inv.oslo, keep: 0 }],
      lines: [oak()],
      refunds: [{ method: 'CARD', amount: '10.00' }],
    });
    expect(more.body.code).toBe('NOTHING_BACK');
    const fin = await sale31();
    await pay(fin.id, [{ method: 'FINANCE', amount: '1776.71', financeCompanyId: ids.prairie }]);
    const card = await save(owner, fin.id, {
      ...off(fin),
      ...OWNER(),
      refunds: [{ method: 'CARD', amount: '119.81' }],
    });
    expect(JSON.stringify(card.body)).toContain('store credit only');
    expect(await t.prisma.invoiceRevision.count({ where: { invoiceId: fin.id } })).toBe(0);
    await revise(fin.id, {
      ...off(fin),
      ...OWNER(),
      refunds: [{ method: 'STORE_CREDIT', amount: '119.81' }],
    });
  });
});

describe('§25 the rules around it', () => {
  it('the delivery charge stays; nothing changed; nothing left; a pending e-Transfer', async () => {
    const inv = await sale31();
    const delivery = await save(owner, inv.id, { lines: [oak()], deliveryCharge: '20.00' });
    expect(delivery.body.code).toBe('DELIVERY_CHARGE_STAYS');
    const nothing = await save(owner, inv.id, {});
    expect(nothing.body.code).toBe('NOTHING_CHANGED');
    const empty = await save(owner, inv.id, {
      pieces: [
        { componentId: inv.oslo, keep: 0 },
        { componentId: inv.milano, keep: 0 },
      ],
    });
    expect(empty.body.code).toBe('NOTHING_LEFT');
    const p = await post(ayesha, `/api/invoices/${inv.id}/payments`, {
      method: 'ETRANSFER',
      amount: '100.00',
      pending: true,
    });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    const pending = await save(owner, inv.id, { pieces: [{ componentId: inv.oslo, keep: 0 }] });
    expect(pending.body.code).toBe('PENDING_PAYMENT');
  });

  it('the database keeps lines and totals frozen outside a revision; a payment is never lowered by hand', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '100.00' }]);
    await expect(
      t.prisma.invoice.update({ where: { id: inv.id }, data: { total: '1.00' } }),
    ).rejects.toThrow(/INVOICE_FROZEN/);
    await expect(
      t.prisma.invoiceLine.update({ where: { id: inv.osloLine }, data: { quantity: 3 } }),
    ).rejects.toThrow(/INVOICE_FROZEN/);
    const a = await t.prisma.paymentAllocation.findFirstOrThrow({ where: { invoiceId: inv.id } });
    await expect(
      t.prisma.paymentAllocation.update({
        where: { paymentId_invoiceId: { paymentId: a.paymentId, invoiceId: inv.id } },
        data: { amount: '50.00' },
      }),
    ).rejects.toThrow(/ALLOCATION_FROZEN/);
  });

  it('Cancel some pieces and Cancel order see only the current version', async () => {
    const inv = await sale31();
    await revise(inv.id, { pieces: [{ componentId: inv.oslo, keep: 0 }], lines: [oak()] });
    const cancel = await owner.get(`/api/invoices/${inv.id}/cancel-pieces`);
    expect(
      (cancel.body.pieces as { description: string }[]).map(
        (p: { description: string }) => p.description,
      ),
    ).toEqual(['Milano Sofa 3-Seater', 'Oslo Coffee Table']);
    expect(cancel.body.pieces[1].code).toBe('OSL-CT-OAK');
    const options = await owner.get(`/api/invoices/${inv.id}/edit-order`);
    expect((options.body.lines as { code: string }[]).map((l: { code: string }) => l.code)).toEqual(
      ['MIL-3-GRY', 'OSL-CT-OAK'],
    );
  });
});

describe('§25 printed documents', () => {
  it('"Revised <date> (revision 1)" under the number; old versions print as SUPERSEDED', async () => {
    const inv = await sale31();
    await revise(inv.id, { pieces: [{ componentId: inv.oslo, keep: 0 }], lines: [oak()] });
    const docs = t.app.get(DocumentsService);
    const html = (await docs.html('invoice', inv.id)).html;
    expect(html).toContain('Invoice Number');
    expect(html).toContain(String(inv.number));
    expect(html).toContain('Revised');
    expect(html).toMatch(/[A-Z][a-z]+ \d{1,2}, 2026 \(revision 1\)/);
    expect(html).toContain('OSL-CT-OAK');
    expect(html).not.toContain('OSL-CT-WAL');
    expect(html).toContain('$1,844.85');
    const rev = await t.prisma.invoiceRevision.findFirstOrThrow({ where: { invoiceId: inv.id } });
    const oldDoc = await docs.html('invoice-version', rev.id);
    expect(oldDoc.footer).toBe(`INVOICE #${inv.number} — SUPERSEDED`);
    const old = oldDoc.html;
    expect(old).toContain('SUPERSEDED');
    expect(old).toContain('replaced by revision 1 on');
    expect(old).toContain('OSL-CT-WAL');
    expect(old).toContain('$1,776.71');
    expect(rev.revisionNo).toBe(1);
    // The invoice page links each superseded version to its print; the list says "revised ×1".
    const detail = await owner.get(`/api/invoices/${inv.id}`);
    expect(
      (detail.body.revisions as { revisionNo: number; documentId: string | null }[]).map((r) => [
        r.revisionNo,
        r.documentId,
      ]),
    ).toEqual([
      [0, rev.id],
      [1, null],
    ]);
    const list = await owner.get(`/api/invoices?search=${inv.number}`);
    expect(
      (list.body.rows as { id: string; revisionNo?: number }[]).find((r) => r.id === inv.id)
        ?.revisionNo,
    ).toBe(1);
  });
});

describe('§25 reports: the difference on the revision day (25.12)', () => {
  it('sold in December, revised in January: December unchanged, January +64.90 sales / +3.24 GST', async () => {
    t.clock.set('2026-12-20T18:00:00Z');
    await signIn(owner, 'owner', 'owner123');
    await signIn(ayesha, 'ayesha', 'ayesha123');
    const inv = await sale31();
    const december = { from: '2026-12-20', to: '2026-12-20' };
    const sales = async (p: { from: string; to: string }) =>
      (await owner.get(`/api/reports/sales?from=${p.from}&to=${p.to}`)).body as {
        totals: { sales: string; gst: string; invoices: number };
      };
    const gst = async (p: { from: string; to: string }) =>
      (await owner.get(`/api/reports/gst?from=${p.from}&to=${p.to}`)).body as {
        collected: string;
        lines: { revisions: { count: number; base: string; gst: string } };
      };
    const decBefore = await sales(december);
    t.clock.set('2027-01-05T18:00:00Z');
    await signIn(owner, 'owner', 'owner123');
    await signIn(ayesha, 'ayesha', 'ayesha123');
    await revise(inv.id, { pieces: [{ componentId: inv.oslo, keep: 0 }], lines: [oak()] });
    const january = { from: '2027-01-05', to: '2027-01-05' };
    expect(await sales(december)).toMatchObject({ totals: decBefore.totals });
    const jan = await sales(january);
    expect(jan.totals).toMatchObject({ sales: '64.90', gst: '3.24', invoices: 0 });
    const g = await gst(january);
    expect(g.collected).toBe('3.24');
    expect(g.lines.revisions).toEqual({ count: 1, base: '64.90', gst: '3.24' });
    const decGst = await gst(december);
    expect(decGst.lines.revisions.count).toBe(0);
    t.clock.set('2026-11-26T18:00:00Z');
    await signIn(owner, 'owner', 'owner123');
    await signIn(ayesha, 'ayesha', 'ayesha123');
  });
});
