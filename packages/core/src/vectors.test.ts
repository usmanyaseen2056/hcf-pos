/**
 * Every numbered vector in docs/calculations.md, with the exact numbers.
 * Test names start with the vector number so the list reads 1.1 … 14.1.
 */
import type { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { spreadBillDiscount } from './billDiscount.js';
import { takePayment } from './cash.js';
import { weightedAverageCost } from './cost.js';
import { CalculationError } from './errors.js';
import { lineAmounts } from './lines.js';
import { money } from './money.js';
import { checkLinePrice, lowestAllowedPrice, marginPct } from './profit.js';
import { profitReport } from './profitReport.js';
import { creditNote, exchangeDifference, type ReturnComponent } from './returns.js';
import { allocateSetLine, setFromPieces, setPrice, setSummary, type SetPiece } from './sets.js';
import { restockLevelProblem, restockSuggestion } from './restock.js';
import { availableQuantity, setAvailableQuantity } from './stock.js';
import { documentTotals, taxRateOn } from './totals.js';
import { invoiceBalance } from './balance.js';
import {
  allocateSupplierPayment,
  applySupplierCredit,
  billOpen,
  billState,
  checkReceive,
  documentTotal,
  purchaseTotals,
  supplierBalance,
} from './purchasing.js';

/** Decimal → "1234.56" so expectations show the exact cents. */
const c = (value: Decimal) => value.toFixed(2);
const c4 = (value: Decimal) => value.toFixed(4);
const cents = (values: Decimal[]) => values.map(c);

function expectError(fn: () => unknown, code: CalculationError['code']) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(CalculationError);
    expect((error as CalculationError).code).toBe(code);
    return;
  }
  expect.unreachable(`expected ${code}`);
}

// Shared examples ───────────────────────────────────────────────────────────

/** Vector 3.1: Milano Sofa 1,299.00 + Oslo Coffee Table 349.00 at 10% off + delivery 79.00. */
function invoice31() {
  const milano = lineAmounts({ quantity: 1, unitPrice: '1299.00' });
  const oslo = lineAmounts({
    quantity: 1,
    unitPrice: '349.00',
    discount: { type: 'PERCENT', value: '10' },
  });
  const totals = documentTotals({
    lines: [milano, oslo],
    deliveryCharge: '79.00',
    taxRatePct: '5',
  });
  return { milano, oslo, totals };
}

/** Modern Sofa Set (Grey): Sofa 1,699.99 · Loveseat 1,299.99 · Chair 799.99; set price 3,599.99. */
function modernSofaSet(taken: [number, number, number]): SetPiece[] {
  const prices = ['1699.99', '1299.99', '799.99'];
  return prices.map((individualPrice, i) => ({
    individualPrice,
    quantity: 1,
    takenQuantity: taken[i] ?? 0,
  }));
}

const piece = (
  allocatedAmount: string,
  returnQuantity: number,
  already = { qty: 0, amount: '0' },
): ReturnComponent => ({
  allocatedAmount,
  quantity: 1,
  returnedQuantity: already.qty,
  refundedAmount: already.amount,
  returnQuantity,
});

// §1 Line amounts ───────────────────────────────────────────────────────────

describe('§1 line amounts', () => {
  it('1.1 qty 1 × 349.00 at 10% → discount 34.90, lineTotal 314.10', () => {
    const line = lineAmounts({
      quantity: 1,
      unitPrice: '349.00',
      discount: { type: 'PERCENT', value: '10' },
    });
    expect(c(line.discountAmount)).toBe('34.90');
    expect(c(line.lineTotal)).toBe('314.10');
  });

  it('1.2 qty 2 × 149.00, no discount → lineTotal 298.00', () => {
    expect(c(lineAmounts({ quantity: 2, unitPrice: '149.00' }).lineTotal)).toBe('298.00');
  });

  it('1.3 qty 1 × 1,299.00 with $50.00 off → lineTotal 1,249.00', () => {
    const line = lineAmounts({
      quantity: 1,
      unitPrice: '1299.00',
      discount: { type: 'AMOUNT', value: '50.00' },
    });
    expect(c(line.lineTotal)).toBe('1249.00');
  });

  it('1.4 discount $400 on a $349.00 line → error', () => {
    expectError(
      () =>
        lineAmounts({
          quantity: 1,
          unitPrice: '349.00',
          discount: { type: 'AMOUNT', value: '400.00' },
        }),
      'DISCOUNT_EXCEEDS_LINE',
    );
  });
});

// §2 Bill discount ──────────────────────────────────────────────────────────

describe('§2 bill discount', () => {
  it('2.1 lines 1,299.00 and 349.00, bill discount $100.00 → 78.82 and 21.18', () => {
    expect(cents(spreadBillDiscount(['1299.00', '349.00'], '100.00'))).toEqual(['78.82', '21.18']);
  });
});

// §3 Totals and GST ─────────────────────────────────────────────────────────

