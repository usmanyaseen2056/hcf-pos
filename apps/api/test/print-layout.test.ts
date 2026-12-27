/**
 * Invoice and estimate print layout (client 2026-12-20, owner 2026-12-23, client 2026-12-27):
 * "Delivery Date" in the header; the bill's "Note on invoice" in the Special Note box; at the bottom
 * of the LAST page, never split: the signature line, then the Terms & Conditions and the closing
 * line, on short and long documents (US Letter at 100%).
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
  thankYou: 'Thanks for shopping with us',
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
    deliveryDate,
    note,
    customer: {
      name: 'Sarah Thompson',
      addressLines: ['123 Main Street SW', 'Calgary, Alberta T2P 1J9'],
      phone: '(403) 555-0199',
    },
    lines: Array.from({ length: lines }, (_, k) => ({
      code: 'MIL-3-GRY',
      quantity: 1,
      description: `Milano Sofa ${k + 1} — Grey`,
      pieces: k % 3 === 0 ? ['1 × Sofa 3-seater', '1 × Loveseat'] : [],
      unitPrice: '1299.00',
      total: '1299.00',
    })),
    itemsTotal: '1299.00',
    discountTotal: '0.00',
    deliveryCharge: '79.00',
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

/** The page footer sits in the 0.6 in bottom margin (43 pt); the closing line just above it. */
const BOTTOM_MARGIN_PT = 0.6 * 72;
const END =
  /Signature: TERMS & CONDITIONS.*Calgary business! THANKS FOR SHOPPING WITH US Page (\d+) of \1/;

/** The signature line, then (14 pt or more below) the terms, then the closing line. */
function expectEndOrder(p: PageText) {
  const sign = p.yOf('Signature:')!;
  const terms = p.yOf('TERMS & CONDITIONS')!;
  expect(sign - terms).toBeGreaterThanOrEqual(14);
  expect(terms).toBeGreaterThan(p.yOf('THANKS FOR SHOPPING')!);
}

describe('invoice print layout', () => {
  it('shows the delivery date and the note at the top, "Amount Due" in the box and the totals', async () => {
    const [p] = await render(invoiceHtml(business, invoice(1)));
    expect(p!.text).toContain('Delivery Date: December 22, 2026');
    expect(p!.text).not.toContain('Notes / Terms');
    // The grey box under the numbers and the last line of the totals.
    expect(p!.text.match(/Amount Due \(CAD\)/g)).toHaveLength(2);
    expect(p!.text).toContain(`Special Note: ${NOTE}`);
    expect(p!.yOf(NOTE)!).toBeGreaterThan(p!.yOf('MILANO SOFA 1')!);
    expect(p!.text).toMatch(END);
  });

  it.each(['Pickup', 'To be scheduled'])('prints "%s" as the delivery date', async (when) => {
    const [p] = await render(invoiceHtml(business, invoice(1, when)));
    expect(p!.text).toContain(`Delivery Date: ${when}`);
  });

  it('no note on the bill: no Special Note box', async () => {
    const [p] = await render(invoiceHtml(business, invoice(1, 'Pickup', null)));
    expect(p!.text).not.toContain(NOTE);
    expect(p!.text).not.toContain('Special Note');
    expect(p!.text).toMatch(END);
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
        expect(p.text).not.toContain('Signature:');
        expect(p.text).not.toContain('Calgary business!');
      }
      expect(last.text).toContain('TERMS & CONDITIONS – HOME COMFORT FURNITURE INC.');
      expect(last.text).toMatch(END);
      expectEndOrder(last);
      const closing = last.yOf('THANKS FOR SHOPPING')!;
      expect(closing).toBeGreaterThan(BOTTOM_MARGIN_PT);
      expect(closing).toBeLessThan(BOTTOM_MARGIN_PT + 25);
      // Every item is printed.
      expect(pages.map((p) => p.text).join(' ')).toContain(`MILANO SOFA ${lines} — GREY`);
      if (lines <= 9) expect(pages).toHaveLength(1);
    },
    30_000,
  );
});

describe('estimate print layout', () => {
  it('the invoice layout with ESTIMATE, Valid Until and the estimate total; the same end', async () => {
    const pages = await render(
      quotationHtml(business, {
        kind: 'ESTIMATE',
        number: 18,
        date: 'December 20, 2026',
        validUntil: 'January 3, 2027',
        preparedBy: 'Owner',
        customer: { name: 'Sarah Thompson', phone: null, address: null },
        lines: [],
        sheet: {
          party: { name: 'Sarah Thompson', addressLines: [], phone: null },
          items: [
            {
              code: 'MIL-3-GRY',
              quantity: 1,
              description: 'Milano Sofa — Grey',
              pieces: [],
              unitPrice: '1299.00',
              total: '1299.00',
            },
          ],
          itemsTotal: '1299.00',
          discountTotal: '0.00',
        },
        deliveryCharge: '0.00',
        subtotal: '1299.00',
        taxRatePct: '5',
        taxTotal: '64.95',
        total: '1363.95',
      }),
    );
    expect(pages).toHaveLength(1);
    const p = pages[0]!;
    expect(p.text).toContain('ESTIMATE');
    expect(p.text).not.toContain('Invoice Number');
    expect(p.text).toContain('Estimate Number: E-18');
    expect(p.text).toContain('Valid Until: January 3, 2027');
    expect(p.text).toContain('Estimate Total (CAD): $1,363.95');
    expect(p.text).toContain('MIL-3-GRY 1 MILANO SOFA — GREY $1,299.00 $1,299.00');
    expect(p.text).not.toContain('Payment on');
    expect(p.text).toMatch(END);
    expectEndOrder(p);
  });
});
