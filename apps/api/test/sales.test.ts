/**
 * Phases 05–06 through the API: the owner's checklists, the money vectors they rely on
 * (calculations §3, §4, §5, §6, §13), permissions checked on the server, and what must never happen
 * (no stock → no invoice and no number used; walk-in balance; double payment of pending money).
 */
import { DEFAULT_TIME_ZONE, columnDay, shopDate } from '@hcf/core';
import nodemailer from 'nodemailer';
import { extractText, getDocumentProxy } from 'unpdf';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DocumentsService } from '../src/sales/documents/documents.service.js';
import { EmailService } from '../src/sales/email.service.js';
import { SalesService } from '../src/sales/sales.service.js';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

/** The shared test database of the other files (given back when this file ends). */
const sharedDatabase = testDatabaseUrl();
let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
let ayesha: ReturnType<TestApp['browser']>;
let maria: ReturnType<TestApp['browser']>;
const ids = {
  sarah: '',
  daniel: '',
  walkIn: '',
  milanoGrey: '',
  osloWalnut: '',
  ariaBeige: '',
  cushion: '',
  sofaGrey: '',
  sofaItem: '',
  mariaId: '',
  ali: '',
  warehouse: '',
};

beforeAll(async () => {
  // Its own database: the invoices made here must not change what other test files count.
  await useOwnTestDatabase('sales');
  t = await startTestApp();
  owner = t.browser();
  ayesha = t.browser();
  maria = t.browser();
  await signIn(owner, 'owner', 'owner123');
  await signIn(ayesha, 'ayesha', 'ayesha123');
  await signIn(maria, 'maria', 'maria123');
  const sku = (code: string) => t.prisma.sku.findUniqueOrThrow({ where: { code } });
  const customer = (firstName: string) =>
    t.prisma.customer.findFirstOrThrow({ where: { firstName } });
  ids.sarah = (await customer('Sarah')).id;
  ids.daniel = (await customer('Daniel')).id;
  // Walk-ins were removed on 2026-12-11: a named customer with a phone (Mark Lee).
  ids.walkIn = (await customer('Mark')).id;
  ids.milanoGrey = (await sku('MIL-3-GRY')).id;
  ids.osloWalnut = (await sku('OSL-CT-WAL')).id;
  ids.ariaBeige = (await sku('ARI-DC-BEI')).id;
  ids.cushion = (await sku('ACC-CS-GLD')).id;
  const sofa = await t.prisma.product.findFirstOrThrow({
    where: { name: 'Modern Sofa Set' },
    include: { variants: true, setItems: { include: { item: true } } },
  });
  ids.sofaGrey = sofa.variants.find((v) => v.name === 'Grey')!.id;
  ids.sofaItem = sofa.setItems.find((i) => i.item.name === 'Modern Sofa')!.id;
  ids.mariaId = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'maria' } })).id;
  ids.ali = (await t.prisma.deliveryPerson.findFirstOrThrow({ where: { name: 'Ali R.' } })).id;
  ids.warehouse = (await t.prisma.location.findUniqueOrThrow({ where: { name: 'Warehouse' } })).id;
  // More stock for these tests (they sell several Milano sofas and Oslo tables).
  await t.prisma.stockLevel.updateMany({
    where: { skuId: { in: [ids.milanoGrey, ids.osloWalnut] }, locationId: ids.warehouse },
    data: { onHand: { increment: 20 } },
  });
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const item = (
  skuId: string,
  quantity = 1,
  discount: { type: 'PERCENT' | 'AMOUNT'; value: string } | null = null,
  fulfilment: 'DELIVERY' | 'PICKUP' = 'PICKUP',
) => ({
  kind: 'ITEM' as const,
  skuId,
  quantity,
  discount,
  fulfilment,
});
const counter = async (
  key: 'INVOICE' | 'RECEIPT' | 'QUOTATION' | 'ESTIMATE' | 'CREDIT_NOTE' | 'DELIVERY_NOTE',
) => (await t.prisma.documentCounter.findUniqueOrThrow({ where: { key } })).nextNumber;
const post = (agent: typeof owner, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);

/** Checklist 1: Milano Sofa + Oslo Coffee Table at 10% + $79 delivery (vector 3.1). */
const sale31 = (customerId: string) => ({
  customerId,
  lines: [
    item(ids.milanoGrey, 1, null, 'DELIVERY'),
    item(ids.osloWalnut, 1, { type: 'PERCENT', value: '10' }, 'DELIVERY'),
  ],
  billDiscount: null,
  deliveryCharge: '79.00',
});

