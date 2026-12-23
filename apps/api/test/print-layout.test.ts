/**
 * Invoice and estimate print layout (client 2026-12-20, owner 2026-12-23): "Delivery date" in the
 * header; at the bottom of the LAST page, never split: the customer signature + date lines, then
 * the Terms & Conditions, the thank-you line and the bill's "Note on invoice" (bold, centred, just
 * above the page footer), on short and long documents (US Letter at 100%).
 */
import { DEFAULT_TERMS_TEXT, INVOICE_NOTE_EXAMPLE } from '@hcf/core';
import { getDocumentProxy } from 'unpdf';
import { afterAll, describe, expect, it } from 'vitest';
import { PdfService } from '../src/sales/documents/pdf.service.js';
import {
  invoiceHtml,
  quotationHtml,
  type Business,
  type InvoiceDoc,
} from '../src/sales/documents/templates.js';

const pdf = new PdfService();
afterAll(() => pdf.onModuleDestroy());

const business: Business = {
  name: 'Home Comfort Furniture',
  address: '4504 1st Street SE, Calgary, AB T2G 2L3',
  addressLine: '4504 1st Street SE',
  cityLine: 'Calgary, Alberta T2G 2L3',
  website: 'homecomfortfurniture.ca',
  phone: '(403) 555-0142',
  email: 'info@homecomfortfurniture.ca',
  gstNumber: '81234 5678 RT0001',
  logoDataUrl: null,
  returnPolicy: DEFAULT_TERMS_TEXT,
  thankYou: 'Thank you for shopping at Home Comfort Furniture.',
};
const NOTE = INVOICE_NOTE_EXAMPLE;

function invoice(
  lines: number,
  deliveryDate = 'December 22, 2026',
  note: string | null = NOTE,
): InvoiceDoc {
  return {
    number: 1001,
    date: 'December 20, 2026',
    paymentDue: 'On receipt',
    deliveryDate,
    note,
    customer: {
      name: 'Sarah Thompson',
      addressLines: ['123 Main Street SW', 'Calgary, Alberta T2P 1J9', 'Canada'],
      phone: '(403) 555-0199',
    },
    lines: Array.from({ length: lines }, (_, k) => ({
      category: k % 2 ? 'Sofa' : 'Table',
      name: `Milano Sofa ${k + 1} — Grey (MIL-3-GRY)`,
      pieces: k % 3 === 0 ? ['Sofa 3-seater', 'Loveseat'] : [],
      quantity: 1,
      unitPrice: '1299.00',
      discount: null,
      amount: '1299.00',
    })),
    deliveryCharge: '79.00',
    hasDelivery: true,
    deliveryWhen: deliveryDate,
    subtotal: '1378.00',
    taxRatePct: '5',
    taxTotal: '68.90',
    total: '1446.90',
    payments: [{ label: 'Payment on December 20, 2026 using card', amount: '1446.90' }],
    credits: [],
    refunded: '0.00',
    amountDue: '0.00',
    cancelled: false,
  };
}

interface PageText {
  text: string;
  /** Distance in points from the bottom edge of the paper to a line holding `needle`. */
  yOf: (needle: string) => number | null;
}

