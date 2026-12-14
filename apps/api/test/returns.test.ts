/**
 * Phase 07 through the API: the owner's checklist (calculations §7–8 vectors 7.1, 7.2, 7.3b, 8.1),
 * the return window and its Owner override, PINs, refund-method caps, and store credit.
 */
import { roundToNickel } from '@hcf/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDemoSales } from '../src/seed/demo-sales.js';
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
  osloWalnut: '',
  osloOak: '',
  sofaGrey: '',
  owner: '',
  maria: '',
  showroom: '',
  warehouse: '',
};
let sample182 = ''; // Daniel, Oslo Walnut, picked up 20 days ago
let sample183 = ''; // Sarah, vector 3.1, delivered 2 days ago

const post = (agent: typeof owner, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);

beforeAll(async () => {
  await useOwnTestDatabase('returns');
  t = await startTestApp();
  owner = t.browser();
  ayesha = t.browser();
  await signIn(owner, 'owner', 'owner123');
  await signIn(ayesha, 'ayesha', 'ayesha123');
  await seedDemoSales(t.prisma);
  await seedDemoSales(t.prisma); // runs once only
  const sku = (code: string) => t.prisma.sku.findUniqueOrThrow({ where: { code } });
  ids.sarah = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } })).id;
  ids.daniel = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Daniel' } })).id;
  ids.osloWalnut = (await sku('OSL-CT-WAL')).id;
  ids.osloOak = (await sku('OSL-CT-OAK')).id;
  const sofa = await t.prisma.product.findFirstOrThrow({
    where: { name: 'Modern Sofa Set' },
    include: { variants: true },
  });
  ids.sofaGrey = sofa.variants.find((v) => v.name === 'Grey')!.id;
  ids.owner = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })).id;
  ids.maria = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'maria' } })).id;
  ids.showroom = (await t.prisma.location.findUniqueOrThrow({ where: { name: 'Showroom' } })).id;
  ids.warehouse = (await t.prisma.location.findUniqueOrThrow({ where: { name: 'Warehouse' } })).id;
  // More stock: these tests sell several Oslo tables and a sofa set.
  await t.prisma.stockLevel.updateMany({
    where: { skuId: { in: [ids.osloWalnut, ids.osloOak] } },
    data: { onHand: { increment: 10 } },
  });
  const samples = await t.prisma.invoice.findMany({
    where: { notes: { startsWith: 'Sample sale' } },
    orderBy: { number: 'asc' },
  });
  expect(samples).toHaveLength(2);
  [sample182, sample183] = samples.map((s) => s.id) as [string, string];
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

/** A Manager (Maria, PIN 2468) or the Owner (PIN 1234) approves a return of this invoice. */
async function approval(invoiceId: string, who: 'maria' | 'owner' = 'maria') {
  const r = await post(ayesha, '/api/approvals', {
    approverId: who === 'maria' ? ids.maria : ids.owner,
    pin: who === 'maria' ? '2468' : '1234',
    action: 'RETURN',
    details: { invoice: invoiceId },
  });
  expect(r.status).toBe(200);
  return r.body.token as string;
}

/** Sell, pay in full (card unless told), and hand everything over (pickup today). */
async function finishedSale(lines: object[], method: 'CARD' | 'CASH' = 'CARD') {
  const sale = await post(ayesha, '/api/sales', {
    customerId: ids.sarah,
    lines,
    billDiscount: null,
    deliveryCharge: '0',
  });
  expect(sale.body).toMatchObject({ id: expect.any(String) as string });
  const id = sale.body.id as string;
  const pay = await post(ayesha, `/api/invoices/${id}/payments`, {
    method,
    amount:
      method === 'CASH' ? roundToNickel(sale.body.total as string).toFixed(2) : sale.body.total,
    ...(method === 'CASH' ? { tendered: '5000' } : {}),
  });
  expect(pay.status).toBe(201);
  const comps = await t.prisma.invoiceLineComponent.findMany({
    where: { line: { invoiceId: id } },
  });
  const items = comps.map((c) => ({ componentId: c.id, quantity: c.quantity }));
  const d = await post(owner, `/api/invoices/${id}/deliveries`, {
    type: 'PICKUP',
    date: '2026-11-26',
    items,
  });
  expect(d.status).toBe(201);
  const done = await post(owner, `/api/deliveries/${d.body.id as string}/done`, {
    items,
    receivedByName: 'Sarah Thompson',
    fromLocationId: ids.showroom,
  });
  expect(done.status).toBe(200);
  return { id, comps };
}

const pickup = (skuId: string, discount: object | null = null) => ({
  kind: 'ITEM',
  skuId,
  quantity: 1,
  discount,
  fulfilment: 'PICKUP',
});

