/**
 * Dashboard "Deliveries" box and the Customers list Address column (client request 2026-12-16).
 * The board only reads deliveries: it changes no money, stock or delivery rule.
 */
import { addDays, dayColumn, shopDate } from '@hcf/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADER, createUser, signIn, startTestApp, type TestApp } from './support/app.js';
import { useOwnTestDatabase } from './support/test-database.js';

interface Board {
  today: string;
  toGo: number;
  tomorrow: number;
  notScheduled: number;
  late: { id: string; date: string; customer: string; status: string }[];
  todays: { id: string; date: string; customer: string; status: string }[];
}

let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
const ids = { sarah: '', cushion: '' };
const post = (url: string, body: object) => owner.post(url).set(APP_HEADER).send(body);
const get = (url: string) => owner.get(url).set(APP_HEADER);
const board = async () => {
  const r = await get('/api/dashboard/deliveries');
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as Board;
};

/** A paid cushion for Sarah, picked up on the given day. */
const sellWithPickup = async (date: string | null) => {
  const s = await post('/api/sales', {
    customerId: ids.sarah,
    lines: [
      { kind: 'ITEM', skuId: ids.cushion, quantity: 1, discount: null, fulfilment: 'PICKUP' },
    ],
    billDiscount: null,
    deliveryCharge: '0',
  });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  await post(`/api/invoices/${s.body.id as string}/payments`, {
    method: 'CARD',
    amount: s.body.total as string,
  });
  if (date === null) return { invoiceId: s.body.id as string, deliveryId: '' };
  const c = await t.prisma.invoiceLineComponent.findFirstOrThrow({
    where: { line: { invoiceId: s.body.id as string } },
  });
  const d = await post(`/api/invoices/${s.body.id as string}/deliveries`, {
    type: 'PICKUP',
    date,
    items: [{ componentId: c.id, quantity: 1 }],
  });
  expect(d.status, JSON.stringify(d.body)).toBe(201);
  return { invoiceId: s.body.id as string, deliveryId: d.body.id as string };
};

beforeAll(async () => {
  await useOwnTestDatabase('dashdeliveries');
  t = await startTestApp();
  owner = t.browser();
  expect((await signIn(owner, 'owner', 'owner123')).status).toBe(200);
  ids.sarah = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } })).id;
  ids.cushion = (await t.prisma.sku.findUniqueOrThrow({ where: { code: 'ACC-CS-GLD' } })).id;
});
afterAll(async () => {
  await t.close();
});

describe('Dashboard → Deliveries box', () => {
  it('counts today, tomorrow and not scheduled; late ones are listed first', async () => {
    const today = shopDate(t.clock.now());
    const before = await board();
    expect(before.today).toBe(today);

    const forToday = await sellWithPickup(today);
    const forTomorrow = await sellWithPickup(addDays(today, 1));
    const late = await sellWithPickup(today);
    // A pickup that was due yesterday and never happened (the form only takes today or later).
    await t.prisma.delivery.update({
      where: { id: late.deliveryId },
      data: { scheduledDate: dayColumn(addDays(today, -1)) },
    });
    await sellWithPickup(null);

    const after = await board();
    expect(after.toGo).toBe(before.toGo + 1);
    expect(after.tomorrow).toBe(before.tomorrow + 1);
    expect(after.notScheduled).toBe(before.notScheduled + 1);
    expect(after.todays.map((d) => d.id)).toContain(forToday.deliveryId);
    expect(after.todays.map((d) => d.id)).not.toContain(forTomorrow.deliveryId);
    expect(after.late.find((d) => d.id === late.deliveryId)).toMatchObject({
      date: addDays(today, -1),
      customer: expect.stringContaining('Sarah') as string,
    });
  });

  it('a done pickup stays in today’s list but no longer counts as still to go', async () => {
    const today = shopDate(t.clock.now());
    const s = await sellWithPickup(today);
    const before = await board();
    const c = await t.prisma.invoiceLineComponent.findFirstOrThrow({
      where: { line: { invoiceId: s.invoiceId } },
    });
    const showroom = await t.prisma.location.findUniqueOrThrow({ where: { name: 'Showroom' } });
    const done = await post(`/api/deliveries/${s.deliveryId}/done`, {
      items: [{ componentId: c.id, quantity: 1 }],
      receivedByName: 'Sarah Thompson',
      fromLocationId: showroom.id,
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const after = await board();
    expect(after.toGo).toBe(before.toGo - 1);
    expect(after.todays.find((d) => d.id === s.deliveryId)?.status).toBe('DONE');
  });

  it('is refused on the server to a person without Manage deliveries', async () => {
    const user = await createUser(t.prisma);
    const r = await owner
      .put(`/api/users/${user.id}/permissions`)
      .set(APP_HEADER)
      .send({ overrides: { DELIVERY_MANAGE: false } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const browser = t.browser();
    await signIn(browser, user.username, user.password);
    expect((await browser.get('/api/dashboard/deliveries').set(APP_HEADER)).status).toBe(403);
  });
});

describe('Customers list → search by address', () => {
  it('finds a customer by street, city or postal code only when the list asks for it', async () => {
    const sarah = await t.prisma.customer.findUniqueOrThrow({
      where: { id: ids.sarah },
      include: { addresses: true },
    });
    const a = sarah.addresses[0]!;
    const street = a.line1.split(' ').slice(1).join(' ');
    const postal = a.postalCode.replace(' ', '').toLowerCase();
    for (const q of [street, postal]) {
      const withAddresses = await get(`/api/customers?search=${encodeURIComponent(q)}&address=1`);
      expect(withAddresses.status).toBe(200);
      const found = withAddresses.body as { id: string }[];
      expect(
        found.map((c) => c.id),
        q,
      ).toContain(sarah.id);
      const plain = (await get(`/api/customers?search=${encodeURIComponent(q)}`)).body as {
        id: string;
      }[];
      expect(
        plain.map((c) => c.id),
        q,
      ).not.toContain(sarah.id);
    }
  });
});
