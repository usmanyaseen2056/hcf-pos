/**
 * Property-based tests: fast-check tries thousands of random baskets and checks that the
 * money rules always hold — not just for the examples in docs/calculations.md.
 */
import type { Decimal } from 'decimal.js';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spreadBillDiscount } from './billDiscount.js';
import { money, percentOf, sum } from './money.js';
import { creditNote } from './returns.js';
import { allocateSetLine } from './sets.js';
import { documentTotals } from './totals.js';

const RUNS = { numRuns: 2_000 };

/** A money amount in cents from 0 to max, as a "1234.56" string. */
const amount = (maxCents: number, minCents = 0) =>
  fc
    .integer({ min: minCents, max: maxCents })
    .map((n) => money(String(n)).dividedBy(100).toFixed(2));

const c = (value: Decimal) => value.toFixed(2);

describe('property: set allocation', () => {
  it('shares always add up exactly to the line total, and none is negative', () => {
    const pieces = fc.array(
      fc.record({ individualPrice: amount(500_000, 1), quantity: fc.integer({ min: 1, max: 8 }) }),
      { minLength: 1, maxLength: 6 },
    );
    fc.assert(
      fc.property(pieces, amount(5_000_000), (ps, lineTotal) => {
        const shares = allocateSetLine(lineTotal, ps);
        expect(c(sum(shares))).toBe(lineTotal);
        expect(shares.every((s) => !s.isNegative())).toBe(true);
      }),
      RUNS,
    );
  });
});

describe('property: bill discount', () => {
  it('shares always add up exactly to the bill discount, each between 0 and its line', () => {
    const basket = fc.array(amount(1_000_000), { minLength: 1, maxLength: 8 }).chain((lines) => {
      const maxCents = Number(sum(lines).times(100).toFixed(0));
      return fc.tuple(fc.constant(lines), amount(maxCents));
    });
    fc.assert(
      fc.property(basket, ([lines, discount]) => {
        const shares = spreadBillDiscount(lines, discount);
        expect(c(sum(shares))).toBe(discount);
        shares.forEach((share, i) => {
          expect(share.isNegative()).toBe(false);
          expect(share.lessThanOrEqualTo(lines[i] as string)).toBe(true);
        });
      }),
      RUNS,
    );
  });
});

describe('property: document totals', () => {
  it('subtotal + GST = total, with GST = round2(subtotal × 5%) once per document', () => {
    const line = amount(1_000_000).chain((gross) =>
      fc.record({
        lineGross: fc.constant(gross),
        discountAmount: amount(Number(money(gross).times(100).toFixed(0))),
      }),
    );
    fc.assert(
      fc.property(fc.array(line, { maxLength: 10 }), amount(50_000), (lines, delivery) => {
        const totals = documentTotals({ lines, deliveryCharge: delivery, taxRatePct: '5' });
        expect(c(totals.subtotal.plus(totals.taxTotal))).toBe(c(totals.total));
        expect(c(totals.taxTotal)).toBe(c(percentOf(totals.subtotal, '5')));
        expect(c(totals.subtotal)).toBe(
          c(totals.itemsTotal.minus(totals.discountTotal).plus(delivery)),
        );
      }),
      RUNS,
    );
  });
});

describe('property: returns reconcile with the invoice', () => {
  const invoice = fc.record({
    components: fc.array(
      fc.record({ allocatedAmount: amount(500_000), quantity: fc.integer({ min: 1, max: 6 }) }),
      { minLength: 1, maxLength: 6 },
    ),
    delivery: amount(20_000),
  });

  /** Return everything on the invoice over several random credit notes. */
  function returnEverything(
    inv: { components: { allocatedAmount: string; quantity: number }[]; delivery: string },
    pick: (max: number) => number,
    refundDeliveryOnLastNote: boolean,
  ) {
    const subtotal = sum(inv.components.map((x) => x.allocatedAmount)).plus(inv.delivery);
    const taxTotal = percentOf(subtotal, '5');
    const state = inv.components.map((x) => ({
      ...x,
      returnedQuantity: 0,
      refundedAmount: money('0'),
    }));
    let taxCredited = money('0');
    let productCredited = money('0');
    let totalCredited = money('0');

    for (let noteNo = 0; state.some((s) => s.returnedQuantity < s.quantity); noteNo++) {
      // Random quantities per note; after 5 notes, return whatever is left.
      let picks = state.map((s) =>
        noteNo >= 5 ? s.quantity - s.returnedQuantity : pick(s.quantity - s.returnedQuantity),
      );
      if (picks.every((p) => p === 0))
        picks = state.map((s) => (s.returnedQuantity < s.quantity ? 1 : 0));
      const isLast = state.every((s, i) => s.returnedQuantity + (picks[i] ?? 0) === s.quantity);

      const note = creditNote({
        invoice: { taxRatePct: '5', taxTotal: c(taxTotal), deliveryCharge: inv.delivery },
        components: state.map((s, i) => ({
          allocatedAmount: s.allocatedAmount,
          quantity: s.quantity,
          returnedQuantity: s.returnedQuantity,
          refundedAmount: s.refundedAmount,
          returnQuantity: picks[i] ?? 0,
        })),
        taxAlreadyCredited: taxCredited,
        deliveryAlreadyRefunded: false,
        refundDelivery: isLast && refundDeliveryOnLastNote,
      });
      expect(note.isLastReturn).toBe(isLast);
      state.forEach((s, i) => {
        s.returnedQuantity += picks[i] ?? 0;
        s.refundedAmount = s.refundedAmount.plus(note.componentAmounts[i] as Decimal);
      });
      taxCredited = taxCredited.plus(note.taxTotal);
      productCredited = productCredited.plus(sum(note.componentAmounts));
      totalCredited = totalCredited.plus(note.total);
    }
    return { subtotal, taxTotal, taxCredited, productCredited, totalCredited };
  }

  it('delivery NOT refunded: product GST credited + GST left on the invoice = taxTotal; the GST left is exactly the delivery GST', () => {
    fc.assert(
      fc.property(invoice, fc.gen(), (inv, g) => {
        const r = returnEverything(inv, (max) => g(fc.integer, { min: 0, max }), false);
        const deliveryTax = percentOf(inv.delivery, '5');
        const taxLeft = r.taxTotal.minus(r.taxCredited);
        expect(c(r.taxCredited.plus(taxLeft))).toBe(c(r.taxTotal));
        expect(c(taxLeft)).toBe(c(deliveryTax));
        // Every piece's refunds add up exactly to its allocated amount.
        expect(c(r.productCredited)).toBe(c(sum(inv.components.map((x) => x.allocatedAmount))));
        // What stays on the invoice is exactly delivery + its GST.
        expect(c(r.subtotal.plus(r.taxTotal).minus(r.totalCredited))).toBe(
          c(money(inv.delivery).plus(deliveryTax)),
        );
      }),
      RUNS,
    );
  });

  it('delivery refunded on the last note: the invoice nets to 0.00', () => {
    fc.assert(
      fc.property(invoice, fc.gen(), (inv, g) => {
        const r = returnEverything(inv, (max) => g(fc.integer, { min: 0, max }), true);
        expect(c(r.taxCredited)).toBe(c(r.taxTotal));
        expect(c(r.subtotal.plus(r.taxTotal).minus(r.totalCredited))).toBe('0.00');
      }),
      RUNS,
    );
  });
});