describe('§3 invoice totals and GST', () => {
  it('3.1 Milano + Oslo at 10% + delivery 79.00 → items 1,648.00; discount 34.90; subtotal 1,692.10; GST 84.61; total 1,776.71', () => {
    const { totals } = invoice31();
    expect(c(totals.itemsTotal)).toBe('1648.00');
    expect(c(totals.discountTotal)).toBe('34.90');
    expect(c(totals.subtotal)).toBe('1692.10');
    expect(c(totals.taxTotal)).toBe('84.61');
    expect(c(totals.total)).toBe('1776.71');
  });

  it('3.2 subtotal 343.99 at GST 5% → GST 17.20, total 361.19', () => {
    const totals = documentTotals({
      lines: [{ lineGross: '343.99', discountAmount: '0' }],
      taxRatePct: '5',
    });
    expect(c(totals.taxTotal)).toBe('17.20');
    expect(c(totals.total)).toBe('361.19');
  });

  it('3.3 estimate subtotal 2,762.00 → GST 138.10, total 2,900.10', () => {
    const totals = documentTotals({
      lines: [{ lineGross: '2762.00', discountAmount: '0' }],
      taxRatePct: '5',
    });
    expect(c(totals.taxTotal)).toBe('138.10');
    expect(c(totals.total)).toBe('2900.10');
  });

  it('3.5 three set chairs sold alone at 129.00 → 387.00, GST 19.35, total 406.35', () => {
    const line = lineAmounts({ quantity: 3, unitPrice: '129.00', discount: null });
    const totals = documentTotals({
      lines: [{ lineGross: line.lineGross, discountAmount: line.discountAmount }],
      taxRatePct: '5',
    });
    expect(c(totals.itemsTotal)).toBe('387.00');
    expect(c(totals.taxTotal)).toBe('19.35');
    expect(c(totals.total)).toBe('406.35');
  });

  it('3.4 rate changes to 6% from 2027-01-01; invoice dated 2026-12-31 → uses 5%', () => {
    const rates = [
      { ratePct: '5.0000', effectiveFrom: '2026-01-01', effectiveTo: '2026-12-31' },
      { ratePct: '6.0000', effectiveFrom: '2027-01-01' },
    ];
    expect(taxRateOn(rates, '2026-12-31').toString()).toBe('5');
    expect(taxRateOn(rates, '2027-01-01').toString()).toBe('6');
  });
});

// §4 Cash rounding ──────────────────────────────────────────────────────────

describe('§4 cash rounding', () => {
  it.each([
    ['4.1', '10.01', '10.00', '-0.01'],
    ['4.2', '10.02', '10.00', '-0.02'],
    ['4.3', '10.03', '10.05', '0.02'],
    ['4.4', '10.04', '10.05', '0.01'],
    ['4.5', '10.06', '10.05', '-0.01'],
    ['4.6', '10.07', '10.05', '-0.02'],
    ['4.7', '10.08', '10.10', '0.02'],
    ['4.8', '10.09', '10.10', '0.01'],
  ])('%s balance %s in cash → cash due %s, cashRounding %s', (_vector, balance, due, rounding) => {
    const result = takePayment({ method: 'CASH', balance, tendered: due });
    expect(c(result.amountDue)).toBe(due);
    expect(c(result.cashRounding)).toBe(rounding);
    expect(c(result.amount)).toBe(balance);
    expect(result.settles).toBe(true);
  });

  it('4.9 balance 361.19, cash tendered 380.00 → due 361.20, cashRounding +0.01, change 18.80', () => {
    const result = takePayment({ method: 'CASH', balance: '361.19', tendered: '380.00' });
    expect(c(result.amountDue)).toBe('361.20');
    expect(c(result.cashRounding)).toBe('0.01');
    expect(c(result.change)).toBe('18.80');
    expect(c(result.amount)).toBe('361.19');
  });

  it('4.10 balance 361.19 by CARD → 361.19, cashRounding 0.00', () => {
    const result = takePayment({ method: 'CARD', balance: '361.19', tendered: '361.19' });
    expect(c(result.amountDue)).toBe('361.19');
    expect(c(result.amount)).toBe('361.19');
    expect(c(result.cashRounding)).toBe('0.00');
  });

  it('4.11 partial cash 100.00 on a 361.19 balance → 100.00, cashRounding 0.00 (no rounding on partial)', () => {
    const result = takePayment({ method: 'CASH', balance: '361.19', tendered: '100.00' });
    expect(c(result.amount)).toBe('100.00');
    expect(c(result.cashRounding)).toBe('0.00');
    expect(c(result.change)).toBe('0.00');
    expect(result.settles).toBe(false);
  });
});

// §5 Set price with pieces removed ──────────────────────────────────────────

describe('§5 sets: price when pieces are removed', () => {
  it('5.1 all three pieces (any rule) → 3,599.99', () => {
    for (const rule of ['KEEP_SET_DISCOUNT', 'INDIVIDUAL_PRICES'] as const) {
      expect(c(setPrice({ setPrice: '3599.99', pieces: modernSofaSet([1, 1, 1]), rule }))).toBe(
        '3599.99',
      );
    }
  });

  it('5.2 keep set discount: loveseat + chair = 1,989.46', () => {
    const price = setPrice({
      setPrice: '3599.99',
      pieces: modernSofaSet([0, 1, 1]),
      rule: 'KEEP_SET_DISCOUNT',
    });
    expect(c(price)).toBe('1989.46');
  });

  it('5.3 individual prices: loveseat + chair = 2,099.98', () => {
    const price = setPrice({
      setPrice: '3599.99',
      pieces: modernSofaSet([0, 1, 1]),
      rule: 'INDIVIDUAL_PRICES',
    });
    expect(c(price)).toBe('2099.98');
  });

  it('5.4 keep set discount: chair only = 757.89', () => {
    const price = setPrice({
      setPrice: '3599.99',
      pieces: modernSofaSet([0, 0, 1]),
      rule: 'KEEP_SET_DISCOUNT',
    });
    expect(c(price)).toBe('757.89');
  });

  it('5.5 no pieces taken → error', () => {
    expectError(
      () =>
        setPrice({
          setPrice: '3599.99',
          pieces: modernSofaSet([0, 0, 0]),
          rule: 'KEEP_SET_DISCOUNT',
        }),
      'NO_PIECES_TAKEN',
    );
  });
});

