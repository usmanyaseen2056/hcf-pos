/**
 * Owner testing of real-shop scenarios A1–B6 (2026-12-05), through the API:
 *  1. "Customer takes it now": paid in full → the pickup pieces leave stock in the same transaction.
 *  2. A walk-in may split the payment (A3: 48.29 = $20 card + cash due 28.30); cash rounds only on
 *     the payment that finishes it; an e-Transfer still waiting cannot stand for a walk-in.
 *  3. Mark delivered: an e-Transfer collected at the door can wait as pending until confirmed.
 *  5. Store credit pays at most what the customer has; the rest stays owing; messages show "$1,446.90".
 *  7. "Who can approve a price below the minimum profit": Owner only (default) or Manager or Owner.
 *  9. History names the approver; a refund is its own history line and in the payment summary.
 * No money rule changed (packages/core untouched).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
let ayesha: ReturnType<TestApp['browser']>;
let maria: ReturnType<TestApp['browser']>;
const ids = {
  walkIn: '',
  sarah: '',
  cushion: '',
  milano: '',
  showroom: '',
  owner: '',
  maria: '',
};

const post = (agent: typeof owner, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);
const get = (agent: typeof owner, url: string) => agent.get(url).set(APP_HEADER);

beforeAll(async () => {
  await useOwnTestDatabase('ownerfixes');
  t = await startTestApp();
  owner = t.browser();
  ayesha = t.browser();
  maria = t.browser();
  await signIn(owner, 'owner', 'owner123');
  await signIn(ayesha, 'ayesha', 'ayesha123');
  await signIn(maria, 'maria', 'maria123');
  ids.walkIn = (await t.prisma.customer.findFirstOrThrow({ where: { type: 'WALK_IN' } })).id;
  ids.sarah = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } })).id;
  ids.cushion = (await t.prisma.sku.findUniqueOrThrow({ where: { code: 'ACC-CS-GLD' } })).id;
  ids.milano = (await t.prisma.sku.findUniqueOrThrow({ where: { code: 'MIL-3-GRY' } })).id;
  ids.showroom = (await t.prisma.location.findUniqueOrThrow({ where: { name: 'Showroom' } })).id;
  ids.owner = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })).id;
  ids.maria = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'maria' } })).id;
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const item = (
  skuId: string,
  fulfilment: 'PICKUP' | 'DELIVERY' = 'PICKUP',
  discount = null as object | null,
) => ({
  kind: 'ITEM',
  skuId,
  quantity: 1,
  discount,
  fulfilment,
});

async function sale(customerId: string, lines: object[], extra: object = {}) {
  const r = await post(ayesha, '/api/sales', {
    customerId,
    lines,
    billDiscount: null,
    deliveryCharge: '0',
    ...extra,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { id: string; number: number; total: string };
}

const showroomCushions = async () =>
  (
    await t.prisma.stockLevel.findUniqueOrThrow({
      where: { skuId_locationId: { skuId: ids.cushion, locationId: ids.showroom } },
    })
  ).onHand;

describe('1–2. walk-in: split card + cash, then "Customer takes it now"', () => {
  it('A3: 48.29 → $20 card (stays owing 28.29) → cash due 28.30 finishes it and hands it over', async () => {
    const before = await showroomCushions();
    const s = await sale(ids.walkIn, [item(ids.cushion)]);
    expect(s.total).toBe('48.29');

    const card = await post(ayesha, `/api/invoices/${s.id}/payments`, {
      method: 'CARD',
      amount: '20',
      takeNow: true,
    });
    expect(card.status, JSON.stringify(card.body)).toBe(201);
    expect(card.body).toMatchObject({
      balanceAfter: '28.29',
      cashRounding: '0.00',
      pickedUp: null,
    });
    expect(await showroomCushions()).toBe(before); // not paid in full yet: nothing handed over

    const cash = await post(ayesha, `/api/invoices/${s.id}/payments`, {
      method: 'CASH',
      amount: '28.30',
      tendered: '30',
      takeNow: true,
    });
    expect(cash.status, JSON.stringify(cash.body)).toBe(201);
    // Cash due 28.30: 28.29 goes on the invoice, 0.01 is the recorded rounding (calculations §4).
    expect(cash.body).toMatchObject({
      amount: '28.29',
      cashRounding: '0.01',
      change: '1.70',
      balanceAfter: '0.00',
      pickedUp: expect.stringMatching(/^DN-\d+$/) as string,
    });
    expect(await showroomCushions()).toBe(before - 1);
    const inv = await get(ayesha, `/api/invoices/${s.id}`);
    expect(inv.body.status).toBe('COMPLETED');
    expect(inv.body.lines[0].components[0].deliveredQty).toBe(1);
    expect(inv.body.deliveries[0]).toMatchObject({ type: 'PICKUP', status: 'DONE' });
    const reservations = await t.prisma.stockReservation.findMany({
      where: { component: { line: { invoiceId: s.id } } },
    });
    expect(reservations.map((r) => r.status)).toEqual(['FULFILLED']);
    const moves = await t.prisma.stockMovement.findMany({
      where: { skuId: ids.cushion, reason: 'PICKUP' },
    });
    expect(moves.some((m) => m.qtyChange === -1 && m.locationId === ids.showroom)).toBe(true);
  });

  it('2 Aria chairs, 1 in the Showroom and 1 in the Warehouse → one pickup note from each place', async () => {
    const aria = (await t.prisma.sku.findUniqueOrThrow({ where: { code: 'ARI-DC-BEI' } })).id;
    const levels = async () =>
      Object.fromEntries(
        (
          await t.prisma.stockLevel.findMany({
            where: { skuId: aria },
            include: { location: true },
          })
        ).map((l) => [l.location.name, l.onHand]),
      );
    expect(await levels()).toEqual({ Showroom: 1, Warehouse: 1 });
    const s = await sale(ids.walkIn, [{ ...item(aria), quantity: 2 }]);
    const pay = await post(ayesha, `/api/invoices/${s.id}/payments`, {
      method: 'CARD',
      amount: s.total,
      takeNow: true,
    });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    expect(pay.body.pickedUp).toMatch(/^DN-\d+, DN-\d+$/);
    expect(await levels()).toEqual({ Showroom: 0, Warehouse: 0 });
    const inv = await get(ayesha, `/api/invoices/${s.id}`);
    expect(inv.body.status).toBe('COMPLETED');
  });

  it('without the tick the item stays to pick up; a walk-in e-Transfer cannot wait as pending', async () => {
    const s = await sale(ids.walkIn, [item(ids.cushion)]);
    const pending = await post(ayesha, `/api/invoices/${s.id}/payments`, {
      method: 'ETRANSFER',
      amount: s.total,
      pending: true,
    });
    expect(pending.status).toBe(409);
    expect(pending.body.code).toBe('WALK_IN_PAYS_IN_FULL');
    const card = await post(ayesha, `/api/invoices/${s.id}/payments`, {
      method: 'CARD',
      amount: s.total,
    });
    expect(card.body).toMatchObject({ balanceAfter: '0.00', pickedUp: null });
    const inv = await get(ayesha, `/api/invoices/${s.id}`);
    expect(inv.body.lines[0].components[0].deliveredQty).toBe(0);
  });
});

describe('3. Mark delivered: an e-Transfer collected at the door can wait as pending', () => {
  it('counts only once the Owner or a Manager confirms it', async () => {
    const s = await sale(ids.sarah, [item(ids.cushion, 'DELIVERY')]);
    const comps = await t.prisma.invoiceLineComponent.findMany({
      where: { line: { invoiceId: s.id } },
    });
    const items = comps.map((c) => ({ componentId: c.id, quantity: c.quantity }));
    const d = await post(owner, `/api/invoices/${s.id}/deliveries`, {
      type: 'DELIVERY',
      date: '2026-11-26',
      items,
    });
    expect(d.status).toBe(201);
    const done = await post(ayesha, `/api/deliveries/${d.body.id as string}/done`, {
      items,
      receivedByName: 'Sarah Thompson',
      payDriver: false,
      payment: { method: 'ETRANSFER', amount: s.total, pending: true },
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.payment).toMatchObject({ pending: true, balanceAfter: s.total });
    let inv = await get(ayesha, `/api/invoices/${s.id}`);
    expect(inv.body.totals).toMatchObject({
      amountPaid: '0.00',
      pending: s.total,
      balance: s.total,
    });
    // A Cashier cannot confirm it; Maria (Manager) can.
    const paymentId = inv.body.payments[0].id as string;
    expect((await post(ayesha, `/api/payments/${paymentId}/confirm`, {})).status).toBe(403);
    expect((await post(maria, `/api/payments/${paymentId}/confirm`, {})).status).toBe(200);
    inv = await get(ayesha, `/api/invoices/${s.id}`);
    expect(inv.body.totals).toMatchObject({ amountPaid: s.total, balance: '0.00' });
  });
});

describe('5. store credit pays at most what the customer has', () => {
  it('2,727.90 owing with 1,446.90 credit → pays 1,446.90, 1,281.00 still owing', async () => {
    await t.prisma.storeCreditTransaction.create({
      data: { customerId: ids.sarah, amount: '1446.90', source: 'ADJUSTMENT', note: 'Test credit' },
    });
    // 2 × Milano 1,299.00 = 2,598.00 + GST 129.90 = 2,727.90.
    const s = await sale(ids.sarah, [{ ...item(ids.milano), quantity: 2 }]);
    expect(s.total).toBe('2727.90');
    const tooMuch = await post(ayesha, `/api/invoices/${s.id}/payments`, {
      method: 'STORE_CREDIT',
      amount: '1446.91',
    });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.message).toBe('The customer has $1,446.90 of store credit.');
    const pay = await post(ayesha, `/api/invoices/${s.id}/payments`, {
      method: 'STORE_CREDIT',
      amount: '1446.90',
    });
    expect(pay.body).toMatchObject({ amount: '1446.90', balanceAfter: '1281.00' });
    const profile = await get(ayesha, `/api/customers/${ids.sarah}`);
    expect(profile.body.storeCredit).toBe('0.00');
  });
});

describe('7. who can approve a price below the minimum profit', () => {
  /** Milano 1,299.00 at 60% off = 519.60 < cost 720.00: below the minimum profit. */
  const lowPrice = () => [item(ids.milano, 'PICKUP', { type: 'PERCENT', value: '60' })];

  async function approval(who: 'maria' | 'owner') {
    const priced = await post(ayesha, '/api/sales/price', {
      customerId: ids.sarah,
      lines: lowPrice(),
      billDiscount: null,
      deliveryCharge: '0',
    });
    expect(priced.body.lines[0].check.reasons).toContain('BELOW_PROFIT_FLOOR');
    const r = await post(ayesha, '/api/approvals', {
      approverId: who === 'maria' ? ids.maria : ids.owner,
      pin: who === 'maria' ? '2468' : '1234',
      action: 'SALE_PRICE',
      details: { cart: priced.body.priceKey },
    });
    expect(r.status).toBe(200);
    return { token: r.body.token as string, priced: priced.body as { ownerApprovalOnly: boolean } };
  }

  it('Owner only (default): Maria’s PIN is refused, the Owner’s works; only the Owner is offered', async () => {
    const settings = await get(owner, '/api/settings/discounts');
    expect(settings.body.belowFloorApprover).toBe('OWNER_ONLY');
    const offered = await get(ayesha, '/api/approvals/approvers?ownerOnly=1');
    expect((offered.body as { fullName: string }[]).map((a) => a.fullName)).toEqual(['Owner']);

    const byMaria = await approval('maria');
    expect(byMaria.priced.ownerApprovalOnly).toBe(true);
    const refused = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: lowPrice(),
      billDiscount: null,
      deliveryCharge: '0',
      approvalToken: byMaria.token,
    });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('OWNER_APPROVAL_NEEDED');

    const byOwner = await approval('owner');
    const ok = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: lowPrice(),
      billDiscount: null,
      deliveryCharge: '0',
      approvalToken: byOwner.token,
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
  });

  it('Manager or Owner: Maria may approve it', async () => {
    const saved = await owner.put('/api/settings/discounts').set(APP_HEADER).send({
      minProfitPct: '15',
      belowFloorAction: 'REQUIRE_PIN',
      belowFloorApprover: 'MANAGER_OR_OWNER',
    });
    expect(saved.status).toBe(200);
    const log = await t.prisma.activityLog.findFirst({
      where: { action: 'SETTINGS_CHANGED' },
      orderBy: { id: 'desc' },
    });
    expect(JSON.stringify(log?.details)).toContain('MANAGER_OR_OWNER');
    const byMaria = await approval('maria');
    expect(byMaria.priced.ownerApprovalOnly).toBe(false);
    const ok = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: lowPrice(),
      billDiscount: null,
      deliveryCharge: '0',
      approvalToken: byMaria.token,
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
  });
});

