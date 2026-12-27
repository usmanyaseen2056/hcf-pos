/**
 * The invoice and estimate in the client's sample layout (client 2026-12-27): logo + tagline,
 * "INVOICE" with the shop's details from Settings, the Bill to / Deliver to box, the Special Note
 * box, the numbers with the grey "Amount Due" box, the gridded items table (Item# | Qty |
 * Description | Unit Price | Total), the totals, the signature line, the terms and the closing line.
 * Only the layout changed: every amount comes from the sale as it was before.
 */
import { getDocumentProxy } from 'unpdf';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PdfService } from '../src/sales/documents/pdf.service.js';
import { invoiceHtml, type Business, type InvoiceDoc } from '../src/sales/documents/templates.js';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { makeItem } from './support/sets.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
type Agent = ReturnType<TestApp['browser']>;
let owner: Agent;
const pdf = new PdfService();

interface PageText {
  text: string;
  yOf: (needle: string) => number | null;
}

async function pages(bytes: Buffer | Uint8Array): Promise<PageText[]> {
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const out: PageText[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const items = (await (await doc.getPage(n)).getTextContent()).items as {
      str: string;
      transform: number[];
    }[];
    out.push({
      text: items
        .map((i) => i.str)
        .join(' ')
        .replace(/\s+/g, ' '),
      yOf: (needle) => items.find((i) => i.str.includes(needle))?.transform[5] ?? null,
    });
  }
  return out;
}