/** Test Bistro Set: Chair 129.00 × 4, Small Table 349.00 × 1 (F = 865.00), set price 799.00. */
const bistro = (chairs: number, table: number) => [
  { individualPrice: '129.00', quantity: 4, takenQuantity: chairs },
  { individualPrice: '349.00', quantity: 1, takenQuantity: table },
];

describe('§5 sets: part of a piece’s quantity (added 2026-12-05)', () => {
  it('5.6 keep set discount: 3 of 4 chairs, no table = round2(387 × 799 / 865) = 357.47', () => {
    expect(
      c(setPrice({ setPrice: '799.00', pieces: bistro(3, 0), rule: 'KEEP_SET_DISCOUNT' })),
    ).toBe('357.47');
  });

  it('5.7 individual prices: 3 of 4 chairs, no table = 3 × 129.00 = 387.00', () => {
    expect(
      c(setPrice({ setPrice: '799.00', pieces: bistro(3, 0), rule: 'INDIVIDUAL_PRICES' })),
    ).toBe('387.00');
  });
});

// §6 Allocation to pieces ───────────────────────────────────────────────────

describe('§6 sets: allocation of the line price to pieces', () => {
  it('6.1 full set 3,599.99 → Sofa 1,610.52 · Loveseat 1,231.58 · Chair 757.89', () => {
    const shares = allocateSetLine('3599.99', [
      { individualPrice: '1699.99', quantity: 1 },
      { individualPrice: '1299.99', quantity: 1 },
      { individualPrice: '799.99', quantity: 1 },
    ]);
    expect(cents(shares)).toEqual(['1610.52', '1231.58', '757.89']);
  });

  it('6.2 loveseat + chair 1,989.46 → Loveseat 1,231.57 · Chair 757.89', () => {
    const shares = allocateSetLine('1989.46', [
      { individualPrice: '1299.99', quantity: 1 },
      { individualPrice: '799.99', quantity: 1 },
    ]);
    expect(cents(shares)).toEqual(['1231.57', '757.89']);
  });

  it('6.4 Test Bistro Set full 799.00 → Chair × 4 476.63 · Small Table 322.37', () => {
    const shares = allocateSetLine('799.00', [
      { individualPrice: '129.00', quantity: 4 },
      { individualPrice: '349.00', quantity: 1 },
    ]);
    expect(cents(shares)).toEqual(['476.63', '322.37']);
  });

  it('6.5 three of four chairs 357.47 → Chair × 3 357.47', () => {
    expect(cents(allocateSetLine('357.47', [{ individualPrice: '129.00', quantity: 3 }]))).toEqual([
      '357.47',
    ]);
  });

  it('6.3 single item 314.10 → the one component 314.10', () => {
    expect(cents(allocateSetLine('314.10', [{ individualPrice: '349.00', quantity: 1 }]))).toEqual([
      '314.10',
    ]);
  });
});

// §7 Returns and credit notes ───────────────────────────────────────────────

