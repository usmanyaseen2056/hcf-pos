/**
 * Service lines (client 2026-12-13, calculations §20): Assembly, Price adjustment … on a sale and
 * an estimate. No stock, no cost; GST once per invoice; money off only with APPROVE_DISCOUNT and
 * never below $0; a service cannot be returned; a refund is never more than what was paid.
 */
import { money, sum, shopDate } from '@hcf/core';
import { extractText, getDocumentProxy } from 'unpdf';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedBase } from '../src/seed/base.js';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
type Agent = ReturnType<TestApp['browser']>;
let owner: Agent;
let maria: Agent;
let ayesha: Agent;
const ids = { sarah: '', milano: '', maria: '', assembly: '', adjustment: '', showroom: '' };
let today = '';

beforeAll(async () => {
  await useOwnTestDatabase('services');
  t = await startTestApp();
  [owner, maria, ayesha] = [t.browser(), t.browser(), t.browser()];
  await signIn(owner, 'owner', 'owner123');
  await signIn(maria, 'maria', 'maria123');
  await signIn(ayesha, 'ayesha', 'ayesha123');
  const p = t.prisma;
  ids.sarah = (await p.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } })).id;
  ids.maria = (await p.user.findFirstOrThrow({ where: { username: 'maria' } })).id;
  ids.milano = (await p.sku.findUniqueOrThrow({ where: { code: 'MIL-3-GRY' } })).id;
  ids.showroom = (await p.location.findFirstOrThrow({ where: { name: 'Showroom' } })).id;
  ids.assembly = (await p.service.findUniqueOrThrow({ where: { name: 'Assembly' } })).id;
  ids.adjustment = (await p.service.findUniqueOrThrow({ where: { name: 'Price adjustment' } })).id;
  await p.stockLevel.updateMany({
    where: { skuId: ids.milano },
    data: { onHand: { increment: 20 } },
  });
  const settings = await p.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
  today = shopDate(new Date(), settings.timeZone);
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const post = (agent: Agent, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);
const put = (agent: Agent, url: string, body: object) => agent.put(url).set(APP_HEADER).send(body);

const sofa = { kind: 'ITEM', get skuId() { return ids.milano; }, quantity: 1, discount: null, fulfilment: 'PICKUP' }; // prettier-ignore
const service = (serviceId: string, price: string, note: string | null = null) => ({
  kind: 'SERVICE',
  serviceId,
  price,
  note,
  quantity: 1,
  discount: null,
  fulfilment: 'PICKUP',
});
const cart = (lines: object[], extra: object = {}) => ({
  customerId: ids.sarah,
  lines,
  billDiscount: null,
  deliveryCharge: '0',
  ...extra,
});
const price = (agent: Agent, lines: object[], extra: object = {}) =>
  post(agent, '/api/sales/price', cart(lines, extra));
