/**
 * The client's Terms & Conditions (2026-12-12): the default text, printed word for word on the
 * invoice and the estimate; the Owner can still change it in Settings. Text only, no rules.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_TERMS_TEXT, PREVIOUS_TERMS_TEXT } from '@hcf/core';
import { extractText, getDocumentProxy } from 'unpdf';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
let invoiceId = '';
let estimateId = '';

const post = (url: string, body: object) => owner.post(url).set(APP_HEADER).send(body);
/** The text of each page, spaces and line ends evened out. */
const pages = async (kind: string, id: string) => {
  const res = await owner.get(`/api/documents/${kind}/${id}.pdf`).buffer(true);
  expect(res.status).toBe(200);
  const doc = await getDocumentProxy(new Uint8Array(res.body as Buffer));
  return (await extractText(doc, { mergePages: false })).text.map((p) => p.replace(/\s+/g, ' '));
};
const oneLine = DEFAULT_TERMS_TEXT.replace(/\s+/g, ' ');

beforeAll(async () => {
  await useOwnTestDatabase('terms');
  t = await startTestApp();
  owner = t.browser();
  await signIn(owner, 'owner', 'owner123');
  const customerId = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } }))
    .id;
  const skuId = (await t.prisma.sku.findUniqueOrThrow({ where: { code: 'MIL-3-GRY' } })).id;
  await t.prisma.stockLevel.updateMany({ where: { skuId }, data: { onHand: { increment: 5 } } });
  const cart = {
    customerId,
    lines: [{ kind: 'ITEM', skuId, quantity: 1, discount: null, fulfilment: 'DELIVERY' }],
    billDiscount: null,
    deliveryCharge: '79.00',
  };
  const sale = await post('/api/sales', cart);
  expect(sale.status).toBe(201);
  invoiceId = sale.body.id as string;
  const estimate = await post('/api/quotations', cart);
  expect(estimate.status).toBe(201);
  estimateId = estimate.body.id as string;
});
afterAll(async () => {
  await t?.close();
  process.env.DATABASE_URL = sharedDatabase;
});