describe('Phase 07 — returns, exchanges, credit notes, store credit', () => {
  it('the sample sales: #182 past the window, #183 = vector 3.1 delivered and paid', async () => {
    const r = await ayesha.get(`/api/invoices/${sample183}/returnable`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total: '1776.71', balance: '0.00', returnWindowDays: 14 });
    expect((r.body.pieces as { returnable: number }[]).map((p) => p.returnable)).toEqual([1, 1]);
    expect(r.body.refundMethods).toEqual([{ method: 'CARD', label: 'Card', available: '1776.71' }]);
    const old = await ayesha.get(`/api/invoices/${sample182}/returnable`);
    expect(old.body.pieces[0].windowPassed).toBe(true);
  });

  it('1. return the Chair from a full Modern Sofa Set → credit note 757.89 + 37.89 = 795.78 (7.1)', async () => {
    const { id, comps } = await finishedSale([
      {
        kind: 'SET',
        variantId: ids.sofaGrey,
        removedSetItemIds: [],
        setItemQuantities: [],
        quantity: 1,
        discount: null,
        fulfilment: 'PICKUP',
      },
    ]);
    const chair = comps.find((c) => c.pieceName === 'Modern Chair')!;
    const level = () =>
      t.prisma.stockLevel.findUniqueOrThrow({
        where: { skuId_locationId: { skuId: chair.skuId, locationId: ids.showroom } },
      });
    const before = (await level()).onHand;
    const item = {
      componentId: chair.id,
      quantity: 1,
      condition: 'SELLABLE',
      locationId: ids.showroom,
    };

    const preview = await post(ayesha, '/api/returns/preview', { invoiceId: id, items: [item] });
    expect(preview.body).toMatchObject({
      subtotal: '757.89',
      taxTotal: '37.89',
      total: '795.78',
      toBalance: '0.00',
      refund: '795.78',
    });
    // No PIN → refused, nothing saved.
    const refused = await post(ayesha, '/api/returns', {
      invoiceId: id,
      items: [item],
      reason: 'Changed mind',
      refundMethod: 'CARD',
      approvalToken: 'nope',
    });
    expect(refused.status).toBe(403);

    const res = await post(ayesha, '/api/returns', {
      invoiceId: id,
      items: [item],
      reason: 'Changed mind',
      refundMethod: 'CARD',
      approvalToken: await approval(id),
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ total: '795.78', refunded: '795.78', paidOut: '795.78' });
    expect(res.body.creditNote).toMatch(/^CN-\d+$/);
    const cn = await t.prisma.creditNote.findUniqueOrThrow({
      where: { id: res.body.creditNoteId as string },
      include: { lines: true, refunds: true },
    });
    expect([cn.subtotal.toFixed(2), cn.taxTotal.toFixed(2), cn.total.toFixed(2)]).toEqual([
      '757.89',
      '37.89',
      '795.78',
    ]);
    expect(
      cn.lines.map((l) => [l.description, l.amount.toFixed(2), l.taxAmount.toFixed(2)]),
    ).toEqual([['Modern Sofa Set — Modern Chair', '757.89', '37.89']]);
    expect(cn.refunds.map((r) => [r.method, r.amount.toFixed(2)])).toEqual([['CARD', '795.78']]);
    expect((await level()).onHand).toBe(before + 1);
    // The same chair cannot come back twice.
    const again = await post(ayesha, '/api/returns', {
      invoiceId: id,
      items: [item],
      reason: 'Changed mind',
      approvalToken: await approval(id),
    });
    expect(again.body.code).toBe('TOO_MANY');
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'RETURN_RECORDED', entityId: id },
    });
    expect(log.details).toMatchObject({ total: '795.78', approvedBy: ids.maria });
    const pdf = await ayesha.get(`/api/documents/credit-note/${cn.id}.pdf`).buffer(true);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('2. #183: Oslo → 329.81 (to store credit); the rest with delivery → total credited = invoice exactly (7.2, 7.3b)', async () => {
    const r = await ayesha.get(`/api/invoices/${sample183}/returnable`);
    const [milano, oslo] = r.body.pieces as { componentId: string }[];
    const first = await post(ayesha, '/api/returns', {
      invoiceId: sample183,
      items: [{ componentId: oslo!.componentId, quantity: 1, locationId: ids.warehouse }],
      reason: 'Changed mind',
      refundMethod: 'STORE_CREDIT',
      approvalToken: await approval(sample183),
    });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ total: '329.81', refunded: '329.81' });
    expect((await ayesha.get(`/api/customers/${ids.sarah}`)).body.storeCredit).toBe('329.81');
    // The printed credit note is the customer's proof (owner 2026-12-14).
    const note = await t.prisma.creditNote.findFirstOrThrow({
      where: { invoiceId: sample183 },
    });
    const printed = await t.app.get(DocumentsService).html('credit-note', note.id);
    expect(printed.html).toContain('Store credit $329.81 — balance now $329.81');

    const second = await post(ayesha, '/api/returns', {
      invoiceId: sample183,
      items: [{ componentId: milano!.componentId, quantity: 1, locationId: ids.warehouse }],
      reason: 'Other',
      refundDelivery: true,
      refundMethod: 'CARD',
      approvalToken: await approval(sample183),
    });
    expect(second.status).toBe(201);
    expect(second.body.total).toBe('1446.90');
    const inv = await t.prisma.invoice.findUniqueOrThrow({ where: { id: sample183 } });
    expect(inv.amountCredited.toFixed(2)).toBe('1776.71'); // = the invoice total
    expect(inv.total.toFixed(2)).toBe('1776.71'); // the invoice itself never changed
    const notes = await t.prisma.creditNote.findMany({ where: { invoiceId: sample183 } });
    expect(notes.reduce((s, n) => s + Number(n.taxTotal), 0).toFixed(2)).toBe('84.61');
  });

  it('5. the store credit pays a new sale', async () => {
    const sale = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [pickup(ids.osloWalnut)],
      billDiscount: null,
      deliveryCharge: '0',
    });
    const pay = await post(ayesha, `/api/invoices/${sale.body.id as string}/payments`, {
      method: 'STORE_CREDIT',
      amount: '329.81',
    });
    expect(pay.status).toBe(201);
    const inv = await ayesha.get(`/api/invoices/${sale.body.id as string}`);
    expect(inv.body.totals.balance).toBe('36.64'); // 366.45 − 329.81
    expect((await ayesha.get(`/api/customers/${ids.sarah}`)).body.storeCredit).toBe('0.00');
    const history = await ayesha.get(`/api/customers/${ids.sarah}/store-credit`);
    expect((history.body as { amount: string }[]).map((h) => h.amount).sort()).toEqual([
      '-329.81',
      '329.81',
    ]);
  });

  it('3. exchange Oslo Walnut (329.81) for Oslo Oak (397.95) → customer pays 68.14 (8.1)', async () => {
    const { id, comps } = await finishedSale([
      pickup(ids.osloWalnut, { type: 'PERCENT', value: '10' }),
    ]);
    const res = await post(ayesha, '/api/exchanges', {
      return: {
        invoiceId: id,
        items: [{ componentId: comps[0]!.id, quantity: 1, locationId: ids.showroom }],
        reason: 'Wrong size / color',
        approvalToken: await approval(id),
      },
      sale: { lines: [pickup(ids.osloOak)], billDiscount: null, deliveryCharge: '0' },
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ credit: '329.81', customerPays: '68.14', refundDue: '0.00' });
    const n = await ayesha.get(`/api/invoices/${res.body.newInvoiceId as string}`);
    expect([n.body.totals.total, n.body.totals.balance]).toEqual(['397.95', '68.14']);
    expect((await ayesha.get(`/api/customers/${ids.sarah}`)).body.storeCredit).toBe('0.00');
    expect(
      await t.prisma.exchange.count({ where: { creditNoteId: res.body.creditNoteId as string } }),
    ).toBe(1);
  });

  it('4. #182 after the window: blocked for a Manager; the Owner allows it with a reason, logged', async () => {
    const r = await ayesha.get(`/api/invoices/${sample182}/returnable`);
    const item = {
      componentId: r.body.pieces[0].componentId as string,
      quantity: 1,
      locationId: ids.showroom,
    };
    const base = {
      invoiceId: sample182,
      items: [item],
      reason: 'Defect',
      refundMethod: 'STORE_CREDIT',
    };
    const manager = await post(ayesha, '/api/returns', {
      ...base,
      approvalToken: await approval(sample182),
    });
    expect([manager.status, manager.body.code]).toEqual([403, 'RETURN_WINDOW_PASSED']);
    const noReason = await post(ayesha, '/api/returns', {
      ...base,
      approvalToken: await approval(sample182, 'owner'),
    });
    expect(noReason.body.code).toBe('RETURN_WINDOW_PASSED');
    const ok = await post(ayesha, '/api/returns', {
      ...base,
      items: [{ ...item, condition: 'DAMAGED' }],
      overrideReason: 'Leg cracked, good customer',
      approvalToken: await approval(sample182, 'owner'),
    });
    expect(ok.status).toBe(201);
    expect(ok.body.total).toBe('366.45');
    const rec = await t.prisma.returnRecord.findFirstOrThrow({ where: { invoiceId: sample182 } });
    expect([rec.windowOverrideReason, rec.approvedById]).toEqual([
      'Leg cracked, good customer',
      ids.owner,
    ]);
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'RETURN_RECORDED', entityId: sample182 },
    });
    expect(log.details).toMatchObject({ afterWindow: 'Leg cracked, good customer' });
    // Damaged → Damaged stock, waiting for the Owner's decision.
    expect(
      await t.prisma.damagedItem.count({
        where: { source: 'Customer return', skuId: ids.osloWalnut },
      }),
    ).toBe(1);
  });

  it('only delivered pieces; refunds by a method used on the invoice, at most what was paid with it; cash rounded', async () => {
    // Not delivered yet → "Cancel order".
    const open = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [pickup(ids.osloWalnut)],
      billDiscount: null,
      deliveryCharge: '0',
    });
    const comp = await t.prisma.invoiceLineComponent.findFirstOrThrow({
      where: { line: { invoiceId: open.body.id as string } },
    });
    const notDelivered = await post(ayesha, '/api/returns/preview', {
      invoiceId: open.body.id,
      items: [{ componentId: comp.id, quantity: 1 }],
    });
    expect(notDelivered.body).toMatchObject({ code: 'NOT_DELIVERED' });
    expect(notDelivered.body.message).toMatch(/Cancel order/);

    // Paid in cash: no card refund; cash refund 366.45 → 366.45 (already on 5¢), store credit allowed.
    const cash = await finishedSale(
      [pickup(ids.osloWalnut, { type: 'AMOUNT', value: '0.03' })],
      'CASH',
    );
    const c = cash.comps[0]!;
    const item = { componentId: c.id, quantity: 1, locationId: ids.showroom };
    const byCard = await post(ayesha, '/api/returns', {
      invoiceId: cash.id,
      items: [item],
      reason: 'Changed mind',
      refundMethod: 'CARD',
      approvalToken: await approval(cash.id),
    });
    expect(byCard.body.code).toBe('REFUND_METHOD');
    const byCash = await post(ayesha, '/api/returns', {
      invoiceId: cash.id,
      items: [item],
      reason: 'Changed mind',
      refundMethod: 'CASH',
      approvalToken: await approval(cash.id),
    });
    expect(byCash.status).toBe(201);
    // 348.97 + 17.45 = 366.42 owed back; cash pays 366.40 (−0.02 rounding, recorded).
    expect(byCash.body).toMatchObject({
      total: '366.42',
      paidOut: '366.40',
      cashRounding: '-0.02',
    });
  });

  it('the same piece listed twice in one return is refused, and nothing is saved', async () => {
    const sale = await finishedSale([pickup(ids.osloWalnut)]);
    const item = {
      componentId: sale.comps[0]!.id,
      quantity: 1,
      locationId: ids.showroom,
    };
    const twice = await post(ayesha, '/api/returns', {
      invoiceId: sale.id,
      items: [item, { ...item, condition: 'DAMAGED' }],
      reason: 'Changed mind',
      refundMethod: 'CARD',
      approvalToken: await approval(sale.id),
    });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe('DUPLICATE_LINE');
    expect(await t.prisma.creditNote.count({ where: { invoiceId: sale.id } })).toBe(0);
  });

  it('cash rounding (§4): the exact balance in cash, and a cash refund when an order is cancelled', async () => {
    const make = async (off: string) => {
      const s = await post(ayesha, '/api/sales', {
        customerId: ids.sarah,
        lines: [pickup(ids.osloWalnut, { type: 'AMOUNT', value: off })],
        billDiscount: null,
        deliveryCharge: '0',
      });
      expect(s.status, JSON.stringify(s.body)).toBe(201);
      return s.body as { id: string; total: string };
    };
    // 348.99 + 17.45 = 366.44 → cash due 366.45 (+0.01).
    const up = await make('0.01');
    expect(up.total).toBe('366.44');
    const short = await post(ayesha, `/api/invoices/${up.id}/payments`, {
      method: 'CASH',
      amount: '366.44',
      tendered: '366.44',
    });
    expect(short.body.code).toBe('NOT_ENOUGH_CASH');
    const paid = await post(ayesha, `/api/invoices/${up.id}/payments`, {
      method: 'CASH',
      amount: '366.44',
      tendered: '370',
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    const p = await t.prisma.payment.findFirstOrThrow({ where: { forInvoiceId: up.id } });
    expect([p.cashRounding.toFixed(2), p.changeGiven!.toFixed(2)]).toEqual(['0.01', '3.55']);

    const cancel = await post(owner, `/api/invoices/${up.id}/cancel`, {
      reason: 'Customer changed mind',
      advance: 'REFUND',
      approverId: ids.maria,
      pin: '2468',
    });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    const r = await t.prisma.refund.findFirstOrThrow({
      where: { creditNote: { invoiceId: up.id } },
    });
    expect([r.amount.toFixed(2), r.cashRounding.toFixed(2)]).toEqual(['366.45', '0.01']);
  });
});