beforeAll(async () => {
  await useOwnTestDatabase('invoicesheet');
  t = await startTestApp();
  owner = t.browser();
  await signIn(owner, 'owner', 'owner123');
  await t.prisma.businessSettings.update({
    where: { id: 1 },
    data: {
      tagline: 'Quality furniture for every home',
      phone: '(403) 555-0142',
      email: 'info@homecomfortfurniture.ca',
    },
  });
});
afterAll(async () => {
  await pdf.onModuleDestroy();
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

describe('invoice sheet: 6 lines, a $200 discount and a cash payment', () => {
  // 1,299.99 + 899.98 + 749.99 + 999.99 + 549.98 + 499.98 = 4,999.91
  const prices = ['1299.99', '899.98', '749.99', '999.99', '549.98', '499.98'];

  it('prints Sub Total 4,999.91, Discount 200.00, GST 240.00, Total 5,039.91 on one page', async () => {
    const sofas = (await t.prisma.category.findFirstOrThrow({ where: { name: 'Sofas' } })).id;
    const gst = (await t.prisma.taxCategory.findFirstOrThrow({ where: { isTaxable: true } })).id;
    const sarah = await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } });
    const items = [];
    for (const [k, price] of prices.entries())
      items.push(
        await makeItem(owner, {
          name: `Sheet Sofa ${k + 1}`,
          categoryId: sofas,
          taxCategoryId: gst,
          price,
          cost: '100.00',
          showroom: 5,
        }),
      );
    const cart = {
      customerId: sarah.id,
      lines: items.map((i) => ({
        kind: 'ITEM',
        skuId: i.skuId,
        quantity: 1,
        discount: null,
        fulfilment: 'PICKUP',
      })),
      billDiscount: { type: 'AMOUNT', value: '200.00' },
      deliveryCharge: '0',
      invoiceNote: 'Please call before pickup.',
    };
    const priced = await owner.post('/api/sales/price').set(APP_HEADER).send(cart);
    expect(priced.status, JSON.stringify(priced.body)).toBe(200);
    expect(priced.body.totals).toMatchObject({ taxTotal: '240.00', total: '5039.91' });
    const sale = await owner.post('/api/sales').set(APP_HEADER).send(cart);
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    const id = sale.body.id as string;
    const paid = await owner.post(`/api/invoices/${id}/payments`).set(APP_HEADER).send({
      method: 'CASH',
      amount: '5039.90',
      tendered: '5040.00',
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect(paid.body).toMatchObject({ cashRounding: '-0.01', balanceAfter: '0.00' });

    const res = await owner.get(`/api/documents/invoice/${id}.pdf`).buffer(true);
    expect(res.status).toBe(200);
    const all = await pages(res.body as Buffer);
    expect(all).toHaveLength(1);
    const p = all[0]!;
    const s = await t.prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
    // Header: from Settings.
    expect(p.text).toContain('Quality furniture for every home');
    expect(p.text).toContain('INVOICE');
    expect(p.text).toContain(s.businessName);
    expect(p.text).toContain(`${s.phone} | ${s.email}`);
    // Boxes and numbers.
    expect(p.text).toContain('BILL TO / DELIVER TO');
    expect(p.text).toContain('Sarah Thompson');
    expect(p.text).toContain('Special Note: Please call before pickup.');
    const number = (await t.prisma.invoice.findUniqueOrThrow({ where: { id } })).number;
    expect(p.text).toContain(`Invoice Number: ${number}`);
    expect(p.text).toContain('Delivery Date: Pickup');
    // Items: SKU, quantity, the name in capitals, unit price, total.
    expect(p.text).toMatch(/Item# Qty Description Unit Price Total/);
    expect(p.text).toContain(`${items[0]!.code} 1 SHEET SOFA 1`);
    expect(p.text).toContain('$1,299.99 $1,299.99');
    // Totals in the client's order, then the payment, the cash rounding and the amount due.
    expect(p.text).toMatch(
      new RegExp(
        [
          'Sub Total: \\$4,999\\.91',
          'Discount: −\\$200\\.00',
          `GST 5% \\(${(s.gstNumber ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\): \\$240\\.00`,
          'Delivery: \\$0\\.00',
          'Total: \\$5,039\\.91',
          'Payment on [A-Z][a-z]+ \\d{1,2}, \\d{4} using cash: \\$5,039\\.91',
          'Cash rounding: −\\$0\\.01',
          'Amount Due \\(CAD\\): \\$0\\.00',
        ].join(' '),
      ),
    );
    // End: signature, the terms, the closing line in capitals at the bottom.
    expect(p.text).toMatch(/Signature: TERMS & CONDITIONS.*THANK/);
    expect(p.yOf('Signature:')!).toBeGreaterThan(p.yOf('TERMS & CONDITIONS')!);
  }, 60_000);
});

// ── Layout on paper, without a database ────────────────────────────────────────

const business: Business = {
  name: 'Home Comfort Furniture',
  address: '4504 1st Street SE, Calgary, AB T2G 2L3',
  addressLine: '4504 1st Street SE',
  cityLine: 'Calgary, Alberta T2G 2L3',
  website: 'homecomfortfurniture.ca',
  tagline: 'Quality furniture for every home',
  phone: '(403) 555-0142',
  email: 'info@homecomfortfurniture.ca',
  gstNumber: '81234 5678 RT0001',
  logoDataUrl: null,
  returnPolicy:
    'TERMS & CONDITIONS – HOME COMFORT FURNITURE INC.\n\n' + 'All sales are final. '.repeat(40),
  thankYou: 'Thanks for shopping with us',
};

function doc(lines: number, note: string | null = 'Leave at the side door'): InvoiceDoc {
  return {
    number: 1001,
    date: 'December 27, 2026',
    deliveryDate: 'December 30, 2026',
    note,
    customer: {
      name: 'Sarah Thompson',
      addressLines: ['123 Main Street SW', 'Calgary, Alberta T2P 1J9'],
      phone: '(403) 555-0199',
    },
    lines: Array.from({ length: lines }, (_, k) => ({
      code: `MIL-${k + 1}-GRY`,
      quantity: 1,
      description: `Milano Sofa ${k + 1} — Grey`,
      pieces: [],
      unitPrice: '1299.00',
      total: '1299.00',
    })),
    itemsTotal: '1299.00',
    discountTotal: '0.00',
    deliveryCharge: '79.00',
    taxRatePct: '5',
    taxTotal: '68.90',
    total: '1446.90',
    payments: [{ label: 'Payment on December 27, 2026 using card', amount: '1446.90' }],
    credits: [],
    refunded: '0.00',
    amountDue: '0.00',
    cancelled: false,
  };
}

const render = async (html: string) => pages(await pdf.render(html, 'Letter', 'INVOICE #1001'));

describe('invoice sheet on paper', () => {
  it('12 lines fit on one US Letter page, with the end at the bottom', async () => {
    const all = await render(invoiceHtml(business, doc(12)));
    expect(all).toHaveLength(1);
    expect(all[0]!.text).toContain('MILANO SOFA 12 — GREY');
    expect(all[0]!.text).toMatch(/THANKS FOR SHOPPING WITH US Page 1 of 1/);
  }, 30_000);

  it.each([20, 40])(
    '%i lines: clean pages; the end block only on the last page',
    async (lines) => {
      const all = await render(invoiceHtml(business, doc(lines)));
      expect(all.length).toBeGreaterThan(1);
      for (const p of all.slice(0, -1)) {
        expect(p.text).not.toContain('Signature:');
        expect(p.text).not.toContain('THANKS FOR SHOPPING');
      }
      const last = all.at(-1)!;
      expect(last.text).toContain('Signature:');
      expect(last.text).toMatch(/THANKS FOR SHOPPING WITH US Page (\d+) of \1/);
      const joined = all.map((p) => p.text).join(' ');
      // Every line printed once, and no row split over two pages.
      for (let k = 1; k <= lines; k++)
        expect(
          joined.match(new RegExp(`MIL-${k}-GRY 1 MILANO SOFA ${k} — GREY`, 'g')),
        ).toHaveLength(1);
    },
    30_000,
  );

  it('no note: no Special Note box; no tagline set: nothing under the logo', async () => {
    const [p] = await render(invoiceHtml({ ...business, tagline: null }, doc(1, null)));
    expect(p!.text).not.toContain('Special Note');
    expect(p!.text).not.toContain('Quality furniture');
  }, 30_000);
});