describe('§7 returns, credit notes and GST', () => {
  it('7.1 return Chair from a full set (6.1) → amount 757.89, GST 37.89, total 795.78', () => {
    const note = creditNote({
      invoice: { taxRatePct: '5', taxTotal: '180.00', deliveryCharge: '0' },
      components: [piece('1610.52', 0), piece('1231.58', 0), piece('757.89', 1)],
      taxAlreadyCredited: '0',
      deliveryAlreadyRefunded: false,
    });
    expect(c(note.subtotal)).toBe('757.89');
    expect(c(note.taxTotal)).toBe('37.89');
    expect(c(note.total)).toBe('795.78');
  });

  it('7.2 return Oslo Coffee Table from 3.1 → amount 314.10, GST 15.71, total 329.81', () => {
    const { totals } = invoice31();
    const note = creditNote({
      invoice: { taxRatePct: '5', taxTotal: c(totals.taxTotal), deliveryCharge: '79.00' },
      components: [piece('1299.00', 0), piece('314.10', 1)],
      taxAlreadyCredited: '0',
      deliveryAlreadyRefunded: false,
    });
    expect(c(note.subtotal)).toBe('314.10');
    expect(c(note.taxTotal)).toBe('15.71');
    expect(c(note.total)).toBe('329.81');
  });

  /** 7.3a / 7.3b: return everything from 3.1 in two notes — Oslo first (7.2), then the rest. */
  function secondNote(refundDelivery: boolean) {
    const { totals } = invoice31();
    return {
      totals,
      note: creditNote({
        invoice: { taxRatePct: '5', taxTotal: c(totals.taxTotal), deliveryCharge: '79.00' },
        components: [piece('1299.00', 1), piece('314.10', 0, { qty: 1, amount: '314.10' })],
        taxAlreadyCredited: '15.71',
        deliveryAlreadyRefunded: false,
        refundDelivery,
      }),
    };
  }

  it('7.3a full return in two notes, delivery NOT refunded → second note GST 64.95; 82.95 stays on the invoice', () => {
    const { totals, note } = secondNote(false);
    expect(note.isLastReturn).toBe(true);
    expect(c(note.subtotal)).toBe('1299.00');
    expect(c(note.taxTotal)).toBe('64.95');
    expect(c(note.total)).toBe('1363.95');
    // Left on the invoice: delivery 79.00 + its GST 3.95.
    expect(c(totals.total.minus('329.81').minus(note.total))).toBe('82.95');
    expect(c(totals.taxTotal.minus('15.71').minus(note.taxTotal))).toBe('3.95');
  });

  it('7.3b full return in two notes, delivery refunded → second note GST 68.90; invoice nets to 0.00', () => {
    const { totals, note } = secondNote(true);
    expect(c(note.subtotal)).toBe('1378.00');
    expect(c(note.taxTotal)).toBe('68.90');
    expect(c(note.total)).toBe('1446.90');
    expect(c(totals.total.minus('329.81').minus(note.total))).toBe('0.00');
  });

  it('7.4 four 0.10 units returned one by one → GST 0.01, 0.01, 0.00, 0.00 (never below 0, never above the 0.02 charged)', () => {
    // Invoice: 4 × 0.10 = 0.40, GST round2(0.02) = 0.02. Each note alone would be round2(0.005) = 0.01.
    const taxes: string[] = [];
    let credited = '0.00';
    for (let returned = 0; returned < 4; returned++) {
      const note = creditNote({
        invoice: { taxRatePct: '5', taxTotal: '0.02', deliveryCharge: '0' },
        components: [
          {
            allocatedAmount: '0.40',
            quantity: 4,
            returnedQuantity: returned,
            refundedAmount: c(money('0.10').times(returned)),
            returnQuantity: 1,
          },
        ],
        taxAlreadyCredited: credited,
        deliveryAlreadyRefunded: false,
      });
      taxes.push(c(note.taxTotal));
      credited = c(money(credited).plus(note.taxTotal));
    }
    expect(taxes).toEqual(['0.01', '0.01', '0.00', '0.00']);
    expect(credited).toBe('0.02');
  });

  it('7.5 a 0.02 piece sold as 4 units + free pieces: refunds 0.01, 0.01, 0.00, 0.00 (never −0.01); free items need no credit note', () => {
    // Counterexample found by fast-check (seed 1146425815): five free pieces (0.00) and one piece
    // worth 0.02 sold as 4 units; no delivery; invoice GST round2(0.02 × 5%) = 0.00.
    const pieces = [
      { allocatedAmount: '0.00', quantity: 1 },
      { allocatedAmount: '0.00', quantity: 1 },
      { allocatedAmount: '0.00', quantity: 1 },
      { allocatedAmount: '0.00', quantity: 4 },
      { allocatedAmount: '0.00', quantity: 1 },
      { allocatedAmount: '0.02', quantity: 4 },
    ];
    const returned = pieces.map(() => ({ qty: 0, amount: money('0') }));
    let credited = money('0');
    const results: { amount: string; gst: string; creditNoteNeeded: boolean }[] = [];

    const returnNow = (quantities: number[]) => {
      const note = creditNote({
        invoice: { taxRatePct: '5', taxTotal: '0.00', deliveryCharge: '0.00' },
        components: pieces.map((p, i) => ({
          ...p,
          returnedQuantity: returned[i]!.qty,
          refundedAmount: returned[i]!.amount,
          returnQuantity: quantities[i] ?? 0,
        })),
        taxAlreadyCredited: credited,
        deliveryAlreadyRefunded: false,
      });
      pieces.forEach((_, i) => {
        returned[i]!.qty += quantities[i] ?? 0;
        returned[i]!.amount = returned[i]!.amount.plus(note.componentAmounts[i]!);
      });
      credited = credited.plus(note.taxTotal);
      results.push({
        amount: c(note.subtotal),
        gst: c(note.taxTotal),
        creditNoteNeeded: note.creditNoteNeeded,
      });
    };

    for (let unit = 0; unit < 4; unit++) returnNow([0, 0, 0, 0, 0, 1]); // the 0.02 piece, one unit at a time
    returnNow([1, 1, 1, 4, 1, 0]); // then all the free pieces

    expect(results.map((r) => r.amount)).toEqual(['0.01', '0.01', '0.00', '0.00', '0.00']);
    expect(results.map((r) => r.gst)).toEqual(['0.00', '0.00', '0.00', '0.00', '0.00']);
    // Stock comes back every time, but a return worth 0.00 creates no credit note.
    expect(results.map((r) => r.creditNoteNeeded)).toEqual([true, true, false, false, false]);
    expect(c(returned[5]!.amount)).toBe('0.02');
  });
});

// §8 Exchange ───────────────────────────────────────────────────────────────

describe('§8 exchange', () => {
  it('8.1 return Oslo Walnut (credit 329.81), take Oslo Oak 379.00 + GST 18.95 = 397.95 → customer pays 68.14', () => {
    const newItems = documentTotals({
      lines: [lineAmounts({ quantity: 1, unitPrice: '379.00' })],
      taxRatePct: '5',
    });
    expect(c(newItems.taxTotal)).toBe('18.95');
    expect(c(newItems.total)).toBe('397.95');
    const result = exchangeDifference(newItems.total, '329.81');
    expect(c(result.customerPays)).toBe('68.14');
    expect(c(result.refundDue)).toBe('0.00');
  });
});

