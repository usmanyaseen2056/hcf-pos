/**
 * calculations.md §22 — "Cancel some pieces" (client 2026-12-28), exact numbers. The credit for the
 * pieces is the §7 credit note (allocated share + GST once per note); the money back is split by
 * partialCancelRefund.
 */
import { describe, expect, it } from 'vitest';
import { partialCancelRefund } from './cancelRefund.js';
import type { PaymentMethod } from './cash.js';
import { CalculationError } from './errors.js';
import { money } from './money.js';
import { creditNote, type ReturnComponent } from './returns.js';

type Left = [PaymentMethod, string][];
const back = (amount: string, left: Left, allToStoreCredit = false) => {
  const r = partialCancelRefund({
    amount,
    available: left.map(([method, a]) => ({ method, amount: a })),
    allToStoreCredit,
  });
  return {
    refunds: r.refunds.map((x) => [x.method, x.refund.toFixed(2), x.cashRounding.toFixed(2)]),
    storeCredit: r.storeCredit.toFixed(2),
  };
};

/** Invoice 3.1: Milano 1,299.00 + Oslo 314.10; delivery 79.00; GST 84.61; total 1,776.71. */
const inv31 = { taxRatePct: '5', taxTotal: '84.61', deliveryCharge: '79.00' };
const piece = (allocatedAmount: string, quantity = 1, cancel = 0, done = 0, refunded = '0') =>
  ({
    allocatedAmount,
    quantity,
    returnedQuantity: done,
    refundedAmount: refunded,
    returnQuantity: cancel,
  }) satisfies ReturnComponent;
const totals = (n: ReturnType<typeof creditNote>) => [
  n.subtotal.toFixed(2),
  n.taxTotal.toFixed(2),
  n.total.toFixed(2),
];

describe('§22 the credit for the cancelled pieces', () => {
  it('22.1 / 22.2 / 22.7 cancel Oslo from 3.1 → 314.10 + GST 15.71 = 329.81; delivery stays', () => {
    const n = creditNote({
      invoice: inv31,
      components: [piece('1299.00'), piece('314.10', 1, 1)],
      taxAlreadyCredited: '0',
      deliveryAlreadyRefunded: false,
    });
    expect(totals(n)).toEqual(['314.10', '15.71', '329.81']);
    expect(n.deliveryRefund.toFixed(2)).toBe('0.00');
  });

  it('22.1 the credit lowers the balance first: owing 1,276.71 → 946.90, nothing back', () => {
    expect(money('1276.71').minus('329.81').toFixed(2)).toBe('946.90');
    expect(back('0.00', [['CARD', '500.00']])).toEqual({ refunds: [], storeCredit: '0.00' });
  });

  it('22.5 cancel the Chair of set 6.1 (3,599.99) → 757.89 + GST 37.89 = 795.78', () => {
    const n = creditNote({
      invoice: { taxRatePct: '5', taxTotal: '180.00', deliveryCharge: '0' },
      components: [piece('1610.52'), piece('1231.58'), piece('757.89', 1, 1)],
      taxAlreadyCredited: '0',
      deliveryAlreadyRefunded: false,
    });
    expect(totals(n)).toEqual(['757.89', '37.89', '795.78']);
  });

  it('22.6 Bistro 6.4: cancel 1 of 4 chairs, then the other 3 (last units take the rest)', () => {
    const invoice = { taxRatePct: '5', taxTotal: '39.95', deliveryCharge: '0' };
    const first = creditNote({
      invoice,
      components: [piece('476.63', 4, 1), piece('322.37')],
      taxAlreadyCredited: '0',
      deliveryAlreadyRefunded: false,
    });
    expect(totals(first)).toEqual(['119.16', '5.96', '125.12']);
    const last = creditNote({
      invoice,
      components: [piece('476.63', 4, 3, 1, '119.16'), piece('322.37')],
      taxAlreadyCredited: '5.96',
      deliveryAlreadyRefunded: false,
    });
    expect(totals(last)).toEqual(['357.47', '17.87', '375.34']);
    // Owner 2026-12-28: the line's GST credited in all = 5.96 + 17.87 = 23.83 = round2(476.63 × 5%).
    expect(first.taxTotal.plus(last.taxTotal).toFixed(2)).toBe('23.83');
    expect(first.subtotal.plus(last.subtotal).toFixed(2)).toBe('476.63');
  });

  it('22.8 Oslo is the last piece not delivered; the Owner credits the delivery → 412.76', () => {
    const n = creditNote({
      invoice: inv31,
      components: [piece('1299.00'), piece('314.10', 1, 1)],
      taxAlreadyCredited: '0',
      deliveryAlreadyRefunded: false,
      refundDelivery: true,
    });
    expect(totals(n)).toEqual(['393.10', '19.66', '412.76']);
  });
});

describe('§22 where the money goes back', () => {
  it('22.2 paid in full by card → card 329.81', () => {
    expect(back('329.81', [['CARD', '1776.71']])).toEqual({
      refunds: [['CARD', '329.81', '0.00']],
      storeCredit: '0.00',
    });
  });

  it('22.3 paid in full in cash → cash 329.80 (cash rounding −0.01)', () => {
    expect(back('329.81', [['CASH', '1776.71']])).toEqual({
      refunds: [['CASH', '329.80', '-0.01']],
      storeCredit: '0.00',
    });
  });

  it('22.4 Store credit 100.00 + Card 1,676.71 → store credit 100.00, card 229.81', () => {
    expect(
      back('329.81', [
        ['CARD', '1676.71'],
        ['STORE_CREDIT', '100.00'],
      ]),
    ).toEqual({ refunds: [['CARD', '229.81', '0.00']], storeCredit: '100.00' });
  });

  it('order: store credit, e-Transfer, card, then cash last', () => {
    expect(
      back('180.03', [
        ['CASH', '500.00'],
        ['CARD', '50.00'],
        ['ETRANSFER', '100.00'],
      ]),
    ).toEqual({
      refunds: [
        ['ETRANSFER', '100.00', '0.00'],
        ['CARD', '50.00', '0.00'],
        ['CASH', '30.05', '0.02'],
      ],
      storeCredit: '0.00',
    });
  });

  it('22.9 Finance sale → all store credit, exact', () => {
    expect(
      back('329.81', [
        ['FINANCE', '1776.71'],
        ['CARD', '0.00'],
      ]),
    ).toEqual({ refunds: [], storeCredit: '329.81' });
  });

  it('the Owner chooses all to store credit → exact, not rounded', () => {
    expect(back('329.81', [['CASH', '1776.71']], true)).toEqual({
      refunds: [],
      storeCredit: '329.81',
    });
  });

  it('22.11 cash that rounds to 0.00 stays as store credit', () => {
    expect(back('0.02', [['CASH', '0.02']])).toEqual({ refunds: [], storeCredit: '0.02' });
  });

  it('more than any method can take → the rest is store credit', () => {
    expect(back('329.81', [['CARD', '300.00']])).toEqual({
      refunds: [['CARD', '300.00', '0.00']],
      storeCredit: '29.81',
    });
    expect(back('10.00', [])).toEqual({ refunds: [], storeCredit: '10.00' });
  });

  it('a negative amount is refused', () => {
    expect(() => back('-1.00', [['CARD', '5.00']])).toThrow(CalculationError);
    expect(() => back('1.00', [['CARD', '-5.00']])).toThrow(CalculationError);
  });
});