describe('Phase 05 — sale, sets, payments', () => {
  let invoice184: { id: string; number: number };

  it('1. Milano + Oslo 10% off + $79 delivery → 1,692.10 / 84.61 / 1,776.71, invoice = the next number', async () => {
    const priced = await post(ayesha, '/api/sales/price', sale31(ids.sarah));
    expect(priced.status).toBe(200);
    expect(priced.body.totals).toMatchObject({
      itemsTotal: '1648.00',
      discountTotal: '34.90',
      deliveryCharge: '79.00',
      subtotal: '1692.10',
      taxTotal: '84.61',
      total: '1776.71',
    });
    expect(priced.body.needsApproval).toBe(false);
    expect(priced.body.owner).toBeUndefined(); // a cashier never gets cost or profit
    expect(JSON.stringify(priced.body)).not.toMatch(/"cost"|"profit"|unitCost/);

    const expected = await counter('INVOICE');
    const res = await post(ayesha, '/api/sales', sale31(ids.sarah));
    expect(res.status).toBe(201);
    expect(res.body.number).toBe(expected);
    invoice184 = res.body as typeof invoice184;
    const inv = await t.prisma.invoice.findUniqueOrThrow({
      where: { id: invoice184.id },
      include: { lines: { include: { components: true } } },
    });
    expect([
      inv.subtotal.toFixed(2),
      inv.taxTotal.toFixed(2),
      inv.total.toFixed(2),
      inv.taxRatePct.toFixed(2),
    ]).toEqual(['1692.10', '84.61', '1776.71', '5.00']);
    // Snapshots: unit cost and allocation (§6.3: a single item gets the whole line).
    expect(inv.lines[1]!.components[0]!.allocatedAmount.toFixed(2)).toBe('314.10');
    expect(inv.lines[0]!.components[0]!.unitCost.toFixed(2)).toBe('720.00');
    const log = await t.prisma.activityLog.findFirst({
      where: { action: 'SALE_CREATED', entityId: inv.id },
    });
    expect(log).not.toBeNull();
  });

  it('2. take $500 by card → balance 1,276.71, receipt number, receipt PDF on Letter', async () => {
    const expected = await counter('RECEIPT');
    const res = await post(ayesha, `/api/invoices/${invoice184.id}/payments`, {
      method: 'CARD',
      amount: '500',
      reference: 'AUTH 004521',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      receipt: `R-${expected}`,
      amount: '500.00',
      balanceAfter: '1276.71',
    });
    const pdf = await owner.get(`/api/documents/receipt/${res.body.id as string}.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const invoicePdf = await owner.get(`/api/documents/invoice/${invoice184.id}.pdf`).buffer(true);
    expect((invoicePdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('the invoice PDF matches the client’s invoice: items, payment lines, Payment Due, Amount Due, GST no.', async () => {
    await t.prisma.businessSettings.update({
      where: { id: 1 },
      data: { gstNumber: '721806610 RT0001', website: 'www.homecomfortfurniture.ca' },
    });
    const pdf = await owner.get(`/api/documents/invoice/${invoice184.id}.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    const doc = await getDocumentProxy(new Uint8Array(pdf.body as Buffer));
    const text = (await extractText(doc, { mergePages: true })).text.replace(/\s+/g, ' ');
    const inv = await t.prisma.invoice.findUniqueOrThrow({ where: { id: invoice184.id } });
    const due = columnDay(inv.paymentDueDate);
    // Default Payment Due = the invoice date: "On receipt" (Settings, reviewer 2026-12-12).
    expect(due).toBe(shopDate(inv.issuedAt, DEFAULT_TIME_ZONE));
    for (const words of [
      'INVOICE',
      'www.homecomfortfurniture.ca',
      'Invoice Number: 184',
      // Due on receipt: no Payment Due line (client 2026-12-27).
      'MILANO',
      'OSLO',
      'Item# Qty Description Unit Price Total',
      'Delivery: $',
      'Discount: −$',
      'Sub Total: $',
      'GST 5% (721806610 RT0001): $84.61',
      'Total: $1,776.71',
      'using card: $500.00',
      'Amount Due (CAD): $1,276.71',
      'Delivery Date: ', // header (client 2026-12-20): the delivery day, "Pickup" or "To be scheduled"
      'Signature:',
      'for INVOICE #184',
    ])
      expect(text).toContain(words);
    // "Amount Due" in the grey box and in the totals; no "Notes / Terms" heading.
    expect(text.match(/Amount Due \(CAD\)/g)).toHaveLength(2);
    expect(text).not.toContain('Payment Due');
    expect(text).not.toContain('Notes / Terms');
    expect(text).toMatch(/Payment on [A-Z][a-z]+ \d{1,2}, \d{4} using card/);
  });

  it('Payment Due can be chosen on the sale, never before the invoice date', async () => {
    const cart = {
      customerId: ids.sarah,
      lines: [item(ids.cushion, 1)],
      billDiscount: null,
      deliveryCharge: '0',
    };
    const past = await post(ayesha, '/api/sales', { ...cart, paymentDueDate: '2020-01-01' });
    expect(past.body.code).toBe('BAD_DATE');
    const ok = await post(ayesha, '/api/sales', { ...cart, paymentDueDate: '2099-03-15' });
    expect(ok.status).toBe(201);
    const inv = await t.prisma.invoice.findUniqueOrThrow({ where: { id: ok.body.id as string } });
    expect(columnDay(inv.paymentDueDate)).toBe('2099-03-15');
    const html = (await t.app.get(DocumentsService).html('invoice', inv.id)).html;
    expect(html).toContain('Payment Due:</td><td class="v">March 15, 2099');
  });

  it('3. Modern Sofa Set without the sofa → 1,989.46, one set line with Loveseat and Chair (§5.2, §6.2)', async () => {
    const cart = {
      customerId: ids.sarah,
      lines: [
        {
          kind: 'SET',
          variantId: ids.sofaGrey,
          removedSetItemIds: [ids.sofaItem],
          setItemQuantities: [],
          quantity: 1,
          discount: null,
          fulfilment: 'PICKUP',
        },
      ],
      billDiscount: null,
      deliveryCharge: '0',
    };
    const priced = await post(ayesha, '/api/sales/price', cart);
    expect(priced.body.lines[0].unitPrice).toBe('1989.46');
    expect(
      (priced.body.lines[0].components as { pieceName: string; allocatedAmount: string }[]).map(
        (c) => [c.pieceName, c.allocatedAmount],
      ),
    ).toEqual([
      ['Modern Loveseat', '1231.57'],
      ['Modern Chair', '757.89'],
    ]);
    const res = await post(ayesha, '/api/sales', cart);
    expect(res.status).toBe(201);
    const lines = await t.prisma.invoiceLine.findMany({
      where: { invoiceId: res.body.id },
      include: { components: true },
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]!.lineType).toBe('SET');
    expect(lines[0]!.priceRule).toBe('KEEP_SET_DISCOUNT');
    expect(lines[0]!.components.map((c) => c.pieceName)).toEqual([
      'Modern Loveseat',
      'Modern Chair',
    ]);
  });

  it('4. a cashier gives 20% off → needs a PIN; Maria’s PIN approves; the activity log shows it', async () => {
    const cart = {
      customerId: ids.sarah,
      lines: [item(ids.osloWalnut, 1, { type: 'PERCENT', value: '20' })],
      billDiscount: null,
      deliveryCharge: '0',
    };
    const priced = await post(ayesha, '/api/sales/price', cart);
    expect(priced.body.needsApproval).toBe(true);
    expect(priced.body.lines[0].check.reasons).toEqual(['OVER_DISCOUNT_LIMIT']);
    const before = await counter('INVOICE');
    const refused = await post(ayesha, '/api/sales', cart);
    expect([refused.status, refused.body.code]).toEqual([403, 'APPROVAL_NEEDED']);
    const wrong = await post(ayesha, '/api/approvals', {
      approverId: ids.mariaId,
      pin: '0000',
      action: 'SALE_PRICE',
      details: { cart: priced.body.priceKey },
    });
    expect(wrong.status).toBe(403);
    const ok = await post(ayesha, '/api/approvals', {
      approverId: ids.mariaId,
      pin: '2468',
      action: 'SALE_PRICE',
      details: { cart: priced.body.priceKey },
    });
    expect(ok.status).toBe(200);
    const res = await post(ayesha, '/api/sales', { ...cart, approvalToken: ok.body.token });
    expect(res.status).toBe(201);
    expect(res.body.number).toBe(before); // the refused try used no number
    const line = await t.prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: res.body.id } });
    expect([line.lineTotal.toFixed(2), line.approvedById]).toEqual(['279.20', ids.mariaId]);
    expect(
      await t.prisma.activityLog.count({
        where: { action: 'APPROVAL_GRANTED', userId: ids.mariaId },
      }),
    ).toBeGreaterThan(0);
    // The token works once.
    const again = await post(ayesha, '/api/sales', { ...cart, approvalToken: ok.body.token });
    expect(again.body.code).toBe('APPROVAL_INVALID');
  });

  it('5. cash sale of 361.19 → cash due 361.20, tendered 380 → change 18.80 (§3.2, §4.9)', async () => {
    const cart = {
      customerId: ids.walkIn,
      lines: [item(ids.ariaBeige, 2), item(ids.cushion, 1)],
      billDiscount: null,
      deliveryCharge: '0',
    };
    const priced = await post(ayesha, '/api/sales/price', cart);
    expect(priced.body.totals).toMatchObject({
      subtotal: '343.99',
      taxTotal: '17.20',
      total: '361.19',
    });
    const sale = await post(ayesha, '/api/sales', cart);
    expect(sale.status).toBe(201);
    const res = await post(ayesha, `/api/invoices/${sale.body.id as string}/payments`, {
      method: 'CASH',
      amount: '361.20',
      tendered: '380',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      amount: '361.19',
      cashRounding: '0.01',
      change: '18.80',
      balanceAfter: '0.00',
    });
    const thermal = await owner
      .get(`/api/documents/thermal/${sale.body.id as string}.pdf`)
      .buffer(true);
    expect((thermal.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('6. two people confirm at the same moment → two different consecutive invoice numbers', async () => {
    const before = await counter('INVOICE');
    const cart = {
      customerId: ids.daniel,
      lines: [item(ids.cushion, 1)],
      billDiscount: null,
      deliveryCharge: '0',
    };
    const [a, b] = await Promise.all([
      post(ayesha, '/api/sales', cart),
      post(owner, '/api/sales', cart),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect([a.body.number, b.body.number].sort()).toEqual([before, before + 1]);
  });

  it('7. sold items show as Reserved in Inventory; Available goes down', async () => {
    const res = await owner.get('/api/inventory?search=MIL-3-GRY');
    const row = (res.body.rows as { variant: string; reserved: number; available: number }[]).find(
      (r) => r.variant === 'Grey',
    )!;
    expect(row.reserved).toBeGreaterThanOrEqual(1);
  });

  it('8. the Owner sees cost, profit and the lowest allowed price; the cashier does not', async () => {
    const res = await post(owner, '/api/sales/price', sale31(ids.sarah));
    expect(res.body.lines[0].owner).toEqual({
      cost: '720.00',
      profit: '579.00',
      marginPct: '44.6',
      lowestAllowedPrice: '847.06',
    });
    expect(res.body.owner).toMatchObject({ profit: '703.10', marginPct: '43.6' });
  });

  it('refuses a sale without enough stock, and uses no invoice number for it', async () => {
    const before = await counter('INVOICE');
    const res = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [item(ids.ariaBeige, 50)],
      billDiscount: null,
      deliveryCharge: '0',
    });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/only \d+ /);
    expect(await counter('INVOICE')).toBe(before);
  });

  it('a pending e-Transfer is not counted until confirmed; the extra becomes store credit (§13)', async () => {
    const sale = await post(ayesha, '/api/sales', sale31(ids.daniel));
    const id = sale.body.id as string;
    await post(ayesha, `/api/invoices/${id}/payments`, { method: 'CARD', amount: '500' });
    const pending = await post(ayesha, `/api/invoices/${id}/payments`, {
      method: 'ETRANSFER',
      amount: '1300',
      pending: true,
    });
    expect(pending.body).toMatchObject({ pending: true, balanceAfter: '1276.71' });
    const detail = await owner.get(`/api/invoices/${id}`);
    expect(detail.body.totals).toMatchObject({ balance: '1276.71', pending: '1300.00' });
    // A cashier may not confirm it; the Owner may.
    expect(
      (await post(ayesha, `/api/payments/${pending.body.id as string}/confirm`, {})).status,
    ).toBe(403);
    const confirmed = await post(owner, `/api/payments/${pending.body.id as string}/confirm`, {});
    expect(confirmed.body.balanceAfter).toBe('0.00');
    const credit = await t.prisma.storeCreditTransaction.aggregate({
      where: { customerId: ids.daniel },
      _sum: { amount: true },
    });
    expect(credit._sum.amount?.toFixed(2)).toBe('23.29');
  });

  it('store credit pays part of the next sale; never more than the customer has', async () => {
    const sale = await post(ayesha, '/api/sales', {
      customerId: ids.daniel,
      lines: [item(ids.cushion, 1)],
      billDiscount: null,
      deliveryCharge: '0',
    });
    const id = sale.body.id as string;
    const tooMuch = await post(ayesha, `/api/invoices/${id}/payments`, {
      method: 'STORE_CREDIT',
      amount: '40',
    });
    expect(tooMuch.body.code).toBe('NOT_ENOUGH_STORE_CREDIT');
    const ok = await post(ayesha, `/api/invoices/${id}/payments`, {
      method: 'STORE_CREDIT',
      amount: '23.29',
    });
    expect(ok.status).toBe(201);
    const credit = await t.prisma.storeCreditTransaction.aggregate({
      where: { customerId: ids.daniel },
      _sum: { amount: true },
    });
    expect(credit._sum.amount?.toFixed(2)).toBe('0.00');
  });

  it('customers: postal code A1A 1A1, duplicate warning by phone, cashier cannot see other permissions', async () => {
    const bad = await post(ayesha, '/api/customers', {
      firstName: 'Nadia',
      lastName: 'Park',
      phone: '403 555 0188',
      addresses: [{ line1: '1 Test St', city: 'Calgary', postalCode: '12345' }],
    });
    expect(bad.status).toBe(400);
    const good = await post(ayesha, '/api/customers', {
      firstName: 'Nadia',
      lastName: 'Park',
      phone: '403 555 0188',
      addresses: [{ line1: '1 Test St', city: 'Calgary', postalCode: 't2x0a1' }],
    });
    expect(good.status).toBe(201);
    const profile = await ayesha.get(`/api/customers/${good.body.id as string}`);
    expect(profile.body.addresses[0].postalCode).toBe('T2X 0A1');
    expect(profile.body.phone).toBe('(403) 555-0188');
    const dup = await ayesha.get('/api/customers/duplicates?phone=%2B1%20403-555-0188');
    expect((dup.body as { name: string }[]).map((c) => c.name)).toContain('Nadia Park');
    const search = await ayesha.get('/api/customers?search=Nadya');
    expect((search.body as { name: string }[]).map((c) => c.name)).toContain('Nadia Park');
  });
});

describe('Phase 06 — estimates, quotations, deliveries, cancellation, email', () => {
  it('1. Estimate (fixed price, E-…, valid 30 days) → invoice directly (client 2026-12-11)', async () => {
    const est = await post(maria, '/api/quotations', {
      customerId: ids.sarah,
      lines: [item(ids.milanoGrey, 1)],
      billDiscount: null,
      deliveryCharge: '79',
    });
    expect(est.status).toBe(201);
    expect(est.body.label).toMatch(/^E-\d+$/);
    const q = await maria.get(`/api/quotations/${est.body.id as string}`);
    expect([q.body.kind, q.body.title, q.body.label, q.body.status]).toEqual([
      'ESTIMATE',
      'Estimate',
      est.body.label,
      'DRAFT',
    ]);
    expect(q.body.validUntil).toBe('2026-12-26'); // 30 days
    // Sent → Accepted, then straight to an invoice at the estimate's prices.
    // Client 2026-12-12 (Wave flow): approve the draft, send it, then the customer accepts.
    for (const status of ['APPROVED', 'SENT', 'ACCEPTED'])
      expect(
        (await post(maria, `/api/quotations/${est.body.id as string}/status`, { status })).status,
      ).toBe(200);
    const inv = await post(maria, `/api/quotations/${est.body.id as string}/convert`, {
      fulfilment: ['DELIVERY'],
    });
    expect(inv.status).toBe(201);
    const invoice = await t.prisma.invoice.findUniqueOrThrow({ where: { id: inv.body.id } });
    expect([invoice.total.toFixed(2), invoice.quotationId]).toEqual([
      q.body.totals.total,
      est.body.id,
    ]);
    expect((await maria.get(`/api/quotations/${est.body.id as string}`)).body.status).toBe(
      'CONVERTED',
    );
    const log = await t.prisma.activityLog.findFirst({
      where: { action: 'ESTIMATE_CONVERTED', entityId: est.body.id as string },
    });
    expect(log?.details).toMatchObject({ estimate: est.body.label, invoice: inv.body.number });
    const pdf = await owner
      .get(`/api/documents/quotation/${est.body.id as string}.pdf`)
      .buffer(true);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    // Acceptance item 11: what is printed — fixed price until the date, and a line to sign.
    const printed = (await t.app.get(DocumentsService).html('quotation', est.body.id as string))
      .html;
    expect(printed).toContain('Valid Until:</td><td class="v">2026-12-26');
    expect(printed).toContain('Signature: <span class="blank"');
    expect(printed).not.toMatch(/quotation/i);
    // The old rough estimates cannot be made any more (only read).
    expect((await post(maria, '/api/estimates', { customerId: ids.sarah, lines: [] })).status).toBe(
      404,
    );
  });

  it('an estimate keeps its price until it expires; then it cannot be converted', async () => {
    const quote = await post(maria, '/api/quotations', {
      customerId: ids.sarah,
      lines: [item(ids.cushion, 1)],
      billDiscount: null,
      deliveryCharge: '0',
      validUntil: '2026-11-27',
    });
    // Its valid-until date passes (moved back rather than moving the clock, which would sign us out).
    await t.prisma.quotation.update({
      where: { id: quote.body.id as string },
      data: { validUntil: new Date('2026-11-20T00:00:00Z') },
    });
    const expired = await t.app.get(SalesService).expireQuotations();
    expect(expired).toBeGreaterThanOrEqual(1);
    expect((await maria.get(`/api/quotations/${quote.body.id as string}`)).body.status).toBe(
      'EXPIRED',
    );
    const res = await post(maria, `/api/quotations/${quote.body.id as string}/convert`, {});
    expect(res.body.code).toBe('QUOTATION_EXPIRED');
  });

  it('2–3. schedule a delivery with Ali R. ($60); mark it delivered collecting the balance by card', async () => {
    const sale = await post(ayesha, '/api/sales', sale31(ids.sarah));
    const invoiceId = sale.body.id as string;
    await post(ayesha, `/api/invoices/${invoiceId}/payments`, { method: 'CARD', amount: '500' });
    const comps = await t.prisma.invoiceLineComponent.findMany({ where: { line: { invoiceId } } });
    const scheduled = await post(ayesha, `/api/invoices/${invoiceId}/deliveries`, {
      type: 'DELIVERY',
      date: '2026-11-28',
      windowStart: '10:00',
      windowEnd: '14:00',
      deliveryPersonId: ids.ali,
      items: comps.map((c) => ({ componentId: c.id, quantity: c.quantity })),
    });
    expect(scheduled.body).toMatchObject({ label: expect.stringMatching(/^DN-/) as string });
    const d = await ayesha.get(`/api/deliveries/${scheduled.body.id as string}`);
    expect([d.body.driverPay, d.body.deliveryPerson.name, d.body.address]).toEqual([
      '60.00',
      'Ali R.',
      '45 Example Street SW, Calgary, AB T2X 0A1',
    ]);
    const day = await ayesha.get('/api/deliveries?from=2026-11-28&to=2026-11-28');
    expect((day.body as { id: string }[]).map((x) => x.id)).toContain(scheduled.body.id);
    const note = await ayesha
      .get(`/api/documents/delivery-note/${scheduled.body.id as string}.pdf`)
      .buffer(true);
    expect((note.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    const levels = async () =>
      Object.fromEntries(
        (
          await t.prisma.stockLevel.findMany({
            where: { skuId: { in: comps.map((c) => c.skuId) }, locationId: ids.warehouse },
          })
        ).map((l) => [l.skuId, l.onHand]),
      );
    const before = await levels();
    const done = await post(ayesha, `/api/deliveries/${scheduled.body.id as string}/done`, {
      items: comps.map((c) => ({ componentId: c.id, quantity: c.quantity })),
      receivedByName: 'Sarah Thompson',
      fromLocationId: ids.warehouse,
      payment: { method: 'CARD', amount: '1276.71' },
    });
    expect(done.status).toBe(200);
    expect(done.body.invoiceStatus).toBe('COMPLETED');
    const invoice = await owner.get(`/api/invoices/${invoiceId}`);
    expect(invoice.body.totals.balance).toBe('0.00');
    const after = await levels();
    for (const c of comps) expect(after[c.skuId]).toBe(before[c.skuId]! - c.quantity);
    expect(
      await t.prisma.stockReservation.count({
        where: { componentId: { in: comps.map((c) => c.id) }, status: 'ACTIVE' },
      }),
    ).toBe(0);
    const expense = await t.prisma.expense.findFirstOrThrow({
      where: { invoiceId },
      include: { category: true },
    });
    expect([expense.category.name, expense.amountTotal.toFixed(2)]).toEqual([
      'Delivery payment',
      '60.00',
    ]);
    const list = await owner.get('/api/expenses');
    expect(list.body.rows[0]).toMatchObject({
      category: 'Delivery payment',
      amount: '60.00',
      invoice: { id: invoiceId },
    });
  });

  it('4. cancel an undelivered order → PIN, credit note, stock back to Available, advance as store credit', async () => {
    const sale = await post(ayesha, '/api/sales', sale31(ids.sarah));
    const invoiceId = sale.body.id as string;
    await post(ayesha, `/api/invoices/${invoiceId}/payments`, { method: 'CARD', amount: '500' });
    const reservedBefore = await t.prisma.stockReservation.count({
      where: { component: { line: { invoiceId } }, status: 'ACTIVE' },
    });
    expect(reservedBefore).toBe(2);
    // A cashier has no "Returns" permission.
    expect(
      (await post(ayesha, `/api/invoices/${invoiceId}/cancel`, { reason: 'Other' })).status,
    ).toBe(403);
    const noPin = await post(owner, `/api/invoices/${invoiceId}/cancel`, {
      reason: 'Customer changed mind',
    });
    expect(noPin.body.code).toBe('PIN_REQUIRED');
    const expectedCn = await counter('CREDIT_NOTE');
    // Keeping it all as store credit is the Owner's choice (2026-12-14), not a Manager's.
    const manager = await post(owner, `/api/invoices/${invoiceId}/cancel`, {
      reason: 'Customer changed mind',
      advance: 'STORE_CREDIT',
      approverId: ids.mariaId,
      pin: '2468',
    });
    expect([manager.status, manager.body.code]).toEqual([403, 'OWNER_ONLY_STORE_CREDIT']);
    const ownerId = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })).id;
    const res = await post(owner, `/api/invoices/${invoiceId}/cancel`, {
      reason: 'Customer changed mind',
      advance: 'STORE_CREDIT',
      approverId: ownerId,
      pin: '1234',
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      creditNote: `CN-${expectedCn}`,
      total: '1776.71',
      refunds: [],
      storeCredit: '500.00',
    });
    const inv = await t.prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    expect([inv.status, inv.amountPaid.toFixed(2), inv.amountCredited.toFixed(2)]).toEqual([
      'CANCELLED',
      '0.00',
      '1776.71',
    ]);
    expect(
      await t.prisma.stockReservation.count({
        where: { component: { line: { invoiceId } }, status: 'ACTIVE' },
      }),
    ).toBe(0);
    const cn = await t.prisma.creditNote.findFirstOrThrow({ where: { invoiceId } });
    expect([cn.subtotal.toFixed(2), cn.taxTotal.toFixed(2)]).toEqual(['1692.10', '84.61']);
    const credit = await t.prisma.storeCreditTransaction.findFirstOrThrow({
      where: { sourceId: cn.id },
    });
    expect(credit.amount.toFixed(2)).toBe('500.00');
  });

  it('a bed’s size is printed on the invoice and the delivery note', async () => {
    const nordic = await t.prisma.sku.findUniqueOrThrow({ where: { code: 'NOR-BQ-OAK' } });
    const sale = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [item(nordic.id, 1, null, 'DELIVERY')],
      billDiscount: null,
      deliveryCharge: '0',
    });
    expect(sale.status).toBe(201);
    const docs = t.app.get(DocumentsService);
    expect((await docs.html('invoice', sale.body.id as string)).html).toContain('SIZE QUEEN');
    const comp = await t.prisma.invoiceLineComponent.findFirstOrThrow({
      where: { line: { invoiceId: sale.body.id as string } },
    });
    const d = await post(ayesha, `/api/invoices/${sale.body.id as string}/deliveries`, {
      type: 'DELIVERY',
      items: [{ componentId: comp.id, quantity: 1 }],
    });
    expect((await docs.html('delivery-note', d.body.id as string)).html).toContain('Size Queen');
  });

  it('5. email is queued (offline or not set up) and sent when it can be', async () => {
    const sale = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [item(ids.cushion, 1)],
      billDiscount: null,
      deliveryCharge: '0',
    });
    const queued = await post(ayesha, '/api/email', {
      kind: 'invoice',
      id: sale.body.id,
      to: 'sarah.t@example.com',
    });
    expect(queued.body.status).toBe('QUEUED');
    const service = t.app.get(EmailService);
    await service.sendQueued(); // no SMTP settings: stays queued with a reason
    let status = await ayesha.get(`/api/email/${sale.body.id as string}`);
    expect(status.body[0]).toMatchObject({
      status: 'QUEUED',
      problem: expect.stringMatching(/not set up/) as string,
    });
    const row = () =>
      t.prisma.outboxEvent.findFirstOrThrow({
        where: { entity: 'Email', entityId: sale.body.id as string },
      });
    const tries = (await row()).attempts;
    try {
      // No internet: the email waits, and the try is not counted (it never "gives up" offline).
      service.testTransport = nodemailer.createTransport({
        host: '127.0.0.1',
        port: 9,
        connectionTimeout: 2000,
      });
      await service.sendQueued();
      expect((await row()).attempts).toBe(tries);
      expect((await row()).sentAt).toBeNull();

      // "Send now" and the minute job at the same moment: sent once.
      const transport = nodemailer.createTransport({ jsonTransport: true });
      const sendMail = vi.spyOn(transport, 'sendMail');
      service.testTransport = transport;
      await Promise.all([service.sendQueued(), service.sendQueued()]);
      const toSarah = sendMail.mock.calls.filter(([m]) => m.to === 'sarah.t@example.com');
      expect(toSarah).toHaveLength(1);
    } finally {
      service.testTransport = null;
    }
    status = await ayesha.get(`/api/email/${sale.body.id as string}`);
    expect(status.body[0].status).toBe('SENT');
  });
});