describe('9. history names the approver; the refund is its own line', () => {
  it('Order cancelled · approved by Maria S.; Refund $20.00 to card', async () => {
    const s = await sale(ids.sarah, [item(ids.cushion, 'DELIVERY')]);
    await post(ayesha, `/api/invoices/${s.id}/payments`, { method: 'CARD', amount: '20' });
    // The Owner cancels on this PC; Maria approves with her PIN.
    const c = await post(owner, `/api/invoices/${s.id}/cancel`, {
      reason: 'Customer changed mind',
      advance: 'REFUND',
      refundMethod: 'CARD',
      approverId: ids.maria,
      pin: '2468',
    });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const inv = await get(ayesha, `/api/invoices/${s.id}`);
    const history = inv.body.history as {
      action: string;
      approvedBy: string | null;
      details: Record<string, unknown>;
    }[];
    const cancelled = history.findIndex((h) => h.action === 'ORDER_CANCELLED');
    expect(history[cancelled]).toMatchObject({ approvedBy: 'Maria S.' });
    expect(history[cancelled + 1]).toMatchObject({
      action: 'REFUND_GIVEN',
      details: { refund: '$20.00 to card' },
    });
    expect(inv.body.refunds).toEqual([
      expect.objectContaining({ method: 'Card', amount: '20.00' }),
    ]);
  });
});