async function render(html: string): Promise<PageText[]> {
  const doc = await getDocumentProxy(new Uint8Array(await pdf.render(html, 'Letter', 'INVOICE')));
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

/** The page footer sits in the 0.6 in bottom margin (43 pt); the signature line just above it. */
const BOTTOM_MARGIN_PT = 0.6 * 72;
const END_WITH_NOTE =
  /Customer signature: Date: TERMS & CONDITIONS.*Calgary business! Thank you for shopping at Home Comfort Furniture\. Our delivery team will call you before delivery\. Page (\d+) of \1/;

/** The signature line, then (18 pt or more below) the terms, then the thank-you line. */
function expectEndOrder(p: PageText) {
  const sign = p.yOf('Customer signature')!;
  const terms = p.yOf('TERMS & CONDITIONS')!;
  expect(sign - terms).toBeGreaterThanOrEqual(18);
  expect(terms).toBeGreaterThan(p.yOf('Thank you for shopping')!);
}

describe('invoice print layout', () => {
  it('shows the delivery date in the header, no "Amount Due" there, no "Notes / Terms"', async () => {
    const [p] = await render(invoiceHtml(business, invoice(1)));
    expect(p!.text).toContain('Delivery date: December 22, 2026');
    expect(p!.text).not.toContain('Notes / Terms');
    // "Amount Due" stays only in the totals at the bottom.
    expect(p!.text.match(/Amount Due \(CAD\)/g)).toHaveLength(1);
    // Signature first, then the terms, the thank-you line, the note, the footer.
    expect(p!.text).toMatch(END_WITH_NOTE);
    const note = p!.yOf(NOTE)!;
    expect(note).toBeLessThan(p!.yOf('Customer signature')!);
    expect(note).toBeGreaterThan(p!.yOf('Page 1 of 1')!);
  });

  it.each(['Pickup', 'To be scheduled'])('prints "%s" as the delivery date', async (when) => {
    const [p] = await render(invoiceHtml(business, invoice(1, when)));
    expect(p!.text).toContain(`Delivery date: ${when}`);
  });

  it('no note on the bill: nothing printed there', async () => {
    const [p] = await render(invoiceHtml(business, invoice(1, 'Pickup', null)));
    expect(p!.text).not.toContain(NOTE);
    expect(p!.text).toMatch(
      /Customer signature: Date: TERMS & CONDITIONS.* Thank you for shopping at Home Comfort Furniture\. Page 1 of 1/,
    );
  });

  // 1 line = one page; the others cross a page end at different places (the block fits after the
  // last line, or must go to a page of its own), up to three pages.
  it.each([1, 6, 9, 11, 13, 16, 20, 26, 32, 40])(
    '%i item lines: terms + signature only at the bottom of the last page, in one piece',
    async (lines) => {
      const pages = await render(invoiceHtml(business, invoice(lines)));
      const last = pages.at(-1)!;
      for (const p of pages.slice(0, -1)) {
        expect(p.text).not.toContain('TERMS & CONDITIONS');
        expect(p.text).not.toContain('Customer signature');
        expect(p.text).not.toContain('Calgary business!');
        expect(p.text).not.toContain(NOTE);
      }
      expect(last.text).toContain('TERMS & CONDITIONS – HOME COMFORT FURNITURE INC.');
      expect(last.text).toContain('Calgary business!');
      expect(last.text).toMatch(END_WITH_NOTE);
      // Bottom of the page: signature, then the terms, the thank-you line and the note just above
      // the bottom margin.
      expectEndOrder(last);
      const note = last.yOf(NOTE)!;
      expect(note).toBeGreaterThan(BOTTOM_MARGIN_PT);
      expect(note).toBeLessThan(BOTTOM_MARGIN_PT + 25);
      // Every item is printed, and no page is left without its items or the end block.
      expect(pages.map((p) => p.text).join(' ')).toContain(`Milano Sofa ${lines} —`);
      if (lines === 1) expect(pages).toHaveLength(1);
    },
    30_000,
  );
});

describe('estimate print layout', () => {
  it('ends with the terms and the signature line at the bottom of the page', async () => {
    const pages = await render(
      quotationHtml(business, {
        kind: 'ESTIMATE',
        number: 18,
        date: 'December 20, 2026',
        validUntil: 'January 3, 2027',
        preparedBy: 'Owner',
        customer: { name: 'Sarah Thompson', phone: null, address: null },
        lines: [
          {
            description: 'Milano Sofa',
            sub: 'MIL-3-GRY',
            quantity: 1,
            unitPrice: '1299.00',
            discount: null,
            amount: '1299.00',
          },
        ],
        deliveryCharge: '0.00',
        subtotal: '1299.00',
        taxRatePct: '5',
        taxTotal: '64.95',
        total: '1363.95',
      }),
    );
    expect(pages).toHaveLength(1);
    const p = pages[0]!;
    expect(p.text).not.toContain('Notes / Terms');
    expect(p.text).toContain('TERMS & CONDITIONS – HOME COMFORT FURNITURE INC.');
    // The same end as the invoice: signature, terms, thank-you line (no note on an estimate).
    expect(p.text).toMatch(
      /Customer signature: Date: TERMS & CONDITIONS.* Thank you for shopping at Home Comfort Furniture\. Page 1 of 1/,
    );
    expect(p.text).not.toContain(NOTE); // the note is for invoices only
    expectEndOrder(p);
    expect(p.yOf('Thank you for shopping')!).toBeLessThan(BOTTOM_MARGIN_PT + 25);
  });
});