// §9 Profit floor ───────────────────────────────────────────────────────────

describe('§9 profit floor and lowest allowed price', () => {
  it('9.1 Chair cost 350.00, minimum profit 15% → lowest allowed price 411.77', () => {
    expect(c(lowestAllowedPrice('350.00', '15'))).toBe('411.77');
  });

  it('9.2 Milano 1,299.00, cost 720.00 → margin 44.57% → allowed', () => {
    const check = checkLinePrice({
      lineGross: '1299.00',
      totalDiscount: '0',
      cost: '720.00',
      minProfitPct: '15',
      belowFloorAction: 'BLOCK',
      discountLimitPct: '10',
    });
    expect(c(check.marginPct as Decimal)).toBe('44.57');
    expect(check.result).toBe('ok');
  });

  it('9.3 full Modern Sofa Set 3,599.99, cost 1,900.00 → margin 47.22%', () => {
    expect(c(marginPct('3599.99', '1900.00'))).toBe('47.22');
  });

  it('9.4 Oslo 349.00 at 20% off = 279.20, cost 190.00 → margin 31.95%, allowed, but over a 10% personal limit → needs PIN', () => {
    const line = lineAmounts({
      quantity: 1,
      unitPrice: '349.00',
      discount: { type: 'PERCENT', value: '20' },
    });
    expect(c(line.lineTotal)).toBe('279.20');
    const check = checkLinePrice({
      lineGross: line.lineGross,
      totalDiscount: line.discountAmount,
      cost: '190.00',
      minProfitPct: '15',
      belowFloorAction: 'BLOCK',
      discountLimitPct: '10',
    });
    expect(c(check.netPrice)).toBe('279.20');
    expect(c(check.marginPct as Decimal)).toBe('31.95');
    expect(check.reasons).toEqual(['OVER_DISCOUNT_LIMIT']);
    expect(check.result).toBe('needsPin');
  });
});

// §10 Weighted average cost ─────────────────────────────────────────────────

describe('§10 weighted average cost', () => {
  it('10.1 4 on hand @ 720.0000, receive 4 @ 760.00 → 740.0000', () => {
    const avg = weightedAverageCost({
      onHandAll: 4,
      oldAvgCost: '720.0000',
      receivedQuantity: 4,
      unitCost: '760.00',
    });
    expect(c4(avg)).toBe('740.0000');
  });

  it('10.2 0 on hand, receive 3 @ 95.00 → 95.0000', () => {
    const avg = weightedAverageCost({
      onHandAll: 0,
      oldAvgCost: '0',
      receivedQuantity: 3,
      unitCost: '95.00',
    });
    expect(c4(avg)).toBe('95.0000');
  });

  it('10.3 1 on hand @ 720.0000, receive 3 good @ 760.00 (+1 damaged, not counted) → 750.0000', () => {
    const avg = weightedAverageCost({
      onHandAll: 1,
      oldAvgCost: '720.0000',
      receivedQuantity: 3,
      unitCost: '760.00',
    });
    expect(c4(avg)).toBe('750.0000');
  });
});

// §11 Availability ──────────────────────────────────────────────────────────

describe('§11 availability', () => {
  const sofaSet = (sofa: number, loveseat: number, chair: number) =>
    setAvailableQuantity([
      { available: sofa, quantity: 1 },
      { available: loveseat, quantity: 1 },
      { available: chair, quantity: 1 },
    ]);

  it('11.1 Showroom 2, Warehouse 3, reserved 1 → 4', () => {
    expect(availableQuantity([2, 3], 1)).toBe(4);
  });

  it('11.2 Sofa 5, Loveseat 5, Chair 5 (qty 1 each) → 5 sets', () => {
    expect(sofaSet(5, 5, 5)).toBe(5);
  });

  it('11.3 Ria: tables 3, chairs 16; "table + 4 chairs" → 3', () => {
    expect(
      setAvailableQuantity([
        { available: 3, quantity: 1 },
        { available: 16, quantity: 4 },
      ]),
    ).toBe(3);
  });

  it('11.4 Ria: same stock, "table + 6 chairs" → 2', () => {
    expect(
      setAvailableQuantity([
        { available: 3, quantity: 1 },
        { available: 16, quantity: 6 },
      ]),
    ).toBe(2);
  });

  it('11.5 sell 1 Chair separately from 11.2 → 4 sets', () => {
    const chairsLeft = availableQuantity([5], 1);
    expect(sofaSet(5, 5, chairsLeft)).toBe(4);
  });

  it('11.6 Showroom 2 units, 1 damaged (onHand 1, damaged 1) → Available 1', () => {
    const showroom = { units: 2, damaged: 1 };
    expect(availableQuantity([showroom.units - showroom.damaged], 0)).toBe(1);
  });

  it('11.7 Sofa 1 in the Showroom, Loveseat 1 + Chair 1 in the Warehouse → 1 set', () => {
    const total = (showroom: number, warehouse: number) =>
      availableQuantity([showroom, warehouse], 0);
    expect(
      setAvailableQuantity([
        { available: total(1, 0), quantity: 1 },
        { available: total(0, 1), quantity: 1 },
        { available: total(0, 1), quantity: 1 },
      ]),
    ).toBe(1);
  });
});