const sell = async (agent: Agent, lines: object[], extra: object = {}) => {
  const r = await post(agent, '/api/sales', cart(lines, extra));
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { id: string; total: string };
};
const pdfText = async (kind: string, id: string) => {
  const res = await owner.get(`/api/documents/${kind}/${id}.pdf`).buffer(true);
  const doc = await getDocumentProxy(new Uint8Array(res.body as Buffer));
  return (await extractText(doc, { mergePages: true })).text.replace(/\s+/g, ' ');
};
const approval = async (action: string, details: object) => {
  const r = await post(ayesha, '/api/approvals', {
    approverId: ids.maria,
    pin: '2468',
    action,
    details,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.token as string;
};
/** Pay by card and hand everything over. */
const payAndPickUp = async (id: string, total: string) => {
  const paid = await post(owner, `/api/invoices/${id}/payments`, { method: 'CARD', amount: total });
  expect(paid.status).toBe(201);
  const comps = await t.prisma.invoiceLineComponent.findMany({
    where: { line: { invoiceId: id } },
  });
  const items = comps.map((c) => ({ componentId: c.id, quantity: c.quantity }));
  const d = await post(owner, `/api/invoices/${id}/deliveries`, {
    type: 'PICKUP',
    date: today,
    items,
  });
  expect(d.status).toBe(201);
  const done = await post(owner, `/api/deliveries/${d.body.id as string}/done`, {
    items,
    receivedByName: 'Sarah Thompson',
    fromLocationId: ids.showroom,
  });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  return comps[0]!.id;
};
const returnSofa = async (id: string, componentId: string) => {
  const r = await post(ayesha, '/api/returns', {
    invoiceId: id,
    items: [{ componentId, quantity: 1, condition: 'SELLABLE', locationId: ids.showroom }],
    reason: 'Changed mind',
    refundMethod: 'CARD',
    approvalToken: await approval('RETURN', { invoice: id }),
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { total: string; refunded: string; creditNoteId: string };
};
const invoiceOf = (id: string) =>
  t.prisma.invoice.findUniqueOrThrow({
    where: { id },
    include: { lines: { orderBy: { lineNo: 'asc' }, include: { components: true } } },
  });
const amounts = (i: Awaited<ReturnType<typeof invoiceOf>>) =>
  [i.subtotal, i.taxTotal, i.total].map((x) => x.toFixed(2));

describe('Settings → Services', () => {
  it('Assembly and Price adjustment are there; seeding again neither doubles nor resets them', async () => {
    const list = await owner.get('/api/settings/services');
    expect(list.body).toEqual([
      expect.objectContaining({ name: 'Assembly', defaultPrice: '75.00', isTaxable: true, allowNegative: false, isActive: true }), // prettier-ignore
      expect.objectContaining({ name: 'Price adjustment', defaultPrice: '0.00', allowNegative: true }), // prettier-ignore
    ]);
    const body = { name: 'Assembly at home', defaultPrice: '80', isTaxable: true, isActive: true };
    expect((await put(owner, `/api/settings/services/${ids.assembly}`, body)).status).toBe(200);
    await seedBase(t.prisma);
    expect(await t.prisma.service.count()).toBe(2);
    const kept = await t.prisma.service.findUniqueOrThrow({ where: { id: ids.assembly } });
    expect([kept.name, kept.defaultPrice.toFixed(2)]).toEqual(['Assembly at home', '80.00']);
    await put(owner, `/api/settings/services/${ids.assembly}`, {
      ...body,
      name: 'Assembly',
      defaultPrice: '75.00',
    });
  });

  it('add, change, inactive; the same name is refused; "may be negative" cannot be switched on', async () => {
    const made = await post(owner, '/api/settings/services', {
      name: 'Old sofa removal',
      defaultPrice: '40.00',
      isTaxable: false,
      isActive: true,
      allowNegative: true,
    });
    expect(made.status).toBe(201);
    const id = made.body.id as string;
    const row = await t.prisma.service.findUniqueOrThrow({ where: { id } });
    expect([row.allowNegative, row.isTaxable]).toEqual([false, false]);
    const same = await post(owner, '/api/settings/services', {
      name: 'old SOFA removal',
      defaultPrice: '1',
      isTaxable: true,
    });
    expect([same.status, same.body.code]).toEqual([409, 'DUPLICATE_NAME']);
    const bad = await post(owner, '/api/settings/services', {
      name: 'X',
      defaultPrice: '-5',
      isTaxable: true,
    });
    expect(bad.status).toBe(400);
    await put(owner, `/api/settings/services/${id}`, {
      name: 'Old sofa removal',
      defaultPrice: '40.00',
      isTaxable: false,
      isActive: false,
    });
    const offered = (await ayesha.get('/api/sales/services')).body as { name: string }[];
    expect(offered.map((s) => s.name)).toEqual(['Assembly', 'Price adjustment']);
    expect((await price(ayesha, [service(id, '40')])).body.code).toBe('NOT_FOR_SALE');
    expect(
      await t.prisma.activityLog.count({
        where: { entityId: id, action: { in: ['SERVICE_ADDED', 'SERVICE_CHANGED'] } },
      }),
    ).toBe(2);
    await expect(t.prisma.service.delete({ where: { id } })).rejects.toThrow();
  });

  it('only with the Settings permission', async () => {
    const body = { name: 'Nope', defaultPrice: '1', isTaxable: true, isActive: true };
    expect((await ayesha.get('/api/settings/services')).status).toBe(403);
    expect((await post(ayesha, '/api/settings/services', body)).status).toBe(403);
    expect((await put(ayesha, `/api/settings/services/${ids.assembly}`, body)).status).toBe(403);
  });
});

describe('Service lines on a sale', () => {
  it('20.1 / 20.2: Assembly $75 → GST 3.75, total 78.75; with the Milano Sofa 1,374.00 + 68.70 = 1,442.70', async () => {
    const alone = await price(ayesha, [service(ids.assembly, '75.00')]);
    expect(alone.body.totals).toMatchObject({
      subtotal: '75.00',
      taxTotal: '3.75',
      total: '78.75',
    });
    expect(alone.body.needsApproval).toBe(false);

    const stock = () =>
      t.prisma.stockLevel.aggregate({ _sum: { onHand: true } }).then((x) => x._sum.onHand);
    const before = await stock();
    const sale = await sell(ayesha, [sofa, service(ids.assembly, '75.00', 'Bedroom, 2nd floor')]);
    const i = await invoiceOf(sale.id);
    expect(amounts(i)).toEqual(['1374.00', '68.70', '1442.70']);
    const line = i.lines[1]!;
    expect([line.lineType, line.description, line.note, line.lineTotal.toFixed(2)]).toEqual([
      'SERVICE',
      'Assembly',
      'Bedroom, 2nd floor',
      '75.00',
    ]);
    expect([line.components.length, line.fulfilment, line.isTaxable]).toEqual([0, null, true]);
    expect(await stock()).toBe(before);
    // Printed like an item line.
    const text = await pdfText('invoice', sale.id);
    expect(text).toContain('Assembly Bedroom, 2nd floor');
    expect(text).toContain('75.00');
    expect(text).toContain('1,442.70');
    expect(await pdfText('thermal', sale.id)).toContain('Assembly');
  });

  it('no cost: the profit of a service is its price; a cashier never sees it', async () => {
    const only = await price(owner, [sofa]);
    const both = await price(owner, [sofa, service(ids.assembly, '75.00')]);
    expect(both.body.lines[1].owner).toMatchObject({ cost: '0.00', profit: '75.00' });
    expect(money(both.body.owner.profit).minus(only.body.owner.profit).toFixed(2)).toBe('75.00');
    const seen = await price(ayesha, [sofa, service(ids.assembly, '75.00')]);
    expect(seen.body.lines[1].owner).toBeUndefined();
  });

  it('20.3: a service without GST → GST only on the sofa; printed "No GST"', async () => {
    const made = await post(owner, '/api/settings/services', {
      name: 'Gift card fee',
      defaultPrice: '75',
      isTaxable: false,
      isActive: true,
    });
    const id = made.body.id as string;
    const sale = await sell(ayesha, [sofa, service(id, '75.00')]);
    expect(amounts(await invoiceOf(sale.id))).toEqual(['1374.00', '64.95', '1438.95']);
    expect(await pdfText('invoice', sale.id)).toContain('No GST');
    // The invoice keeps its own choice when Settings change later.
    await put(owner, `/api/settings/services/${id}`, {
      name: 'Gift card fee',
      defaultPrice: '75',
      isTaxable: true,
      isActive: false,
    });
    expect(await pdfText('invoice', sale.id)).toContain('No GST');
  });

  it('a bill discount is only on products', async () => {
    const billDiscount = { type: 'PERCENT', value: '5' };
    const r = await price(owner, [sofa, service(ids.assembly, '75.00')], { billDiscount });
    expect(r.body.lines[0].billShare).toBe('64.95'); // 5% of 1,299.00
    expect(r.body.lines[1].billShare).toBe('0.00');
    const none = await price(owner, [service(ids.assembly, '75.00')], { billDiscount });
    expect(none.body.code).toBe('NO_PRODUCTS');
  });

  it('only services: nothing to deliver, the invoice is Completed; it can be cancelled in full', async () => {
    const sale = await sell(ayesha, [service(ids.assembly, '75.00')]);
    expect((await invoiceOf(sale.id)).status).toBe('COMPLETED');
    const c = await post(owner, `/api/invoices/${sale.id}/cancel`, {
      reason: 'Customer changed mind',
      advance: 'REFUND',
      approverId: ids.maria,
      pin: '2468',
    });
    expect([c.status, c.body.total]).toEqual([200, '78.75']);
  });
});

describe('Price adjustment (the only negative amount)', () => {
  it('a cashier needs a PIN; a Manager or the Owner does not; other services refuse a minus', async () => {
    const off = [sofa, service(ids.adjustment, '-200.00', 'Sofa price difference')];
    expect((await price(owner, [sofa, service(ids.assembly, '-5')])).body.code).toBe(
      'NEGATIVE_PRICE',
    );
    for (const manager of [owner, maria])
      expect((await price(manager, off)).body.needsApproval).toBe(false);
    const priced = await price(ayesha, off);
    expect(priced.body.lines[1].check).toEqual({
      result: 'needsPin',
      reasons: ['PRICE_TAKEN_OFF'],
    });
    const refused = await post(ayesha, '/api/sales', cart(off));
    expect([refused.status, refused.body.code]).toEqual([403, 'APPROVAL_NEEDED']);
    const approvalToken = await approval('SALE_PRICE', { cart: priced.body.priceKey });
    // The approval is for this amount only.
    const more = await post(
      ayesha,
      '/api/sales',
      cart([sofa, service(ids.adjustment, '-300.00')], { approvalToken }),
    );
    expect(more.status).toBe(403);
    const sale = await sell(ayesha, off, { approvalToken });
    const i = await invoiceOf(sale.id);
    expect(amounts(i)).toEqual(['1099.00', '54.95', '1153.95']); // 20.4
    expect(i.lines[1]!.approvedById).toBe(ids.maria);
    expect(i.lines[0]!.components[0]!.allocatedAmount.toFixed(2)).toBe('1099.00');
    const text = await pdfText('invoice', sale.id);
    expect(text).toContain('Price adjustment Sofa price difference'); // under the line
    expect(await pdfText('thermal', sale.id)).toContain('Sofa price difference');
    expect(text).toContain('-$200.00');
    // Adding money needs nobody.
    expect((await price(ayesha, [sofa, service(ids.adjustment, '50')])).body.needsApproval).toBe(
      false,
    );
  });

  it('20.9: the total cannot go below $0 (a delivery charge does not help)', async () => {
    const off = service(ids.adjustment, '-1299.01');
    for (const deliveryCharge of ['0', '79.00']) {
      const r = await price(owner, [sofa, off], { deliveryCharge });
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(r.status).toBeLessThan(500);
      expect(r.body.code).toBe('TOTAL_BELOW_ZERO');
    }
  });

  it('money off counts for the lowest allowed price', async () => {
    const r = await price(maria, [sofa, service(ids.adjustment, '-1200.00')]);
    expect(r.body.lines[0].check.reasons).toEqual(['BELOW_PROFIT_FLOOR']);
  });
});

describe('Returns and cancelling', () => {
  it('20.6: the sofa comes back, Assembly and its GST stay; a service is not in the list to return', async () => {
    const sale = await sell(ayesha, [sofa, service(ids.assembly, '75.00')]);
    const componentId = await payAndPickUp(sale.id, sale.total);
    expect((await invoiceOf(sale.id)).status).toBe('COMPLETED');
    const r = await ayesha.get(`/api/invoices/${sale.id}/returnable`);
    expect(r.body.pieces).toHaveLength(1);
    expect(r.body.services).toEqual([{ description: 'Assembly', amount: '75.00' }]);
    const line = (await invoiceOf(sale.id)).lines[1]!;
    const asPiece = await post(ayesha, '/api/returns/preview', {
      invoiceId: sale.id,
      items: [{ componentId: line.id, quantity: 1, condition: 'SELLABLE', locationId: ids.showroom }], // prettier-ignore
    });
    expect(asPiece.status).toBeGreaterThanOrEqual(400);
    expect((await returnSofa(sale.id, componentId)).total).toBe('1363.95');
  });

  it('20.5: after 200 off, the refund is what was paid (1,153.95), not the full price', async () => {
    const sale = await sell(owner, [sofa, service(ids.adjustment, '-200.00')]);
    const componentId = await payAndPickUp(sale.id, sale.total);
    const back = await returnSofa(sale.id, componentId);
    expect([back.total, back.refunded]).toEqual(['1153.95', '1153.95']);
  });

  it('20.10: cancelled before delivery → the credit note equals the invoice, services listed', async () => {
    const sale = await sell(owner, [
      sofa,
      service(ids.assembly, '75.00', 'Bedroom, 2nd floor'),
      service(ids.adjustment, '-50.00', 'Sofa price difference'),
    ]);
    const c = await post(owner, `/api/invoices/${sale.id}/cancel`, {
      reason: 'Other',
      advance: 'REFUND',
      approverId: ids.maria,
      pin: '2468',
    });
    expect([c.status, c.body.total]).toEqual([200, sale.total]);
    const cn = await t.prisma.creditNote.findFirstOrThrow({
      where: { invoiceId: sale.id },
      include: { lines: true },
    });
    expect(sum(cn.lines.map((l) => l.amount.toString())).toFixed(2)).toBe(cn.subtotal.toFixed(2));
    expect(cn.lines.map((l) => l.description)).toContain('Service: Assembly');
    // Each row has its GST: 1,249.00 + 75.00 = 1,324.00, GST 66.20.
    expect(cn.lines.map((l) => [l.amount.toFixed(2), l.taxAmount.toFixed(2)])).toEqual([
      ['1249.00', '62.45'],
      ['75.00', '3.75'],
    ]);
    const text = await pdfText('credit-note', cn.id);
    expect(text).toContain('Service: Assembly Bedroom, 2nd floor 1 75.00 3.75 78.75');
    expect(text).toContain(
      'Sofa price difference · $50.00 off, already taken from the items above',
    );
  });

  it('a cancelled $200 item: row 200.00 + 10.00 = 210.00; an older note without row GST reprints right', async () => {
    const sale = await sell(owner, [service(ids.assembly, '200.00', 'Wall unit')]);
    const c = await post(owner, `/api/invoices/${sale.id}/cancel`, {
      reason: 'Other',
      approverId: ids.maria,
      pin: '2468',
    });
    expect([c.status, c.body.total]).toEqual([200, '210.00']);
    const cn = await t.prisma.creditNote.findFirstOrThrow({ where: { invoiceId: sale.id } });
    const row = 'Service: Assembly Wall unit 1 200.00 10.00 210.00';
    expect(await pdfText('credit-note', cn.id)).toContain(row);
    // As saved before 2026-12-14: 0.00 GST on the row.
    await t.prisma.creditNoteLine.updateMany({
      where: { creditNoteId: cn.id },
      data: { taxAmount: '0' },
    });
    expect(await pdfText('credit-note', cn.id)).toContain(row);
  });
});

describe('Estimate with services', () => {
  it('convert keeps the service, its price, note and GST — also when Settings changed meanwhile', async () => {
    const lines = [
      sofa,
      service(ids.assembly, '75.00', 'Bedroom'),
      service(ids.adjustment, '-100.00', 'Sofa price difference'),
    ];
    const made = await post(maria, '/api/quotations', cart(lines));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.id as string;
    const d = await maria.get(`/api/quotations/${id}`);
    expect((d.body.lines as { description: string }[]).map((l) => l.description).slice(1)).toEqual([
      'Assembly — Bedroom',
      'Price adjustment — Sofa price difference',
    ]);
    expect(d.body.totals).toMatchObject({ subtotal: '1274.00', taxTotal: '63.70', total: '1337.70' }); // prettier-ignore
    const estimate = await pdfText('quotation', id);
    expect(estimate).toContain('Assembly Bedroom'); // the note is under the line
    expect(estimate).toContain('Price adjustment Sofa price difference');
    // Edit estimate puts the services back into the cart.
    const again = await maria.get(`/api/quotations/${id}/cart`);
    expect((again.body.cart.lines as object[]).slice(1)).toEqual([
      expect.objectContaining({ kind: 'SERVICE', serviceId: ids.assembly, price: '75.00', note: 'Bedroom' }), // prettier-ignore
      expect.objectContaining({ kind: 'SERVICE', serviceId: ids.adjustment, price: '-100.00' }),
    ]);
    // Settings change after the estimate: it is still honoured as printed.
    const assembly = (name: string, isTaxable: boolean, isActive: boolean) =>
      put(owner, `/api/settings/services/${ids.assembly}`, {
        name,
        defaultPrice: '75.00',
        isTaxable,
        isActive,
      });
    await assembly('Assembly (new)', false, false);
    for (const status of ['APPROVED', 'SENT', 'ACCEPTED'])
      expect((await post(maria, `/api/quotations/${id}/status`, { status })).status).toBe(200);
    const inv = await post(ayesha, `/api/quotations/${id}/convert`, {});
    await assembly('Assembly', true, true);
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    const i = await invoiceOf(inv.body.id as string);
    expect(amounts(i)).toEqual(['1274.00', '63.70', '1337.70']);
    expect(
      i.lines.slice(1).map((l) => [l.lineType, l.description, l.note, l.lineTotal.toFixed(2)]),
    ).toEqual([
      ['SERVICE', 'Assembly', 'Bedroom', '75.00'],
      ['SERVICE', 'Price adjustment', 'Sofa price difference', '-100.00'],
    ]);
  });
});

describe('Reports', () => {
  it('the month still adds up by category, with "Services" as its own row', async () => {
    const r = await owner.get(`/api/reports/monthly?month=${today.slice(0, 7)}`);
    expect(r.status).toBe(200);
    const rows = r.body.categories as { category: string; sales: string }[];
    expect(sum(rows.map((c) => c.sales)).toFixed(2)).toBe(r.body.totals.sales);
    expect(JSON.stringify(rows)).toContain('Services');
    expect(JSON.stringify(r.body.topProducts ?? [])).not.toContain('Assembly');
  });
});
