/**
 * "Cancel some pieces" through the API (client 2026-12-28, calculations §22): vectors 22.1–22.4,
 * 22.7–22.10 on invoice 3.1 (Milano 1,299.00 + Oslo 314.10 + delivery 79.00; GST 84.61; 1,776.71),
 * PINs and Owner-only choices, reservations, the delivery list, the documents.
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
  daniel: '',
  milano: '',
  oslo: '',
  owner: '',
  maria: '',
  showroom: '',
  prairie: '',
  driver: '',
};

const post = (agent: typeof owner, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);
const MARIA = () => ({ approverId: ids.maria, pin: '2468' });
const OWNER = () => ({ approverId: ids.owner, pin: '1234' });

beforeAll(async () => {
  await useOwnTestDatabase('cancelpieces');
  t = await startTestApp();
  owner = t.browser();
  ayesha = t.browser();
  await signIn(owner, 'owner', 'owner123');
  await signIn(ayesha, 'ayesha', 'ayesha123');
  const sku = (code: string) => t.prisma.sku.findUniqueOrThrow({ where: { code } });
  ids.sarah = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } })).id;
  ids.daniel = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Daniel' } })).id;
  ids.milano = (await sku('MIL-3-GRY')).id;
  ids.oslo = (await sku('OSL-CT-WAL')).id;
  ids.owner = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })).id;
  ids.maria = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'maria' } })).id;
  ids.showroom = (await t.prisma.location.findUniqueOrThrow({ where: { name: 'Showroom' } })).id;
  ids.prairie = (await t.prisma.financeCompany.findFirstOrThrow()).id;
  ids.driver = (await t.prisma.deliveryPerson.findFirstOrThrow()).id;
  await t.prisma.stockLevel.updateMany({
    where: { skuId: { in: [ids.milano, ids.oslo] } },
    data: { onHand: { increment: 20 } },
  });
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

/** Invoice 3.1 for a customer; returns its id and its two sold pieces. */
async function sale31(customerId = ids.sarah) {
  const s = await post(ayesha, '/api/sales', {
    customerId,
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

/** Hand one piece over (pickup today). */
async function handOver(id: string, componentId: string) {
  const items = [{ componentId, quantity: 1 }];
  const d = await post(owner, `/api/invoices/${id}/deliveries`, {
    type: 'PICKUP',
    date: '2026-12-28',
    items,
  });
  expect(d.status, JSON.stringify(d.body)).toBe(201);
  const done = await post(owner, `/api/deliveries/${d.body.id as string}/done`, {
    items,
    receivedByName: 'Customer',
    fromLocationId: ids.showroom,
  });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
}

const cancelOslo = (id: string, oslo: string, extra: object = {}) =>
  post(owner, `/api/invoices/${id}/cancel-pieces`, {
    items: [{ componentId: oslo, quantity: 1 }],
    reason: 'Item not available',
    ...MARIA(),
    ...extra,
  });

describe('§22 Cancel some pieces', () => {
  it('22.1 card advance 500.00; cancel Oslo → CN 329.81 lowers the balance to 946.90, nothing back', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '500.00' }]);
    // A Cashier (no Returns permission) cannot, as for Cancel order: checked on the server.
    expect((await ayesha.get(`/api/invoices/${inv.id}/cancel-pieces`)).status).toBe(403);
    const options = await owner.get(`/api/invoices/${inv.id}/cancel-pieces`);
    expect(options.status).toBe(200);
    expect(options.body).toMatchObject({ canCancelPieces: true, balance: '1276.71' });
    expect((options.body.pieces as { cancellable: number }[]).map((p) => p.cancellable)).toEqual([
      1, 1,
    ]);

    const preview = await post(owner, `/api/invoices/${inv.id}/cancel-pieces/preview`, {
      items: [{ componentId: inv.oslo, quantity: 1 }],
    });
    expect(preview.body).toMatchObject({
      subtotal: '314.10',
      taxTotal: '15.71',
      total: '329.81',
      toBalance: '329.81',
      back: '0.00',
      newBalance: '946.90',
      refunds: [],
      storeCredit: '0.00',
      deliveryOffered: false,
    });

    const noPin = await post(owner, `/api/invoices/${inv.id}/cancel-pieces`, {
      items: [{ componentId: inv.oslo, quantity: 1 }],
      reason: 'Item not available',
    });
    expect(noPin.body.code).toBe('PIN_REQUIRED');

    const r = await cancelOslo(inv.id, inv.oslo, { totalShown: '329.81' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ total: '329.81', toBalance: '329.81', refunds: [] });

    const after = await t.prisma.invoice.findUniqueOrThrow({
      where: { id: inv.id },
      include: { creditNotes: { include: { lines: true } } },
    });
    // Same invoice, same number, never changed; one credit note for the Oslo only.
    expect([after.number, after.total.toFixed(2), after.status]).toEqual([
      inv.number,
      '1776.71',
      'ISSUED',
    ]);
    expect(after.amountCredited.toFixed(2)).toBe('329.81');
    expect(after.creditNotes).toHaveLength(1);
    expect(after.creditNotes[0]!.reason).toBe('PIECES_CANCELLED');
    expect(after.creditNotes[0]!.lines.map((l) => [l.componentId, l.amount.toFixed(2)])).toEqual([
      [inv.oslo, '314.10'],
    ]);
    const detail = await ayesha.get(`/api/invoices/${inv.id}`);
    expect(detail.body.totals.balance).toBe('946.90');
    expect(detail.body.canCancelPieces).toBe(true); // the Milano is still open

    // The Oslo is no longer reserved, nor on the list of pieces to deliver.
    const res = await t.prisma.stockReservation.findMany({ where: { componentId: inv.oslo } });
    expect(res.map((x) => x.status)).toEqual(['RELEASED']);
    const c = await t.prisma.invoiceLineComponent.findUniqueOrThrow({ where: { id: inv.oslo } });
    expect(c.cancelledQty).toBe(1);
    const d = await post(owner, `/api/invoices/${inv.id}/deliveries`, {
      type: 'PICKUP',
      date: '2026-12-28',
      items: [{ componentId: inv.oslo, quantity: 1 }],
    });
    expect(d.status).toBe(409);
    // No stock movement: the stock never left.
    expect(
      await t.prisma.stockMovement.count({ where: { sourceId: after.creditNotes[0]!.id } }),
    ).toBe(0);
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'PIECES_CANCELLED', entityId: inv.id },
    });
    expect(log.details).toMatchObject({ total: '329.81', reason: 'Item not available' });

    // Again: nothing left to cancel on the Oslo.
    const twice = await cancelOslo(inv.id, inv.oslo);
    expect(twice.body.code).toBe('NOT_CANCELLABLE');
  });

  it('22.2 / 22.7 / 22.8 paid by card; the delivery stays until no piece is left, then only the Owner credits it', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '1776.71' }]);
    // Every piece, nothing delivered → Cancel order instead (rule D).
    const all = await post(owner, `/api/invoices/${inv.id}/cancel-pieces/preview`, {
      items: [
        { componentId: inv.milano, quantity: 1 },
        { componentId: inv.oslo, quantity: 1 },
      ],
    });
    expect(all.body.code).toBe('USE_CANCEL_ORDER');
    // The Milano is still to be delivered: the delivery charge stays.
    const stays = await post(owner, `/api/invoices/${inv.id}/cancel-pieces/preview`, {
      items: [{ componentId: inv.oslo, quantity: 1 }],
      refundDelivery: true,
    });
    expect(stays.body.code).toBe('DELIVERY_STAYS');

    await handOver(inv.id, inv.milano);
    // 22.10: a delivered piece cannot be cancelled (use Return).
    const delivered = await post(owner, `/api/invoices/${inv.id}/cancel-pieces/preview`, {
      items: [{ componentId: inv.milano, quantity: 1 }],
    });
    expect(delivered.body.code).toBe('NOT_CANCELLABLE');
    expect(delivered.body.message).toMatch(/use Return/);

    // 22.7: delivery kept → card 329.81.
    const kept = await post(owner, `/api/invoices/${inv.id}/cancel-pieces/preview`, {
      items: [{ componentId: inv.oslo, quantity: 1 }],
    });
    expect(kept.body).toMatchObject({
      total: '329.81',
      deliveryOffered: true,
      refunds: [{ method: 'CARD', refund: '329.81', cashRounding: '0.00' }],
    });
    // 22.8: the Owner credits the delivery too → 412.76 back on the card; a Manager may not.
    const manager = await cancelOslo(inv.id, inv.oslo, { refundDelivery: true });
    expect(manager.body.code).toBe('OWNER_ONLY_DELIVERY');
    const r = await cancelOslo(inv.id, inv.oslo, { refundDelivery: true, ...OWNER() });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      total: '412.76',
      toBalance: '0.00',
      refunds: [{ method: 'CARD', refund: '412.76' }],
      storeCredit: '0.00',
    });
    const after = await t.prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect([after.status, after.amountPaid.toFixed(2), after.amountCredited.toFixed(2)]).toEqual([
      'COMPLETED',
      '1363.95',
      '412.76',
    ]);
    const note = await t.prisma.creditNote.findFirstOrThrow({
      where: { invoiceId: inv.id },
      include: { lines: true },
    });
    expect(
      note.lines.map((l) => [l.description, l.amount.toFixed(2), l.taxAmount.toFixed(2)]),
    ).toEqual([
      [expect.stringMatching(/Oslo/), '314.10', '15.71'],
      ['Delivery charge', '79.00', '3.95'],
    ]);

    // Printed: the invoice lists the credit note; the credit note says what it was.
    const docs = t.app.get(DocumentsService);
    const invoicePdf = await docs.html('invoice', inv.id);
    expect(invoicePdf.html).toContain(`Credit note CN-${note.number} (pieces cancelled)`);
    const notePdf = await docs.html('credit-note', note.id);
    expect(notePdf.html).toContain('Cancellation (some pieces) — Item not available');
  });

  it('22.3 paid in cash → cash 329.80 back (cash rounding −0.01)', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CASH', amount: '1776.70', tendered: '1800' }]);
    const r = await cancelOslo(inv.id, inv.oslo);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.refunds).toEqual([
      expect.objectContaining({ method: 'CASH', refund: '329.80', cashRounding: '-0.01' }),
    ]);
  });

  it('22.4 store credit 100.00 + card → store credit 100.00 back, card 229.81; only the Owner may keep all as store credit', async () => {
    await t.prisma.storeCreditTransaction.create({
      data: { customerId: ids.daniel, amount: '100.00', source: 'ADJUSTMENT', note: 'Test' },
    });
    const inv = await sale31(ids.daniel);
    await pay(inv.id, [
      { method: 'STORE_CREDIT', amount: '100.00' },
      { method: 'CARD', amount: '1676.71' },
    ]);
    const manager = await cancelOslo(inv.id, inv.oslo, { allToStoreCredit: true });
    expect(manager.body.code).toBe('OWNER_ONLY_STORE_CREDIT');
    const r = await cancelOslo(inv.id, inv.oslo);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      refunds: [{ method: 'CARD', refund: '229.81' }],
      storeCredit: '100.00',
    });
    expect((await ayesha.get(`/api/customers/${ids.daniel}`)).body.storeCredit).toBe('100.00');
  });

  it('22.9 Finance sale → refused for a Manager; the Owner: store credit 329.81 only', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'FINANCE', amount: '1776.71', financeCompanyId: ids.prairie }]);
    const manager = await cancelOslo(inv.id, inv.oslo);
    expect(manager.body.code).toBe('FINANCE_NO_RETURNS');
    const r = await cancelOslo(inv.id, inv.oslo, OWNER());
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ refunds: [], storeCredit: '329.81' });
    expect(await t.prisma.refund.count({ where: { creditNote: { invoiceId: inv.id } } })).toBe(0);
  });

  it('owner 2026-12-28: a piece on a SCHEDULED delivery can be cancelled; it comes off the delivery, an empty delivery is cancelled', async () => {
    const inv = await sale31();
    await pay(inv.id, [{ method: 'CARD', amount: '500.00' }]);
    const d = await post(owner, `/api/invoices/${inv.id}/deliveries`, {
      type: 'DELIVERY',
      date: '2027-01-15',
      deliveryPersonId: ids.driver,
      driverPay: '60.00',
      items: [
        { componentId: inv.milano, quantity: 1 },
        { componentId: inv.oslo, quantity: 1 },
      ],
    });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    const deliveryId = d.body.id as string;
    const number = (await t.prisma.delivery.findUniqueOrThrow({ where: { id: deliveryId } }))
      .number;
    expect((await owner.get(`/api/invoices/${inv.id}`)).body.canCancelPieces).toBe(true);
    const options = await owner.get(`/api/invoices/${inv.id}/cancel-pieces`);
    expect(options.body.pieces).toEqual([
      expect.objectContaining({ cancellable: 1, outForDelivery: 0 }),
      expect.objectContaining({
        cancellable: 1,
        onDelivery: [
          `On delivery DN-${number} (January 15, 2027) — it will be removed from that delivery`,
        ],
      }),
    ]);

    const r = await cancelOslo(inv.id, inv.oslo);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.total).toBe('329.81');
    let delivery = await t.prisma.delivery.findUniqueOrThrow({
      where: { id: deliveryId },
      include: { items: true },
    });
    expect(delivery.status).toBe('SCHEDULED');
    expect(delivery.items.map((x) => x.componentId)).toEqual([inv.milano]);

    // The Milano too (there is a credit note now, so not "Cancel order"): nothing left → cancelled.
    const last = await post(owner, `/api/invoices/${inv.id}/cancel-pieces`, {
      items: [{ componentId: inv.milano, quantity: 1 }],
      reason: 'Customer changed mind',
      ...MARIA(),
    });
    expect(last.status, JSON.stringify(last.body)).toBe(200);
    delivery = await t.prisma.delivery.findUniqueOrThrow({
      where: { id: deliveryId },
      include: { items: true },
    });
    expect([delivery.status, delivery.items.length]).toEqual(['CANCELLED', 0]);
    const history = await t.prisma.deliveryStatusHistory.findMany({
      where: { deliveryId },
      orderBy: { at: 'asc' },
    });
    expect(history.at(-1)).toMatchObject({ status: 'CANCELLED' });
    expect(history.at(-1)!.note).toMatch(/^Pieces cancelled \(CN-\d+\): nothing left to deliver$/);
    const logs = await t.prisma.activityLog.findMany({
      where: { action: 'PIECES_CANCELLED', entityId: inv.id },
    });
    expect(
      logs.map((l) => l.details).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    ).toEqual([
      expect.objectContaining({
        removedFromDeliveries: [
          `1 × Milano Sofa 3-Seater off delivery DN-${number} (January 15, 2027)`,
        ],
        deliveriesCancelled: `DN-${number}`,
      }),
      expect.objectContaining({
        removedFromDeliveries: [
          `1 × Oslo Coffee Table off delivery DN-${number} (January 15, 2027)`,
        ],
      }),
    ]);
    expect((await owner.get(`/api/invoices/${inv.id}`)).body.canCancelPieces).toBe(false);
  });

  it('owner 2026-12-28: pieces OUT FOR DELIVERY are listed but cannot be cancelled; no button when nothing can be', async () => {
    const inv = await sale31();
    const d = await post(owner, `/api/invoices/${inv.id}/deliveries`, {
      type: 'DELIVERY',
      date: '2027-01-15',
      deliveryPersonId: ids.driver,
      driverPay: '60.00',
      items: [
        { componentId: inv.milano, quantity: 1 },
        { componentId: inv.oslo, quantity: 1 },
      ],
    });
    expect(d.status).toBe(201);
    await t.prisma.delivery.update({
      where: { id: d.body.id as string },
      data: { status: 'OUT_FOR_DELIVERY' },
    });
    const options = await owner.get(`/api/invoices/${inv.id}/cancel-pieces`);
    expect(
      (options.body.pieces as { cancellable: number; outForDelivery: number }[]).map((p) => [
        p.cancellable,
        p.outForDelivery,
      ]),
    ).toEqual([
      [0, 1],
      [0, 1],
    ]);
    expect(options.body.canCancelPieces).toBe(false);
    expect((await owner.get(`/api/invoices/${inv.id}`)).body.canCancelPieces).toBe(false);
    const r = await cancelOslo(inv.id, inv.oslo);
    expect(r.body.code).toBe('NOT_CANCELLABLE');
    expect(r.body.message).toMatch(/out for delivery: finish or fail the delivery first/);
  });
});