// §12 Document numbers ──────────────────────────────────────────────────────
// 12.1 and 12.2 need the real database: they are in apps/api/test/document-numbers.test.ts.

// §13 Customer balance ──────────────────────────────────────────────────────

describe('§13 customer balance', () => {
  const total = '1776.71';
  const advance = { amount: '500.00', status: 'CONFIRMED' } as const;

  it('13.1 invoice 1,776.71, card advance 500.00 → balance 1,276.71', () => {
    expect(c(invoiceBalance({ total, amountCredited: '0', payments: [advance] }).balance)).toBe(
      '1276.71',
    );
  });

  it('13.2 then e-Transfer 1,300.00 pending → balance still 1,276.71 (pending shown separately)', () => {
    const result = invoiceBalance({
      total,
      amountCredited: '0',
      payments: [advance, { amount: '1300.00', status: 'PENDING_VERIFICATION' }],
    });
    expect(c(result.balance)).toBe('1276.71');
    expect(c(result.pending)).toBe('1300.00');
  });

  it('13.3 confirm it → balance 0.00, store credit +23.29', () => {
    const result = invoiceBalance({
      total,
      amountCredited: '0',
      payments: [advance, { amount: '1300.00', status: 'CONFIRMED' }],
    });
    expect(c(result.balance)).toBe('0.00');
    expect(c(result.pending)).toBe('0.00');
    expect(c(result.storeCredit)).toBe('23.29');
    // The payment itself: 1,276.71 applied to the invoice, 23.29 over → store credit.
    const payment = takePayment({ method: 'ETRANSFER', balance: '1276.71', tendered: '1300.00' });
    expect(c(payment.amount)).toBe('1276.71');
    expect(c(payment.overpayment)).toBe('23.29');
  });
});

// §14 Net profit ────────────────────────────────────────────────────────────

describe('§14 net profit', () => {
  it('14.1 (added in Phase 01) invoice 3.1 minus Oslo return, two expenses → gross 658.00, net 548.00', () => {
    const { totals } = invoice31();
    const report = profitReport({
      invoices: [
        {
          subtotal: totals.subtotal,
          items: [
            { unitCost: '720.0000', quantity: 1 },
            { unitCost: '190.0000', quantity: 1 },
          ],
        },
      ],
      creditNotes: [{ subtotal: '314.10', items: [{ unitCost: '190.0000', quantity: 1 }] }],
      expenses: [
        { amountTotal: '60.00', gstAmount: '0.00', voided: false },
        { amountTotal: '52.50', gstAmount: '2.50', voided: false },
        { amountTotal: '100.00', gstAmount: '4.76', voided: true },
      ],
    });
    expect(c(report.salesBeforeGst)).toBe('1378.00');
    expect(c(report.costOfGoodsSold)).toBe('720.00');
    expect(c(report.grossProfit)).toBe('658.00');
    expect(c(report.expensesNet)).toBe('110.00');
    expect(c(report.netProfit)).toBe('548.00');
  });
});

describe('§15 re-stock list', () => {
  const r = (
    available: number,
    lowStockLevel: number,
    restockLevel: number,
    onOrder = 0,
    setNeed = 0,
  ) => restockSuggestion({ available, lowStockLevel, restockLevel, onOrder, setNeed });

  it('15.1 available 1, alert 1, Re-stock to 5 → Low, suggested 4', () => {
    expect(r(1, 1, 5)).toEqual({ needed: true, reasons: ['low'], target: 5, suggested: 4 });
  });

  it('15.2 available 0, alert 1, Re-stock to 5, on order 2 → Out, suggested 3', () => {
    expect(r(0, 1, 5, 2)).toEqual({ needed: true, reasons: ['out'], target: 5, suggested: 3 });
  });

  it('15.3 available 2, alert 1 → not on the list', () => {
    expect(r(2, 1, 5).needed).toBe(false);
  });

  it('15.4 available 0, alert 2, Re-stock to not set → target 3, suggested 3', () => {
    expect(r(0, 2, 0)).toEqual({ needed: true, reasons: ['out'], target: 3, suggested: 3 });
  });

  it('15.5 available 0, no alert, Re-stock to not set → suggested 1', () => {
    expect(r(0, 0, 0)).toEqual({ needed: true, reasons: ['out'], target: 1, suggested: 1 });
  });

  it('15.6 on order already covers it → suggested 0, never negative', () => {
    expect(r(1, 1, 5, 6)).toEqual({ needed: true, reasons: ['low'], target: 5, suggested: 0 });
  });

  it('15.7 Modern Sofa Set: only the out-of-stock Chair is listed, suggested 4', () => {
    const sofa = r(2, 1, 4, 0, 1);
    const loveseat = r(2, 1, 4, 0, 1);
    const chair = r(0, 1, 4, 0, 1);
    expect(sofa.needed).toBe(false);
    expect(loveseat.needed).toBe(false);
    expect(chair).toEqual({
      needed: true,
      reasons: ['out', 'blocks-set'],
      target: 4,
      suggested: 4,
    });
  });

  it('15.8 Ria Chair 4 left blocks "Table + 6 chairs" → target 6, suggested 2', () => {
    expect(r(4, 2, 0, 0, 6)).toEqual({
      needed: true,
      reasons: ['blocks-set'],
      target: 6,
      suggested: 2,
    });
  });

  it('15.9 Re-stock to must be more than the alert, or empty', () => {
    expect(restockLevelProblem(1, 1)).toBe(
      'Re-stock to (1) must be more than the low-stock alert (1), or empty.',
    );
    expect(restockLevelProblem(1, 0)).toBeNull();
    expect(restockLevelProblem(1, 2)).toBeNull();
  });

  it('single items need no set figure', () => {
    expect(
      restockSuggestion({ available: 0, onOrder: 0, lowStockLevel: 1, restockLevel: 3 }).suggested,
    ).toBe(3);
  });

  it('refuses parts that are not whole numbers', () => {
    expectError(() => r(1.5, 1, 5), 'INVALID_INPUT');
    expectError(() => r(1, -1, 5), 'INVALID_INPUT');
  });
});

