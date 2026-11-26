/** Edge cases and refusals beyond the numbered vectors. */
import type { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { allocateProportionally } from './allocate.js';
import { invoiceBalance } from './balance.js';
import { spreadBillDiscount } from './billDiscount.js';
import { takePayment } from './cash.js';
import { weightedAverageCost } from './cost.js';
import { CalculationError, type CalculationErrorCode } from './errors.js';
import { lineAmounts } from './lines.js';
import { ceilCents, formatMoney, money, percentOf, sum, toMoneyString } from './money.js';
import { checkLinePrice, lowestAllowedPrice, marginPct, setCost } from './profit.js';
import { profitReport } from './profitReport.js';
import { creditNote, exchangeDifference, type CreditNoteInput } from './returns.js';
import { allocateSetLine, setPrice } from './sets.js';
import { availableQuantity, setAvailableQuantity } from './stock.js';
import { documentTotals, taxRateOn } from './totals.js';

const c = (value: Decimal) => value.toFixed(2);
const cents = (values: Decimal[]) => values.map(c);

function expectCode(fn: () => unknown, code: CalculationErrorCode) {
  expect(fn).toThrow(CalculationError);
  try {
    fn();
  } catch (error) {
    expect((error as CalculationError).code).toBe(code);
  }
}
const invalid = (fn: () => unknown) => expectCode(fn, 'INVALID_INPUT');

describe('money helpers', () => {
  it('formats for people in en-CA', () => {
    expect(formatMoney('1776.71')).toBe('$1,776.71');
    expect(formatMoney('0')).toBe('$0.00');
    expect(formatMoney(money('-10'))).toBe('-$10.00');
  });

  it('rounds up to the next cent, takes a percentage, adds exactly', () => {
    expect(c(ceilCents('411.7647'))).toBe('411.77');
    expect(c(ceilCents('411.77'))).toBe('411.77');
    expect(c(percentOf('1692.10', '5'))).toBe('84.61');
    expect(c(sum(['0.10', '0.20']))).toBe('0.30');
    expect(c(sum([]))).toBe('0.00');
    expect(toMoneyString('1299')).toBe('1299.00');
  });

  it('never changes the global decimal.js settings', async () => {
    const { Decimal } = await import('decimal.js');
    expect(Decimal.rounding).toBe(Decimal.ROUND_HALF_UP); // decimal.js default, untouched
    expect(Decimal.precision).toBe(20);
  });
});

describe('proportional sharing', () => {
  it('refuses impossible input', () => {
    invalid(() => allocateProportionally({ total: '1', weights: [], remainderIndex: 0 }));
    invalid(() => allocateProportionally({ total: '1', weights: ['-1', '2'], remainderIndex: 0 }));
    invalid(() => allocateProportionally({ total: '1', weights: ['0', '0'], remainderIndex: 0 }));
    invalid(() => allocateProportionally({ total: '-1', weights: ['1'], remainderIndex: 0 }));
    invalid(() => allocateProportionally({ total: '1', weights: ['1'], remainderIndex: 1 }));
    invalid(() =>
      allocateProportionally({
        total: '5',
        weights: ['1', '1'],
        remainderIndex: 0,
        capAtWeights: true,
      }),
    );
    invalid(() =>
      allocateProportionally({
        total: '1',
        weights: ['1.005', '1'],
        remainderIndex: 0,
        capAtWeights: true,
      }),
    );
  });

  it('moves the rest to the next line when the largest would go below 0 (2¢ over four equal lines)', () => {
    const shares = spreadBillDiscount(['1.00', '1.00', '1.00', '1.00'], '0.02');
    expect(c(sum(shares))).toBe('0.02');
    expect(shares.every((s) => !s.isNegative())).toBe(true);
  });

  it('moves the rest to the next part when the chosen part is already full (capped at its weight)', () => {
    // 0.50 over weights 0.01 / 0.30 / 0.30 / 0.30 → 0.01 + 0.16 × 3 = 0.49; the 1¢ rest cannot go to
    // part 0 (already at its 0.01), so it goes to the next largest part.
    const shares = allocateProportionally({
      total: '0.50',
      weights: ['0.01', '0.30', '0.30', '0.30'],
      remainderIndex: 0,
      capAtWeights: true,
    });
    expect(cents(shares)).toEqual(['0.01', '0.17', '0.16', '0.16']);
  });

  it('gives a positive rest to the chosen part when there is no cap', () => {
    expect(
      cents(allocateProportionally({ total: '0.01', weights: ['1', '1', '1'], remainderIndex: 2 })),
    ).toEqual(['0.00', '0.00', '0.01']);
  });
});

describe('line amounts', () => {
  it('refuses bad lines', () => {
    invalid(() => lineAmounts({ quantity: 0, unitPrice: '10.00' }));
    invalid(() => lineAmounts({ quantity: 1.5, unitPrice: '10.00' }));
    invalid(() => lineAmounts({ quantity: 1, unitPrice: '-1.00' }));
    invalid(() =>
      lineAmounts({ quantity: 1, unitPrice: '10.00', discount: { type: 'AMOUNT', value: '-1' } }),
    );
    invalid(() =>
      lineAmounts({ quantity: 1, unitPrice: '10.00', discount: { type: 'PERCENT', value: '101' } }),
    );
    invalid(() =>
      lineAmounts({
        quantity: 1,
        unitPrice: '10.00',
        discount: { type: 'AMOUNT', value: '1.005' },
      }),
    );
  });

  it('allows a 100% discount and no discount', () => {
    const free = lineAmounts({
      quantity: 2,
      unitPrice: '10.00',
      discount: { type: 'PERCENT', value: '100' },
    });
    expect(c(free.lineTotal)).toBe('0.00');
    expect(c(lineAmounts({ quantity: 1, unitPrice: '10.00', discount: null }).discountAmount)).toBe(
      '0.00',
    );
  });
});

describe('bill discount', () => {
  it('refuses bad bill discounts', () => {
    expectCode(() => spreadBillDiscount(['10.00'], '10.01'), 'BILL_DISCOUNT_EXCEEDS_LINES');
    invalid(() => spreadBillDiscount([], '1.00'));
    invalid(() => spreadBillDiscount(['10.00'], '-1.00'));
    invalid(() => spreadBillDiscount(['10.00'], '1.005'));
    invalid(() => spreadBillDiscount(['-10.00'], '1.00'));
  });

  it('a zero discount gives zero shares; a discount equal to the lines takes each line exactly', () => {
    expect(cents(spreadBillDiscount(['10.00', '5.00'], '0'))).toEqual(['0.00', '0.00']);
    expect(cents(spreadBillDiscount(['10.00', '5.00'], '15.00'))).toEqual(['10.00', '5.00']);
  });
});

describe('document totals and tax rates', () => {
  const line = { lineGross: '100.00', discountAmount: '0' };

  it('refuses tax-exempt lines with a clear error', () => {
    expectCode(
      () => documentTotals({ lines: [{ ...line, taxable: false }], taxRatePct: '5' }),
      'TAX_EXEMPT_NOT_SUPPORTED',
    );
  });

  it('refuses bad totals input', () => {
    invalid(() => documentTotals({ lines: [line], taxRatePct: '-1' }));
    invalid(() => documentTotals({ lines: [line], taxRatePct: '100' }));
    invalid(() => documentTotals({ lines: [line], deliveryCharge: '-1.00', taxRatePct: '5' }));
    invalid(() =>
      documentTotals({ lines: [{ lineGross: '-1.00', discountAmount: '0' }], taxRatePct: '5' }),
    );
    invalid(() =>
      documentTotals({ lines: [{ lineGross: '1.00', discountAmount: '2.00' }], taxRatePct: '5' }),
    );
  });

  it('a delivery-only document is taxed too', () => {
    const totals = documentTotals({ lines: [], deliveryCharge: '79.00', taxRatePct: '5' });
    expect(c(totals.taxTotal)).toBe('3.95');
    expect(c(totals.total)).toBe('82.95');
  });

  it('picks the rate by date and refuses unknown dates', () => {
    const rates = [
      { ratePct: '5', effectiveFrom: '2026-01-01' },
      { ratePct: '7', effectiveFrom: '2026-06-01', effectiveTo: null },
    ];
    expect(taxRateOn(rates, '2026-07-01').toString()).toBe('7');
    expectCode(() => taxRateOn(rates, '2025-12-31'), 'NO_TAX_RATE_FOR_DATE');
    invalid(() => taxRateOn(rates, '31/12/2026'));
    invalid(() => taxRateOn([{ ratePct: '5', effectiveFrom: '2026/01/01' }], '2026-07-01'));
  });
});

describe('payments', () => {
  it('cash without rounding when the setting is off', () => {
    const result = takePayment({
      method: 'CASH',
      balance: '10.01',
      tendered: '20.00',
      cashRoundingEnabled: false,
    });
    expect(c(result.amountDue)).toBe('10.01');
    expect(c(result.cashRounding)).toBe('0.00');
    expect(c(result.change)).toBe('9.99');
  });

  it('a partial card payment leaves a balance', () => {
    const result = takePayment({ method: 'CARD', balance: '361.19', tendered: '100.00' });
    expect(c(result.amount)).toBe('100.00');
    expect(c(result.overpayment)).toBe('0.00');
    expect(result.settles).toBe(false);
  });

  it('refuses bad payments', () => {
    expectCode(
      () => takePayment({ method: 'CASH', balance: '0', tendered: '1.00' }),
      'NOTHING_TO_PAY',
    );
    invalid(() => takePayment({ method: 'CARD', balance: '10.00', tendered: '-1.00' }));
    invalid(() => takePayment({ method: 'CARD', balance: '10.005', tendered: '1.00' }));
  });
});

describe('sets', () => {
  const pieces = [
    { individualPrice: '100.00', quantity: 1, takenQuantity: 1 },
    { individualPrice: '50.00', quantity: 4, takenQuantity: 2 },
  ];

  it('takes part of a piece quantity (2 of 4 chairs)', () => {
    // T = 100 + 2 × 50 = 200, F = 300, S = 270 → 200 × 270 / 300 = 180.00
    expect(c(setPrice({ setPrice: '270.00', pieces, rule: 'KEEP_SET_DISCOUNT' }))).toBe('180.00');
  });

  it('refuses bad sets', () => {
    invalid(() => setPrice({ setPrice: '-1', pieces, rule: 'KEEP_SET_DISCOUNT' }));
    invalid(() => setPrice({ setPrice: '1', pieces: [], rule: 'KEEP_SET_DISCOUNT' }));
    invalid(() =>
      setPrice({
        setPrice: '1',
        pieces: [{ individualPrice: '1', quantity: 1, takenQuantity: 2 }],
        rule: 'KEEP_SET_DISCOUNT',
      }),
    );
    invalid(() =>
      setPrice({
        setPrice: '1',
        pieces: [{ individualPrice: '-1', quantity: 1, takenQuantity: 1 }],
        rule: 'KEEP_SET_DISCOUNT',
      }),
    );
    invalid(() =>
      setPrice({
        setPrice: '1',
        pieces: [
          { individualPrice: '0', quantity: 1, takenQuantity: 1 },
          { individualPrice: '0', quantity: 1, takenQuantity: 0 },
        ],
        rule: 'KEEP_SET_DISCOUNT',
      }),
    );
    invalid(() => allocateSetLine('1.00', []));
    invalid(() => allocateSetLine('1.005', [{ individualPrice: '1', quantity: 1 }]));
    invalid(() => allocateSetLine('1.00', [{ individualPrice: '-1', quantity: 1 }]));
    invalid(() => allocateSetLine('1.00', [{ individualPrice: '1', quantity: 0 }]));
  });

  it('allocates over piece quantities (table + 4 chairs)', () => {
    const shares = allocateSetLine('999.99', [
      { individualPrice: '600.00', quantity: 1 },
      { individualPrice: '150.00', quantity: 4 },
    ]);
    // 500.00 + 500.00 = 1,000.00 is 1¢ too much: the most expensive piece (table) gives it back.
    expect(cents(shares)).toEqual(['499.99', '500.00']);
  });
});

describe('credit notes', () => {
  const base: CreditNoteInput = {
    invoice: { taxRatePct: '5', taxTotal: '15.00', deliveryCharge: '0' },
    components: [
      {
        allocatedAmount: '300.00',
        quantity: 3,
        returnedQuantity: 0,
        refundedAmount: '0',
        returnQuantity: 1,
      },
    ],
    taxAlreadyCredited: '0',
    deliveryAlreadyRefunded: false,
  };

  it('returns part of a multi-unit piece, then the last unit gets the rest', () => {
    const third = { ...base, components: [{ ...base.components[0]!, allocatedAmount: '100.00' }] };
    expect(c(creditNote(third).subtotal)).toBe('33.33');
    const last = creditNote({
      ...third,
      invoice: { ...third.invoice, taxTotal: '5.00' },
      components: [
        {
          allocatedAmount: '100.00',
          quantity: 3,
          returnedQuantity: 2,
          refundedAmount: '66.66',
          returnQuantity: 1,
        },
      ],
      taxAlreadyCredited: '3.34',
    });
    expect(c(last.subtotal)).toBe('33.34');
    expect(c(last.taxTotal)).toBe('1.66');
  });

  it('refuses bad returns', () => {
    invalid(() => creditNote({ ...base, components: [] }));
    invalid(() => creditNote({ ...base, invoice: { ...base.invoice, deliveryCharge: '-1' } }));
    expectCode(
      () => creditNote({ ...base, components: [{ ...base.components[0]!, returnedQuantity: 3 }] }),
      'RETURN_EXCEEDS_SOLD',
    );
    expectCode(
      () => creditNote({ ...base, components: [{ ...base.components[0]!, returnQuantity: 0 }] }),
      'NOTHING_TO_RETURN',
    );
    expectCode(
      () => creditNote({ ...base, deliveryAlreadyRefunded: true, refundDelivery: true }),
      'DELIVERY_ALREADY_REFUNDED',
    );
  });

  it('refunds delivery alone after every product came back', () => {
    const note = creditNote({
      invoice: { taxRatePct: '5', taxTotal: '20.00', deliveryCharge: '79.00' },
      components: [
        {
          allocatedAmount: '321.00',
          quantity: 1,
          returnedQuantity: 1,
          refundedAmount: '321.00',
          returnQuantity: 0,
        },
      ],
      taxAlreadyCredited: '16.05',
      deliveryAlreadyRefunded: false,
      refundDelivery: true,
    });
    expect(c(note.subtotal)).toBe('79.00');
    expect(c(note.taxTotal)).toBe('3.95');
  });

  it('refunds delivery on an earlier note; the last note then takes all remaining GST', () => {
    const note = creditNote({
      invoice: { taxRatePct: '5', taxTotal: '20.00', deliveryCharge: '79.00' },
      components: [
        {
          allocatedAmount: '321.00',
          quantity: 1,
          returnedQuantity: 0,
          refundedAmount: '0',
          returnQuantity: 1,
        },
      ],
      taxAlreadyCredited: '3.95',
      deliveryAlreadyRefunded: true,
    });
    expect(c(note.taxTotal)).toBe('16.05');
  });

  it("keeps the delivery's own GST back while the delivery is not refunded", () => {
    // Pieces 0.40 + delivery 79.00 → GST 3.97, of which 3.95 belongs to the delivery.
    const note = creditNote({
      invoice: { taxRatePct: '5', taxTotal: '3.97', deliveryCharge: '79.00' },
      components: [
        {
          allocatedAmount: '0.40',
          quantity: 4,
          returnedQuantity: 2,
          refundedAmount: '0.20',
          returnQuantity: 1,
        },
      ],
      taxAlreadyCredited: '0.02',
      deliveryAlreadyRefunded: false,
    });
    expect(c(note.taxTotal)).toBe('0.00'); // 0.01 would eat into the delivery's 3.95
  });

  it('refuses a piece that was refunded more than its allocated amount (or a negative refund)', () => {
    const piece = base.components[0]!;
    invalid(() =>
      creditNote({
        ...base,
        components: [{ ...piece, returnedQuantity: 1, refundedAmount: '300.01' }],
      }),
    );
    invalid(() => creditNote({ ...base, components: [{ ...piece, refundedAmount: '-0.01' }] }));
  });

  it('refuses a note when more GST was already credited than the invoice has', () => {
    invalid(() => creditNote({ ...base, taxAlreadyCredited: '15.01' }));
  });

  it('an exchange for something cheaper gives money back', () => {
    const result = exchangeDifference('300.00', '329.81');
    expect(c(result.customerPays)).toBe('0.00');
    expect(c(result.refundDue)).toBe('29.81');
  });
});

describe('profit checks', () => {
  const line = {
    lineGross: '349.00',
    totalDiscount: '200.00',
    cost: '190.00',
    minProfitPct: '15',
    discountLimitPct: '100',
  } as const;

  it('below the floor: blocked or needs a PIN, depending on the setting', () => {
    const blocked = checkLinePrice({ ...line, belowFloorAction: 'BLOCK' });
    expect(blocked.result).toBe('blocked');
    expect(blocked.reasons).toEqual(['BELOW_PROFIT_FLOOR']);
    expect(checkLinePrice({ ...line, belowFloorAction: 'REQUIRE_PIN' }).result).toBe('needsPin');
  });

  it('a line given away has no margin', () => {
    const free = checkLinePrice({
      ...line,
      totalDiscount: '349.00',
      belowFloorAction: 'REQUIRE_PIN',
    });
    expect(free.marginPct).toBeNull();
    expect(free.result).toBe('needsPin');
  });

  it('refuses bad input', () => {
    invalid(() => marginPct('0', '10'));
    invalid(() => lowestAllowedPrice('10', '100'));
    invalid(() => lowestAllowedPrice('10', '-1'));
    invalid(() => lowestAllowedPrice('-10', '15'));
    invalid(() =>
      checkLinePrice({ ...line, lineGross: '0', totalDiscount: '0', belowFloorAction: 'BLOCK' }),
    );
    invalid(() => checkLinePrice({ ...line, totalDiscount: '400.00', belowFloorAction: 'BLOCK' }));
    invalid(() => setCost([{ avgCost: '10', quantity: -1 }]));
  });

  it('adds up a set cost from piece costs', () => {
    expect(
      setCost([
        { avgCost: '600.0000', quantity: 1 },
        { avgCost: '120.5000', quantity: 4 },
      ]).toFixed(4),
    ).toBe('1082.0000');
  });
});

describe('cost, stock, balance, profit report', () => {
  it('refuses bad cost input', () => {
    invalid(() =>
      weightedAverageCost({ onHandAll: -1, oldAvgCost: '1', receivedQuantity: 1, unitCost: '1' }),
    );
    invalid(() =>
      weightedAverageCost({ onHandAll: 1, oldAvgCost: '1', receivedQuantity: 0, unitCost: '1' }),
    );
    invalid(() =>
      weightedAverageCost({ onHandAll: 1, oldAvgCost: '-1', receivedQuantity: 1, unitCost: '1' }),
    );
  });

  it('stock never shows fewer than 0 sets; refuses bad counts', () => {
    expect(availableQuantity([1], 3)).toBe(-2);
    expect(setAvailableQuantity([{ available: -2, quantity: 1 }])).toBe(0);
    invalid(() => availableQuantity([-1], 0));
    invalid(() => availableQuantity([1], -1));
    invalid(() => setAvailableQuantity([]));
    invalid(() => setAvailableQuantity([{ available: 1.5, quantity: 1 }]));
  });

  it('void payments do not count; bad payments are refused', () => {
    const result = invoiceBalance({
      total: '100.00',
      amountCredited: '10.00',
      payments: [{ amount: '50.00', status: 'VOID' }],
    });
    expect(c(result.balance)).toBe('90.00');
    invalid(() =>
      invoiceBalance({
        total: '1',
        amountCredited: '0',
        payments: [{ amount: '-1', status: 'CONFIRMED' }],
      }),
    );
  });

  it('refuses bad profit report input', () => {
    invalid(() =>
      profitReport({
        invoices: [{ subtotal: '1', items: [{ unitCost: '-1', quantity: 1 }] }],
        creditNotes: [],
        expenses: [],
      }),
    );
  });
});
