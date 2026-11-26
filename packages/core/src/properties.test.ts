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

/** 2,000 random cases per property. For a one-off deep check: HCF_PROPERTY_RUNS=50000 pnpm test */
const RUNS = { numRuns: Number(process.env.HCF_PROPERTY_RUNS ?? 2_000) };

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
  /** Pieces and delivery of any size — including tiny amounts (a few cents), where rounding bites. */
  const anyAmount = (maxCents: number) => fc.oneof(amount(50), amount(maxCents));
  const invoice = fc.record({
    components: fc.array(
      fc.record({ allocatedAmount: anyAmount(500_000), quantity: fc.integer({ min: 1, max: 6 }) }),
      { minLength: 1, maxLength: 6 },
    ),
    delivery: fc.oneof(fc.constant('0.00'), amount(50), amount(20_000)),
  });

  /** When the delivery charge is refunded: never, with the first note, or with the last note. */
  type DeliveryPlan = 'never' | 'first' | 'last';

  /** Return everything on the invoice over several random credit notes. */
  function returnEverything(
    inv: { components: { allocatedAmount: string; quantity: number }[]; delivery: string },
    pick: (max: number) => number,
    plan: DeliveryPlan,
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
    let deliveryRefunded = false;
    const noteTaxes: Decimal[] = [];
    const creditedAfterEachNote: Decimal[] = [];
    const pieceRefunds: Decimal[] = [];

    for (let noteNo = 0; state.some((s) => s.returnedQuantity < s.quantity); noteNo++) {
      // Random quantities per note; after 5 notes, return whatever is left.
      let picks = state.map((s) =>
        noteNo >= 5 ? s.quantity - s.returnedQuantity : pick(s.quantity - s.returnedQuantity),
      );
      if (picks.every((p) => p === 0))
        picks = state.map((s) => (s.returnedQuantity < s.quantity ? 1 : 0));
      const isLast = state.every((s, i) => s.returnedQuantity + (picks[i] ?? 0) === s.quantity);
      const refundDelivery: boolean =
        !deliveryRefunded && ((plan === 'first' && noteNo === 0) || (plan === 'last' && isLast));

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
        deliveryAlreadyRefunded: deliveryRefunded,
        refundDelivery,
      });
      expect(note.isLastReturn).toBe(isLast);
      // A return worth 0.00 (free item) creates no credit note; every credit note is above 0.00.
      expect(note.creditNoteNeeded).toBe(note.total.greaterThan(0));
      expect(note.total.isNegative()).toBe(false);
      pieceRefunds.push(...note.componentAmounts);
      state.forEach((s, i) => {
        s.returnedQuantity += picks[i] ?? 0;
        s.refundedAmount = s.refundedAmount.plus(note.componentAmounts[i] as Decimal);
      });
      deliveryRefunded ||= refundDelivery;
      taxCredited = taxCredited.plus(note.taxTotal);
      productCredited = productCredited.plus(sum(note.componentAmounts));
      totalCredited = totalCredited.plus(note.total);
      noteTaxes.push(note.taxTotal);
      creditedAfterEachNote.push(taxCredited);
    }
    return {
      subtotal,
      taxTotal,
      taxCredited,
      productCredited,
      totalCredited,
      noteTaxes,
      creditedAfterEachNote,
      pieceRefunds,
    };
  }

  const pickWith = (g: fc.GeneratorValue) => (max: number) => g(fc.integer, { min: 0, max });

  /** Every note GST ≥ 0, no refund below 0, credited GST never above the invoice GST, exact at the end. */
  const gstNeverOverOrUnderCredited = fc.property(
    invoice,
    fc.constantFrom<DeliveryPlan>('never', 'first', 'last'),
    fc.gen(),
    (inv, deliveryPlan, g) => {
      const r = returnEverything(inv, pickWith(g), deliveryPlan);
      for (const tax of r.noteTaxes) expect(tax.isNegative()).toBe(false);
      for (const refund of r.pieceRefunds) expect(refund.isNegative()).toBe(false);
      for (const credited of r.creditedAfterEachNote) {
        expect(credited.lessThanOrEqualTo(r.taxTotal)).toBe(true);
      }
      const deliveryTax = percentOf(inv.delivery, '5');
      // Full return including delivery → exactly the invoice GST; otherwise the delivery's GST stays.
      const expected = deliveryPlan === 'never' ? r.taxTotal.minus(deliveryTax) : r.taxTotal;
      expect(c(r.taxCredited)).toBe(c(expected));
    },
  );

  it('every note GST ≥ 0 and the GST credited never exceeds the invoice GST; a full return ends exactly equal', () => {
    fc.assert(gstNeverOverOrUnderCredited, RUNS);
  });

  it('regression (vector 7.5): seed 1146425815 — partial refunds rounding up must not overshoot a 0.02 piece', () => {
    // Found by fast-check on the owner's Mac: a 0.02 piece sold as 4 units refunded
    // 0.01 + 0.01 + 0.01 and then −0.01. Replays that same random sequence every time.
    fc.assert(gstNeverOverOrUnderCredited, { numRuns: 2_000, seed: 1146425815 });
  });

  it('delivery NOT refunded: product GST credited + GST left on the invoice = taxTotal; the GST left is exactly the delivery GST', () => {
    fc.assert(
      fc.property(invoice, fc.gen(), (inv, g) => {
        const r = returnEverything(inv, pickWith(g), 'never');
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

  it('delivery refunded (first or last note): the invoice nets to 0.00', () => {
    fc.assert(
      fc.property(
        invoice,
        fc.constantFrom<DeliveryPlan>('first', 'last'),
        fc.gen(),
        (inv, plan, g) => {
          const r = returnEverything(inv, pickWith(g), plan);
          expect(c(r.taxCredited)).toBe(c(r.taxTotal));
          expect(c(r.subtotal.plus(r.taxTotal).minus(r.totalCredited))).toBe('0.00');
        },
      ),
      RUNS,
    );
  });
});