// §16 Purchases, supplier bills, payments and credits ─────────────────────────

describe('§16 purchases and suppliers', () => {
  it('16.1 PO 4 × Milano Charcoal @ 760.00 → 3,040.00 + GST 152.00 = 3,192.00', () => {
    const t = purchaseTotals([{ quantity: 4, unitCost: '760.00' }], '5');
    expect([c(t.subtotal), c(t.gst), c(t.total)]).toEqual(['3040.00', '152.00', '3192.00']);
    expect(c(documentTotal(t.subtotal, t.gst))).toBe('3192.00');
  });

  it('16.2 pay 1,596.00 on bill 3,192.00 → Partly paid, open 1,596.00, balance 1,596.00', () => {
    expect(cents(allocateSupplierPayment('1596.00', ['3192.00']))).toEqual(['1596.00']);
    expect(c(billOpen('3192.00', '1596.00', '0'))).toBe('1596.00');
    expect(billState('3192.00', '1596.00', '0')).toBe('PARTIALLY_PAID');
    expect(c(supplierBalance({ bills: ['3192.00'], payments: ['1596.00'], credits: [] }))).toBe(
      '1596.00',
    );
  });

  it('16.3 return 1 damaged @ 760.00 → credit 798.00 on the bill; open 798.00, balance 798.00', () => {
    const credit = purchaseTotals([{ quantity: 1, unitCost: '760.00' }], '5');
    expect([c(credit.subtotal), c(credit.gst), c(credit.total)]).toEqual([
      '760.00',
      '38.00',
      '798.00',
    ]);
    const applied = applySupplierCredit(credit.total, ['1596.00']);
    expect(cents(applied.parts)).toEqual(['798.00']);
    expect(c(applied.left)).toBe('0.00');
    expect(c(billOpen('3192.00', '1596.00', '798.00'))).toBe('798.00');
    expect(
      c(supplierBalance({ bills: ['3192.00'], payments: ['1596.00'], credits: ['798.00'] })),
    ).toBe('798.00');
  });

  it('16.4 pay 1,000.00 on bills open 500.00 and 800.00 → 500.00 · 500.00', () => {
    expect(cents(allocateSupplierPayment('1000.00', ['500.00', '800.00']))).toEqual([
      '500.00',
      '500.00',
    ]);
    expect(billState('500.00', '500.00', '0')).toBe('PAID');
  });

  it('16.5 pay 1,400.00 on bills open 500.00 and 800.00 → refused', () => {
    expectError(
      () => allocateSupplierPayment('1400.00', ['500.00', '800.00']),
      'PAYMENT_EXCEEDS_OWED',
    );
  });

  it('16.6 credit 900.00 on a bill open 798.00 → 798.00 applied, 102.00 left, balance −102.00', () => {
    const r = applySupplierCredit('900.00', ['798.00']);
    expect(cents(r.parts)).toEqual(['798.00']);
    expect(c(r.left)).toBe('102.00');
    expect(
      c(
        supplierBalance({
          bills: ['3192.00'],
          payments: ['1596.00'],
          credits: ['798.00', '900.00'],
        }),
      ),
    ).toBe('-102.00');
  });

  it('16.7 next bill 500.00 with 102.00 credit left → 102.00 applied, open 398.00', () => {
    const r = applySupplierCredit('102.00', ['500.00']);
    expect(cents(r.parts)).toEqual(['102.00']);
    expect(c(billOpen('500.00', '0', '102.00'))).toBe('398.00');
    expect(billState('500.00', '0', '102.00')).toBe('PARTIALLY_PAID');
  });

  it('16.8 ordered 4, received 3; receive 1 good + 1 damaged → refused', () => {
    expectError(
      () => checkReceive({ ordered: 4, receivedBefore: 3, good: 1, damaged: 1 }),
      'RECEIPT_EXCEEDS_ORDER',
    );
    expect(checkReceive({ ordered: 4, receivedBefore: 0, good: 3, damaged: 1 })).toEqual({
      stillToCome: 0,
    });
  });
});