describe('Terms & Conditions', () => {
  it('is the sample data’s policy text', async () => {
    const s = await t.prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
    expect(s.returnPolicyText).toBe(DEFAULT_TERMS_TEXT);
  });

  it('invoice header "Delivery date": to be scheduled, then the booked day; a pickup sale says Pickup', async () => {
    expect((await pages('invoice', invoiceId))[0]).toContain('Delivery Date: To be scheduled');
    const last = await t.prisma.delivery.aggregate({ _max: { number: true } });
    const location = await t.prisma.location.findFirstOrThrow();
    await t.prisma.delivery.create({
      data: {
        number: (last._max.number ?? 0) + 1,
        invoiceId,
        type: 'DELIVERY',
        scheduledDate: new Date('2026-12-22T00:00:00Z'),
        fromLocationId: location.id,
      },
    });
    expect((await pages('invoice', invoiceId))[0]).toContain('Delivery Date: December 22, 2026');

    const customerId = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } }))
      .id;
    const skuId = (await t.prisma.sku.findUniqueOrThrow({ where: { code: 'MIL-3-GRY' } })).id;
    const pickup = await post('/api/sales', {
      customerId,
      lines: [{ kind: 'ITEM', skuId, quantity: 1, discount: null, fulfilment: 'PICKUP' }],
      billDiscount: null,
      deliveryCharge: '0',
    });
    expect(pickup.status, JSON.stringify(pickup.body)).toBe(201);
    const text = (await pages('invoice', pickup.body.id as string))[0]!;
    expect(text).toContain('Delivery Date: Pickup');
    // No note typed on this bill: no Special Note box.
    expect(text).not.toContain('Special Note');
    expect(text).toMatch(
      /Calgary business! THANK YOU FOR SHOPPING AT HOME COMFORT FURNITURE\. Page 1 of 1/,
    );
  });

  it('"Note on invoice": typed per bill, saved, shown, printed above the footer, never changed', async () => {
    const customerId = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } }))
      .id;
    const skuId = (await t.prisma.sku.findUniqueOrThrow({ where: { code: 'MIL-3-GRY' } })).id;
    const cart = {
      customerId,
      lines: [{ kind: 'ITEM', skuId, quantity: 1, discount: null, fulfilment: 'DELIVERY' }],
      billDiscount: null,
      deliveryCharge: '0',
    };
    const tooLong = await post('/api/sales', { ...cart, invoiceNote: 'x'.repeat(151) });
    expect(tooLong.status).toBe(400);
    const sale = await post('/api/sales', {
      ...cart,
      invoiceNote: '  Our delivery team will call\nyou before delivery.  ',
    });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    const id = sale.body.id as string;
    const note = 'Our delivery team will call you before delivery.';
    expect((await owner.get(`/api/invoices/${id}`)).body.invoiceNote).toBe(note);
    const text = (await pages('invoice', id)).at(-1)!;
    // In the Special Note box near the top (client 2026-12-27); the end as on every invoice.
    expect(text).toContain(`Special Note: ${note}`);
    expect(text).toMatch(
      /Signature: TERMS.*THANK YOU FOR SHOPPING AT HOME COMFORT FURNITURE\. Page 1 of 1/,
    );
    // Issued invoices are frozen: the note can never change.
    await expect(
      t.prisma.invoice.update({ where: { id }, data: { invoiceNote: 'Changed' } }),
    ).rejects.toThrow(/INVOICE_FROZEN/);
  });

  it.each(['invoice', 'quotation'])('the %s PDF ends with the whole text', async (kind) => {
    const text = await pages(kind, kind === 'invoice' ? invoiceId : estimateId);
    const last = text.at(-1)!;
    expect(last).not.toContain('Notes / Terms');
    expect(last).toContain('All sales are final');
    expect(last).toContain('Statutory consumer rights remain protected.');
    expect(last).toMatch(/Signature: TERMS & CONDITIONS.*Calgary business! THANK YOU/);
    expect(last).toContain(oneLine);
    expect(text).toHaveLength(1); // a normal sale still fits on one page
  });

  it('the Owner’s own text from Settings is printed instead', async () => {
    const before = (await owner.get('/api/settings/business')).body as Record<string, unknown>;
    const fields = { ...before };
    delete fields.hasLogo;
    delete fields.hasPrintLogo;
    const saved = await owner
      .put('/api/settings/business')
      .set(APP_HEADER)
      .send({ ...fields, returnPolicyText: 'Our own words <1>.' });
    expect(saved.status, JSON.stringify(saved.body)).toBeLessThan(300);
    expect(fields).not.toHaveProperty('invoiceNote'); // a note per bill, not a setting
    for (const [kind, id] of [
      ['invoice', invoiceId],
      ['quotation', estimateId],
    ] as const) {
      const text = (await pages(kind, id)).join(' ');
      expect(text).toContain('Our own words <1>.');
      expect(text).not.toContain('All sales are final');
      expect(text).toContain('Signature:');
    }
  });

  it('the update replaces only the old sample text, never the Owner’s own', async () => {
    const dir = join(import.meta.dirname, '..', 'prisma', 'migrations');
    const name = readdirSync(dir).find((d) => d.endsWith('_terms_and_conditions'))!;
    const sql = readFileSync(join(dir, name, 'migration.sql'), 'utf8');
    const text = async () =>
      (await t.prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } })).returnPolicyText;

    await t.prisma.$executeRawUnsafe(sql);
    expect(await text()).toBe('Our own words <1>.');

    const sample = /= '(Returns and exchanges[^']+)'/.exec(sql)![1]!;
    await t.prisma.businessSettings.update({
      where: { id: 1 },
      data: { returnPolicyText: sample },
    });
    await t.prisma.$executeRawUnsafe(sql);
    // The next update adds the full stop at the end (owner 2026-12-16); run twice, one stop.
    const stop = readFileSync(join(dir, '20261216200000_terms_full_stop', 'migration.sql'), 'utf8');
    await t.prisma.$executeRawUnsafe(stop);
    await t.prisma.$executeRawUnsafe(stop);
    expect(await text()).toBe(PREVIOUS_TERMS_TEXT);
    // The new wording (client 2026-12-20) replaces exactly the previous default; run twice.
    const reword = readFileSync(
      join(dir, '20261220100000_invoice_note_new_terms', 'migration.sql'),
      'utf8',
    ).replace(/^ALTER TABLE[\s\S]+?;\n/m, '');
    await t.prisma.$executeRawUnsafe(reword);
    await t.prisma.$executeRawUnsafe(reword);
    expect(await text()).toBe(DEFAULT_TERMS_TEXT);
    await t.prisma.businessSettings.update({
      where: { id: 1 },
      data: { returnPolicyText: 'Our own words, remain protected' },
    });
    await t.prisma.$executeRawUnsafe(stop);
    await t.prisma.$executeRawUnsafe(reword);
    expect(await text()).toBe('Our own words, remain protected');
    // An Owner who edited the previous default a little keeps their text.
    const edited = PREVIOUS_TERMS_TEXT.replace('5 days', '7 days');
    await t.prisma.businessSettings.update({
      where: { id: 1 },
      data: { returnPolicyText: edited },
    });
    await t.prisma.$executeRawUnsafe(reword);
    expect(await text()).toBe(edited);
  });
});