describe('Sets built from products (owner 2026-12-07, calculations §18): pieces alone, or fewer of them', () => {
  /**
   * A set from the seeded single items Test Bistro Chair (129, cost 60, 4 in stock) × 4 and
   * Test Bistro Small Table (349, cost 150, 1 in stock) × 1: F 865.00, set discount 66.00 → 799.00.
   */
  async function bistro(
    name: string,
    options: { rule?: 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES'; allow?: boolean },
  ) {
    const dining = await t.prisma.category.findFirstOrThrow({ where: { name: 'Dining' } });
    const gst = await t.prisma.taxCategory.findFirstOrThrow({ where: { isTaxable: true } });
    const chairSku = await t.prisma.sku.findUniqueOrThrow({ where: { code: 'TST-CHR-WLN' } });
    const tableSku = await t.prisma.sku.findUniqueOrThrow({ where: { code: 'TST-TBL-WLN' } });
    const res = await post(owner, '/api/sets', {
      name,
      categoryId: dining.id,
      taxCategoryId: gst.id,
      description: null,
      allowPieceRemoval: options.allow ?? true,
      pieceRemovalRule: options.rule ?? 'INDIVIDUAL_PRICES',
      setDiscount: { type: 'AMOUNT', value: '66.00' },
      items: [
        { itemId: chairSku.productId, quantity: 4, discount: null },
        { itemId: tableSku.productId, quantity: 1, discount: null },
      ],
      versions: [
        {
          name: 'Walnut',
          isActive: true,
          skus: { [chairSku.productId]: chairSku.id, [tableSku.productId]: tableSku.id },
        },
      ],
    });
    expect(res.status).toBe(201);
    const p = await t.prisma.product.findUniqueOrThrow({
      where: { id: (res.body as { id: string }).id },
      include: { variants: true, setItems: { include: { item: true } } },
    });
    return {
      variantId: p.variants[0]!.id,
      setPrice: p.variants[0]!.setPrice!.toFixed(2),
      chair: p.setItems.find((x) => x.item.name === 'Test Bistro Chair')!.id,
      table: p.setItems.find((x) => x.item.name === 'Test Bistro Small Table')!.id,
      chairSku,
      tableSku,
    };
  }
  type Tile = {
    kind: 'ITEM' | 'SET';
    name: string;
    variant: string;
    code?: string;
    price: string;
    available: number;
    cost?: string;
  };
  const catalog = async (agent = owner) => (await agent.get('/api/sales/catalog')).body as Tile[];
  const setLine = (
    b: Awaited<ReturnType<typeof bistro>>,
    setItemQuantities: { setItemId: string; quantity: number }[],
    removedSetItemIds: string[] = [],
  ) => ({
    kind: 'SET' as const,
    variantId: b.variantId,
    removedSetItemIds,
    setItemQuantities,
    quantity: 1,
    discount: null,
    fulfilment: 'PICKUP' as const,
  });
  const cart = (line: object) => ({
    customerId: ids.sarah,
    lines: [line],
    billDiscount: null,
    deliveryCharge: '0',
  });
  const moreChairs = async (chairSkuId: string) =>
    t.prisma.stockLevel.updateMany({
      where: { skuId: chairSkuId, locationId: ids.warehouse },
      data: { onHand: { increment: 10 } },
    });

  it('catalog: the items stay sellable alone; the set price is fixed when saved; cost only for the Owner', async () => {
    const b = await bistro('Test Bistro Set B', {});
    expect(b.setPrice).toBe('799.00');
    const tiles = await catalog();
    const chair = tiles.find((x) => x.kind === 'ITEM' && x.name === 'Test Bistro Chair')!;
    expect(chair).toMatchObject({ variant: 'Walnut', code: 'TST-CHR-WLN', price: '129.00' });
    expect(chair.cost).toBeDefined();
    expect(tiles.find((x) => x.kind === 'SET' && x.name === 'Test Bistro Set B')).toMatchObject({
      price: '799.00',
      available: 1,
    });
    const cashier = await catalog(ayesha);
    expect(cashier.find((x) => x.name === 'Test Bistro Chair')!.cost).toBeUndefined();
    expect(cashier.find((x) => x.name === 'Test Bistro Set B')!.cost).toBeUndefined();
  });

  it('quotation conversion keeps the set composition that was quoted', async () => {
    const b = await bistro('Quoted Bistro Set', {});
    await moreChairs(b.chairSku.id);
    const quote = await post(maria, '/api/quotations', cart(setLine(b, [])));
    expect(quote.status).toBe(201);

    await t.prisma.setItem.update({
      where: { id: b.table },
      data: { quantity: 2 },
    });

    for (const status of ['APPROVED', 'SENT', 'ACCEPTED'])
      await post(maria, `/api/quotations/${quote.body.id as string}/status`, { status });
    const converted = await post(maria, `/api/quotations/${quote.body.id as string}/convert`, {});
    expect(converted.status).toBe(201);
    const invoice = await t.prisma.invoice.findUniqueOrThrow({
      where: { id: converted.body.id as string },
      include: { lines: { include: { components: true } } },
    });
    const components = invoice.lines.flatMap((line) => line.components);
    expect(components.find((component) => component.skuId === b.chairSku.id)?.quantity).toBe(4);
    expect(components.find((component) => component.skuId === b.tableSku.id)?.quantity).toBe(1);
    await t.prisma.stockLevel.updateMany({
      where: { skuId: b.chairSku.id },
      data: { onHand: 4 },
    });
    await t.prisma.stockLevel.updateMany({
      where: { skuId: b.tableSku.id },
      data: { onHand: 1 },
    });
    await t.prisma.setItem.update({
      where: { id: b.table },
      data: { quantity: 1 },
    });
  });

  it('a) 3 chairs alone: 387.00 + GST 19.35 = 406.35; Chair available 4 → 1; the set → 0', async () => {
    const chairSku = await t.prisma.sku.findUniqueOrThrow({ where: { code: 'TST-CHR-WLN' } });
    const sale = cart(item(chairSku.id, 3));
    const priced = await post(ayesha, '/api/sales/price', sale);
    expect(priced.status).toBe(200);
    expect(priced.body.lines[0]).toMatchObject({
      description: 'Test Bistro Chair',
      unitPrice: '129.00',
      lineTotal: '387.00',
    });
    expect(priced.body.totals).toMatchObject({
      subtotal: '387.00',
      taxTotal: '19.35',
      total: '406.35',
    });
    const res = await post(ayesha, '/api/sales', sale);
    expect(res.status).toBe(201);
    expect(res.body.total).toBe('406.35');
    const tiles = await catalog();
    expect(tiles.find((x) => x.name === 'Test Bistro Chair')!.available).toBe(1);
    expect(tiles.find((x) => x.kind === 'SET' && x.name === 'Test Bistro Set')!.available).toBe(0);
  });

  it('b) 3 of 4 chairs, no table, keep the set discount → 357.47 (§5.6); only 3 chairs reserved', async () => {
    const b = await bistro('Test Bistro Set K', { rule: 'KEEP_SET_DISCOUNT' });
    await moreChairs(b.chairSku.id);
    const sale = cart(setLine(b, [{ setItemId: b.chair, quantity: 3 }], [b.table]));
    const priced = await post(ayesha, '/api/sales/price', sale);
    expect(priced.status).toBe(200);
    const line = priced.body.lines[0] as {
      unitPrice: string;
      detail: string;
      priceNote: string;
      components: { pieceName: string; quantity: number; allocatedAmount: string }[];
    };
    expect(line.unitPrice).toBe('357.47');
    expect(line.detail).toBe('Walnut · 3 of 4 Test Bistro Chair, without Test Bistro Small Table');
    expect(line.priceNote).toMatch(/set discount is shared/);
    // Client 2026-12-28: shown on the cart line: 3 chairs at their own 387.00 − 357.47 charged.
    expect((line as { setDiscountKept?: string }).setDiscountKept).toBe('29.53');
    expect(line.components.map((c) => [c.pieceName, c.quantity, c.allocatedAmount])).toEqual([
      ['Test Bistro Chair', 3, '357.47'],
    ]);
    expect(priced.body.totals).toMatchObject({ taxTotal: '17.87', total: '375.34' });
    const before = await t.prisma.stockReservation.count({
      where: { skuId: b.tableSku.id, status: 'ACTIVE' },
    });
    const res = await post(ayesha, '/api/sales', sale);
    expect(res.status).toBe(201);
    const reserved = await t.prisma.stockReservation.findMany({
      where: { component: { line: { invoiceId: res.body.id as string } }, status: 'ACTIVE' },
    });
    expect(reserved.map((r) => [r.skuId, r.quantity])).toEqual([[b.chairSku.id, 3]]);
    expect(
      await t.prisma.stockReservation.count({ where: { skuId: b.tableSku.id, status: 'ACTIVE' } }),
    ).toBe(before);
    const lines = await t.prisma.invoiceLine.findMany({ where: { invoiceId: res.body.id } });
    expect(lines.map((l) => [l.lineType, l.priceRule])).toEqual([['SET', 'KEEP_SET_DISCOUNT']]);
  });

  it('c) the default rule: pieces left out lose the set discount → 3 × 129.00 = 387.00 (§5.7), with a note', async () => {
    const b = await bistro('Test Bistro Set I', {});
    await moreChairs(b.chairSku.id);
    const priced = await post(
      ayesha,
      '/api/sales/price',
      cart(setLine(b, [{ setItemId: b.chair, quantity: 3 }], [b.table])),
    );
    expect(priced.body.lines[0].unitPrice).toBe('387.00');
    expect(priced.body.lines[0].priceNote).toBe(
      'Pieces left out: the set discount ($66.00) no longer applies; each piece keeps its own discount.',
    );
    expect(priced.body.lines[0].setDiscountKept).toBeNull();
    // Chairs only, table kept: 3 × 129 + 349 = 736.00.
    const withTable = await post(
      ayesha,
      '/api/sales/price',
      cart(setLine(b, [{ setItemId: b.chair, quantity: 3 }])),
    );
    expect(withTable.body.lines[0].unitPrice).toBe('736.00');
    // The complete set keeps the set price and has no note.
    const full = await post(ayesha, '/api/sales/price', cart(setLine(b, [])));
    expect(full.body.lines[0]).toMatchObject({ unitPrice: '799.00', priceNote: null });
  });

  it('refused: fewer pieces when sold complete only, more than the set has, no permission, or in a quotation', async () => {
    const complete = await bistro('Test Bistro Set C', { allow: false });
    const notAllowed = await post(
      owner,
      '/api/sales/price',
      cart(setLine(complete, [{ setItemId: complete.chair, quantity: 3 }])),
    );
    expect(notAllowed.status).toBe(409);
    expect(notAllowed.body.code).toBe('PIECE_REMOVAL_NOT_ALLOWED');
    expect(notAllowed.body.message).toBe(
      'Test Bistro Set C is sold complete only: pieces cannot be left out.',
    );
    const b = await bistro('Test Bistro Set X', {});
    const tooMany = await post(
      ayesha,
      '/api/sales/price',
      cart(setLine(b, [{ setItemId: b.chair, quantity: 5 }])),
    );
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.code).toBe('BAD_PIECE');
    const quote = await post(
      ayesha,
      '/api/quotations',
      cart(setLine(b, [{ setItemId: b.chair, quantity: 3 }])),
    );
    // Client 2026-12-12: an estimate may hold part of a set (3 of 4 chairs), like a sale.
    expect(quote.status).toBe(201);
    const quoted = await t.prisma.quotationLine.findFirstOrThrow({
      where: { quotationId: quote.body.id as string },
    });
    expect(quoted.setItemQuantities).toEqual([{ setItemId: b.chair, quantity: 3 }]);
    expect(quoted.description).toMatch(/3 of 4 /);
    // Without "Remove a piece from a set" the server refuses, whatever the screen shows.
    const ayeshaUser = await t.prisma.user.findUniqueOrThrow({ where: { username: 'ayesha' } });
    const key = { userId: ayeshaUser.id, permissionCode: 'SET_PIECE_REMOVE' };
    await t.prisma.userPermission.create({ data: { ...key, granted: false } });
    try {
      const forbidden = await post(
        ayesha,
        '/api/sales/price',
        cart(setLine(b, [{ setItemId: b.chair, quantity: 3 }])),
      );
      expect(forbidden.status).toBe(403);
    } finally {
      await t.prisma.userPermission.delete({ where: { userId_permissionCode: key } });
    }
  });
});