describe('§18 sets built from existing products (added 2026-12-07)', () => {
  const bed = { price: '1099.00', quantity: 1 };
  const chairs = {
    price: '149.00',
    quantity: 4,
    discount: { type: 'PERCENT' as const, value: '10' },
  };
  const built = setFromPieces({
    pieces: [bed, chairs],
    setDiscount: { type: 'AMOUNT', value: '35.40' },
  });
  const inSet = (taken: number) => [
    { individualPrice: '1099.00', quantity: 1, takenQuantity: 1 },
    { individualPrice: '134.10', quantity: 4, takenQuantity: taken },
  ];

  it('18.1 bed + 4 chairs 10% off, set discount 35.40 → F 1,635.40, S 1,600.00, saves 95.00', () => {
    expect(built.pieces.map((p) => [c(p.priceInSet), c(p.discountEach), c(p.lineInSet)])).toEqual([
      ['1099.00', '0.00', '1099.00'],
      ['134.10', '14.90', '536.40'],
    ]);
    expect([c(built.normalTotal), c(built.piecesTotal), c(built.setDiscountAmount)]).toEqual([
      '1695.00',
      '1635.40',
      '35.40',
    ]);
    expect([c(built.setPrice), c(built.savings)]).toEqual(['1600.00', '95.00']);
    const t = documentTotals({
      lines: [{ lineGross: built.setPrice, discountAmount: '0' }],
      deliveryCharge: '0',
      taxRatePct: '5',
    });
    expect([c(t.taxTotal), c(t.total)]).toEqual(['80.00', '1680.00']);
    const owner = setSummary({
      setPrice: built.setPrice,
      pieces: [
        { individualPrice: '1099.00', cost: '640.00', quantity: 1 },
        { individualPrice: '134.10', cost: '82.00', quantity: 4 },
      ],
    });
    expect([c(owner.cost), c(owner.profit)]).toEqual(['968.00', '632.00']);
  });

  it('18.2 allocation by price in set → Bed 1,075.21 · Chair × 4 524.79', () => {
    expect(
      cents(
        allocateSetLine('1600.00', [
          { individualPrice: '1099.00', quantity: 1 },
          { individualPrice: '134.10', quantity: 4 },
        ]),
      ),
    ).toEqual(['1075.21', '524.79']);
  });

  it('18.3 bed + 3 of 4 chairs, pieces keep their discount → 1,501.30 + 75.07 = 1,576.37', () => {
    const price = setPrice({ setPrice: '1600.00', pieces: inSet(3), rule: 'INDIVIDUAL_PRICES' });
    expect(c(price)).toBe('1501.30');
    const t = documentTotals({
      lines: [{ lineGross: price, discountAmount: '0' }],
      deliveryCharge: '0',
      taxRatePct: '5',
    });
    expect([c(t.taxTotal), c(t.total)]).toEqual(['75.07', '1576.37']);
    expect(
      cents(
        allocateSetLine(price, [
          { individualPrice: '1099.00', quantity: 1 },
          { individualPrice: '134.10', quantity: 3 },
        ]),
      ),
    ).toEqual(['1099.00', '402.30']);
  });

  it('18.4 bed + 3 of 4 chairs, keep the set discount → 1,468.80', () => {
    const price = setPrice({ setPrice: '1600.00', pieces: inSet(3), rule: 'KEEP_SET_DISCOUNT' });
    expect(c(price)).toBe('1468.80');
    const t = documentTotals({
      lines: [{ lineGross: price, discountAmount: '0' }],
      deliveryCharge: '0',
      taxRatePct: '5',
    });
    expect([c(t.taxTotal), c(t.total)]).toEqual(['73.44', '1542.24']);
  });

  it('18.5 chairs $20.00 off each, set discount 5% → F 1,615.00, discount 80.75, S 1,534.25', () => {
    const s = setFromPieces({
      pieces: [bed, { ...chairs, discount: { type: 'AMOUNT', value: '20.00' } }],
      setDiscount: { type: 'PERCENT', value: '5' },
    });
    expect([c(s.pieces[1]!.priceInSet), c(s.piecesTotal)]).toEqual(['129.00', '1615.00']);
    expect([c(s.setDiscountAmount), c(s.setPrice)]).toEqual(['80.75', '1534.25']);
  });

  it('18.6 a discount bigger than the piece or than F is refused', () => {
    const tooMuch = (fn: () => unknown) =>
      expect(fn).toThrow(expect.objectContaining({ code: 'DISCOUNT_EXCEEDS_LINE' }));
    tooMuch(() =>
      setFromPieces({ pieces: [{ ...bed, discount: { type: 'AMOUNT', value: '1100.00' } }] }),
    );
    tooMuch(() =>
      setFromPieces({ pieces: [bed], setDiscount: { type: 'AMOUNT', value: '1099.01' } }),
    );
    expect(() => setFromPieces({ pieces: [] })).toThrow(CalculationError);
  });

  it('18.7 Modern Sofa Set: set discount 199.98 → 3,599.99 (5.1)', () => {
    const s = setFromPieces({
      pieces: [
        { price: '1699.99', quantity: 1 },
        { price: '1299.99', quantity: 1 },
        { price: '799.99', quantity: 1 },
      ],
      setDiscount: { type: 'AMOUNT', value: '199.98' },
    });
    expect([c(s.setPrice), c(s.savings)]).toEqual(['3599.99', '199.98']);
  });

  it('18.8 Test Bistro Set: set discount 66.00 → 799.00 (6.4); no set discount → S = F', () => {
    const pieces = [
      { price: '129.00', quantity: 4 },
      { price: '349.00', quantity: 1 },
    ];
    expect(
      c(setFromPieces({ pieces, setDiscount: { type: 'AMOUNT', value: '66.00' } }).setPrice),
    ).toBe('799.00');
    expect(c(setFromPieces({ pieces }).setPrice)).toBe('865.00');
  });
});
