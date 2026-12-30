/**
 * "Edit order" through the API (client 2026-12-29, calculations §23) on invoice 3.1 (Milano
 * 1,299.00 + Oslo 314.10 + delivery 79.00; GST 84.61; 1,776.71): vectors 23.1–23.5, 23.8–23.10,
 * the Finance lock (Q5), the new delivery, three chained edits (the ORDER), an edit started from the
 * oldest invoice, permissions and PINs, the documents, and that a refused edit uses no number.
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
/** A taxable service at 200.00: 200.00 + GST 10.00 = 210.00 (vector 23.2's "item 200.00"). */
const service200 = { kind: 'SERVICE', serviceId: ASSEMBLY, price: '200.00', quantity: 1 };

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
const storeCredit = async () =>
  (
    await t.prisma.storeCreditTransaction.aggregate({
      where: { customerId: ids.sarah },
      _sum: { amount: true },
    })
  )._sum.amount?.toFixed(2) ?? '0.00';
const counter = async () =>
  (await t.prisma.documentCounter.findUniqueOrThrow({ where: { key: 'INVOICE' } })).nextNumber;

describe('§23 Edit order', () => {
  it('23.1 paid by card; Oslo Walnut → Oak: CN 329.81 pays the new invoice 397.95; 68.14 to pay', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '1776.71' }]);
    const creditBefore = await storeCredit();
    // A cashier may start: she sees the whole order, with nothing locked yet.
    const options = await ayesha.get(`/api/invoices/${inv.id}/edit-order`);
    expect(options.status, JSON.stringify(options.body)).toBe(200);
    expect(
      (options.body.lines as { description: string; editable: boolean }[]).map((l) => [
        l.description,
        l.editable,
      ]),
    ).toEqual([
      ['Milano Sofa 3-Seater', true],
      ['Oslo Coffee Table', true],
    ]);
    const body = { pieces: [{ componentId: inv.oslo, keep: 0 }], lines: [oak()] };
    const preview = await post(ayesha, `/api/invoices/${inv.id}/edit-order/preview`, body);
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body).toMatchObject({
      creditTotal: '329.81',
      creditUsed: '329.81',
      toPay: '68.14',
      back: '0.00',
      newInvoice: { totals: { subtotal: '379.00', taxTotal: '18.95', total: '397.95' } },
    });
    expect(preview.body.creditNotes[0]).toMatchObject({
      invoiceNumber: inv.number,
      subtotal: '314.10',
      taxTotal: '15.71',
      total: '329.81',
      used: '329.81',
    });
    // …but she needs the PIN of someone with "Edit order" to save it.
    const noPin = await post(ayesha, `/api/invoices/${inv.id}/edit-order`, {
      ...body,
      reason: 'Customer changed the order',
    });
    expect(noPin.status).toBe(403);
    expect(noPin.body.code).toBe('PIN_REQUIRED');

    const r = await save(ayesha, inv.id, { ...body, shown: { toPay: '68.14', back: '0.00' } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ creditUsed: '329.81', toPay: '68.14', back: '0.00' });
    const fresh = await invoice(r.body.newInvoice.id);
    expect(fresh).toMatchObject({ number: inv.number + 1 });
    expect(fresh.total.toFixed(2)).toBe('397.95');
    expect(fresh.amountPaid.toFixed(2)).toBe('329.81');
    const old = await invoice(inv.id);
    expect(old.amountCredited.toFixed(2)).toBe('329.81');
    expect(old.amountPaid.toFixed(2)).toBe('1446.90');
    const cn = await t.prisma.creditNote.findFirstOrThrow({ where: { invoiceId: inv.id } });
    expect(cn).toMatchObject({ reason: 'ORDER_EDITED', orderEditId: r.body.editId });
    expect(cn.total.toFixed(2)).toBe('329.81');
    const oslo = await t.prisma.invoiceLineComponent.findUniqueOrThrow({ where: { id: inv.oslo } });
    expect(oslo.cancelledQty).toBe(1);
    // The credit went through store credit and was used at once: the balance is as before.
    expect(await storeCredit()).toBe(creditBefore);
    const payment = await t.prisma.payment.findFirstOrThrow({
      where: { forInvoiceId: fresh.id, method: 'STORE_CREDIT' },
    });
    expect(payment.reference).toBe(r.body.creditNotes[0].label);
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'ORDER_EDITED', entityId: fresh.id },
    });
    expect(log.details).toMatchObject({ toPay: '68.14', creditUsed: '329.81' });

    // The documents (Q2 wording).
    const docs = t.app.get(DocumentsService);
    const newDoc = (await docs.html('invoice', fresh.id)).html;
    expect(newDoc).toContain('Order Change For');
    expect(newDoc).toContain(
      `Invoice #${inv.number} (credit note ${cn.number ? `CN-${cn.number}` : ''})`,
    );
    expect(newDoc).toContain(`Credit from invoice #${inv.number} (CN-${cn.number})`);
    const oldDoc = (await docs.html('invoice', inv.id)).html;
    expect(oldDoc).toContain(`credit note CN-${cn.number}, new invoice #${fresh.number}`);
    expect(oldDoc).toContain(`Credit note CN-${cn.number} (order changed)`);
    const cnDoc = (await docs.html('credit-note', cn.id)).html;
    expect(cnDoc).toContain(`Order changed (new invoice #${fresh.number})`);
    expect(cnDoc).toContain(`Used on the new invoice #${fresh.number} (order change)`);
  });

  it('23.2 Oslo off, item 200.00 on: the new invoice is paid by the credit; card 119.81 back', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '1776.71' }]);
    const r = await save(owner, inv.id, {
      pieces: [{ componentId: inv.oslo, keep: 0 }],
      lines: [service200],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ creditUsed: '210.00', toPay: '0.00', back: '119.81' });
    const refund = await t.prisma.refund.findFirstOrThrow({
      where: { creditNoteId: r.body.creditNotes[0].id },
    });
    expect([refund.method, refund.amount.toFixed(2)]).toEqual(['CARD', '119.81']);
    expect((await invoice(r.body.newInvoice.id)).total.toFixed(2)).toBe('210.00');
  });

  it('23.3 card deposit 500.00: the credit lowers the old balance (946.90); the new 397.95 is due', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '500.00' }]);
    const r = await save(owner, inv.id, {
      pieces: [{ componentId: inv.oslo, keep: 0 }],
      lines: [oak()],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ creditUsed: '0.00', toPay: '397.95', back: '0.00' });
    const old = await invoice(inv.id);
    expect(old.total.minus(old.amountPaid).minus(old.amountCredited).toFixed(2)).toBe('946.90');
    expect(await t.prisma.payment.count({ where: { forInvoiceId: r.body.newInvoice.id } })).toBe(0);
  });

  it('23.5 Finance sale: refused for a Manager (no number used); the Owner: 68.14 to pay; the new invoice is Finance-locked (Q5)', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'FINANCE', amount: '1776.71', financeCompanyId: ids.prairie }]);
    const body = { pieces: [{ componentId: inv.oslo, keep: 0 }], lines: [oak()] };
    const before = await counter();
    const manager = await save(owner, inv.id, body);
    expect(manager.status).toBe(403);
    expect(manager.body.code).toBe('FINANCE_NO_RETURNS');
    expect(await counter()).toBe(before);
    expect(await t.prisma.creditNote.count({ where: { invoiceId: inv.id } })).toBe(0);
    const r = await save(owner, inv.id, { ...body, ...OWNER() });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ creditUsed: '329.81', toPay: '68.14' });
    // Paid with the Finance sale's value: no returns there either, without the Owner.
    const returnable = await owner.get(`/api/invoices/${r.body.newInvoice.id}/returnable`);
    expect(returnable.body.financeSale).toBe(true);
  });

  it('23.8 Q4: Oslo × 1 → × 2: no credit note; the extra unit at the sold price and discount (329.81)', async () => {
    const inv = await sale31();
    const r = await save(ayesha, inv.id, { pieces: [{ componentId: inv.oslo, keep: 2 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.creditNotes).toEqual([]);
    expect(r.body.toPay).toBe('329.81');
    const line = await t.prisma.invoiceLine.findFirstOrThrow({
      where: { invoiceId: r.body.newInvoice.id },
    });
    expect([line.unitPrice.toFixed(2), line.discountType, line.lineTotal.toFixed(2)]).toEqual([
      '349.00',
      'PERCENT',
      '314.10',
    ]);
  });

  it('23.9 Oslo re-sold at 299.00 (new discount): CN 329.81; 313.95 paid by it; card 15.86 back', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '1776.71' }]);
    const oslo = await t.prisma.invoiceLineComponent.findUniqueOrThrow({ where: { id: inv.oslo } });
    const r = await save(owner, inv.id, {
      discounts: [{ lineId: oslo.lineId, discount: { type: 'AMOUNT', value: '50.00' } }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ creditUsed: '313.95', toPay: '0.00', back: '15.86' });
  });

  it('23.10 delivered pieces are locked; new items join the scheduled delivery (same day and driver)', async () => {
    const inv = await sale31();
    // Milano handed over (picked up): it cannot change any more.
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
    // Oslo booked on a delivery for January 15 with a driver.
    const booked = await post(owner, `/api/invoices/${inv.id}/deliveries`, {
      type: 'DELIVERY',
      date: '2027-01-15',
      deliveryPersonId: ids.driver,
      items: [{ componentId: inv.oslo, quantity: 1 }],
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const delivery = { id: booked.body.id as string };
    const options = await owner.get(`/api/invoices/${inv.id}/edit-order`);
    expect(options.body.lines[0]).toMatchObject({ editable: false });
    expect(options.body.lines[0].locked).toContain('Return');
    const locked = await save(owner, inv.id, { pieces: [{ componentId: inv.milano, keep: 0 }] });
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe('NOT_CHANGEABLE');

    const r = await save(owner, inv.id, {
      pieces: [{ componentId: inv.oslo, keep: 0 }],
      lines: [oak()],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // Owner 2026-12-29: the Oak joins DN-x (the Oslo came off it) — no new delivery, not cancelled.
    expect(await t.prisma.delivery.count({ where: { invoiceId: r.body.newInvoice.id } })).toBe(0);
    const dn = await t.prisma.delivery.findUniqueOrThrow({
      where: { id: delivery.id },
      include: { items: { include: { component: { include: { line: true } } } } },
    });
    expect(dn.status).toBe('SCHEDULED');
    expect(dn.scheduledDate?.toISOString().slice(0, 10)).toBe('2027-01-15');
    expect(dn.deliveryPersonId).toBe(ids.driver);
    expect(dn.items.map((i) => [i.component.line.invoiceId, i.quantity])).toEqual([
      [r.body.newInvoice.id, 1],
    ]);
    expect(r.body.newDeliveries).toEqual([
      `DN-${dn.number} (invoice #${r.body.newInvoice.number} added)`,
    ]);
  });

  it('owner 2026-12-29: two edits → still one delivery; Mark delivered hands over both invoices; the note lists both', async () => {
    const a = await sale31();
    const booked = await post(owner, `/api/invoices/${a.id}/deliveries`, {
      type: 'DELIVERY',
      date: '2027-01-20',
      deliveryPersonId: ids.driver,
      items: [
        { componentId: a.milano, quantity: 1 },
        { componentId: a.oslo, quantity: 1 },
      ],
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const dnId = booked.body.id as string;
    await pay(a.id, [{ method: 'CARD', amount: '1776.71' }]);
    const e1 = await save(owner, a.id, {
      pieces: [{ componentId: a.oslo, keep: 0 }],
      lines: [oak()],
    });
    expect(e1.status, JSON.stringify(e1.body)).toBe(200);
    const b = e1.body.newInvoice as { id: string; number: number };
    const options = await owner.get(`/api/invoices/${b.id}/edit-order`);
    const bOak = (
      options.body.lines as { invoiceId: string; pieces: { componentId: string }[] }[]
    ).find((l) => l.invoiceId === b.id)!.pieces[0]!.componentId;
    const e2 = await save(owner, b.id, { pieces: [{ componentId: bOak, keep: 2 }] });
    expect(e2.status, JSON.stringify(e2.body)).toBe(200);
    const c = e2.body.newInvoice as { id: string; number: number };
    // One delivery for the whole order: DN of invoice A carries Milano (A), Oak (B), extra Oak (C).
    const open = await t.prisma.delivery.findMany({
      where: { invoiceId: { in: [a.id, b.id, c.id] }, status: { not: 'CANCELLED' } },
    });
    expect(open.map((d) => d.id)).toEqual([dnId]);
    const items = await t.prisma.deliveryItem.findMany({
      where: { deliveryId: dnId },
      include: { component: { include: { line: true } } },
    });
    expect(items.map((i) => i.component.line.invoiceId).sort()).toEqual([a.id, b.id, c.id].sort());
    // Each invoice page shows that delivery.
    for (const id of [b.id, c.id]) {
      const detail = await owner.get(`/api/invoices/${id}`);
      expect(detail.body.deliveries).toEqual([expect.objectContaining({ id: dnId, items: 1 })]);
    }
    // The delivery lists the other invoices and their balance; the note prints them all.
    const row = await owner.get(`/api/deliveries/${dnId}`);
    const also = (row.body as { alsoInvoices: { invoiceNumber: number }[] }).alsoInvoices;
    expect(also.map((x) => x.invoiceNumber)).toEqual([b.number, c.number]);
    const docs = t.app.get(DocumentsService);
    const note = await docs.html('delivery-note', dnId);
    expect(note.html).toContain(`Invoices: #${a.number}, #${b.number}, #${c.number}`);
    // Mark delivered: every piece, of all three invoices, in one go.
    const done = await post(owner, `/api/deliveries/${dnId}/done`, {
      items: items.map((i) => ({ componentId: i.componentId, quantity: i.quantity })),
      receivedByName: 'Sarah',
      fromLocationId: ids.showroom,
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    for (const id of [a.id, c.id]) expect((await invoice(id)).status).toBe('COMPLETED');
    expect((await invoice(b.id)).status).toBe('COMPLETED');
  });

  it('cancelling an edit invoice takes its pieces off the order delivery; the delivery stays for the rest', async () => {
    const a = await sale31();
    const booked = await post(owner, `/api/invoices/${a.id}/deliveries`, {
      type: 'DELIVERY',
      date: '2027-01-22',
      items: [{ componentId: a.milano, quantity: 1 }],
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const e1 = await save(owner, a.id, { lines: [oak()] });
    expect(e1.status, JSON.stringify(e1.body)).toBe(200);
    const b = e1.body.newInvoice as { id: string };
    const cancel = await post(owner, `/api/invoices/${b.id}/cancel`, {
      reason: 'Customer changed mind',
      ...MARIA(),
    });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    const dn = await t.prisma.delivery.findUniqueOrThrow({
      where: { id: booked.body.id as string },
      include: { items: true },
    });
    expect(dn.status).toBe('SCHEDULED');
    expect(dn.items.map((i) => i.componentId)).toEqual([a.milano]);
  });

  it('the ORDER: three chained edits; an edit started from the oldest invoice sees pieces of all of them', async () => {
    const a = await sale31();
    await pay(a.id, [{ method: 'CARD', amount: '1776.71' }]);
    // Edit 1 (from A): Oslo → Oak → invoice B.
    const e1 = await save(owner, a.id, {
      pieces: [{ componentId: a.oslo, keep: 0 }],
      lines: [oak()],
    });
    expect(e1.status, JSON.stringify(e1.body)).toBe(200);
    const b = e1.body.newInvoice.id as string;
    // Edit 2 (from B): sees Milano (A) and Oak (B); adds an Oslo Walnut → invoice C.
    const o2 = await owner.get(`/api/invoices/${b}/edit-order`);
    expect((o2.body.lines as { invoiceId: string }[]).map((l) => l.invoiceId)).toEqual([a.id, b]);
    const e2 = await save(owner, b, {
      lines: [
        { kind: 'ITEM', skuId: ids.oslo, quantity: 1, discount: null, fulfilment: 'DELIVERY' },
      ],
    });
    expect(e2.status, JSON.stringify(e2.body)).toBe(200);
    const c = e2.body.newInvoice.id as string;
    // Edit 3 started from the OLDEST invoice (A): sees A, B and C.
    const o3 = await owner.get(`/api/invoices/${a.id}/edit-order`);
    const lines = o3.body.lines as {
      invoiceId: string;
      description: string;
      pieces: { componentId: string; open: number }[];
    }[];
    expect(lines.map((l) => [l.invoiceId, l.description])).toEqual([
      [a.id, 'Milano Sofa 3-Seater'],
      [b, 'Oslo Coffee Table'],
      [c, 'Oslo Coffee Table'],
    ]);
    // Take the Oak (B) and the Walnut (C) off, add two Oaks: one credit note on each of B and C.
    const e3 = await save(owner, a.id, {
      pieces: [
        { componentId: lines[1]!.pieces[0]!.componentId, keep: 0 },
        { componentId: lines[2]!.pieces[0]!.componentId, keep: 0 },
      ],
      lines: [oak(2)],
    });
    expect(e3.status, JSON.stringify(e3.body)).toBe(200);
    expect(
      (e3.body.creditNotes as { invoiceNumber: number }[]).map((n) => n.invoiceNumber),
    ).toEqual([e1.body.newInvoice.number, e2.body.newInvoice.number]);
    const d = e3.body.newInvoice.id as string;

    // Every invoice of the order shows the same history; the list says "edited ×3".
    for (const id of [a.id, b, c, d]) {
      const detail = await owner.get(`/api/invoices/${id}`);
      expect(detail.status).toBe(200);
      const h = detail.body.orderHistory;
      expect(h.editedTimes).toBe(3);
      expect((h.entries as { number: number }[]).map((x) => x.number)).toEqual([
        a.number,
        e1.body.newInvoice.number,
        e2.body.newInvoice.number,
        e3.body.newInvoice.number,
      ]);
      expect((h.entries as { latest: boolean }[]).map((x) => x.latest)).toEqual([
        false,
        false,
        false,
        true,
      ]);
      expect((h.entries as { current: boolean }[]).findIndex((x) => x.current)).toBe(
        [a.id, b, c, d].indexOf(id),
      );
    }
    for (const [id, number] of [
      [a.id, a.number],
      [b, e1.body.newInvoice.number],
      [c, e2.body.newInvoice.number],
      [d, e3.body.newInvoice.number],
    ] as const) {
      const list = await owner.get(`/api/invoices?search=${number}`);
      const row = (list.body.rows as { id: string; editedTimes?: number }[]).find(
        (r) => r.id === id,
      );
      expect(row?.editedTimes, String(number)).toBe(3);
    }

    // Money of the whole order adds up: owing = Σ totals − Σ credits − Σ paid.
    const all = await t.prisma.invoice.findMany({ where: { id: { in: [a.id, b, c, d] } } });
    const owing = all.reduce(
      (s, i) => s + Number(i.total) - Number(i.amountCredited) - Number(i.amountPaid),
      0,
    );
    // Paid 1,776.71; the order now = Milano + delivery (1,446.90) + 2 Oaks (795.90).
    expect(owing.toFixed(2)).toBe((1446.9 + 795.9 - 1776.71).toFixed(2));
  });
});

describe('§24 one payment on Mark delivered, split across the order’s invoices (owner 2026-12-30)', () => {
  /** 3.1 with a card deposit; Oslo → Oak: A owes 1,276.71 − deposit − 329.81, B owes 397.95. */
  async function order(deposit: string) {
    const a = await sale31();
    const booked = await post(owner, `/api/invoices/${a.id}/deliveries`, {
      type: 'DELIVERY',
      date: '2027-02-01',
      items: [
        { componentId: a.milano, quantity: 1 },
        { componentId: a.oslo, quantity: 1 },
      ],
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    await pay(a.id, [{ method: 'CARD', amount: deposit }]);
    const e = await save(owner, a.id, {
      pieces: [{ componentId: a.oslo, keep: 0 }],
      lines: [oak()],
    });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    const b = e.body.newInvoice as { id: string; number: number };
    const dnId = booked.body.id as string;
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
