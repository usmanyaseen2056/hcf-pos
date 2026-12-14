/** calculations.md §21 — the money paid on a cancelled order (owner 2026-12-14), exact numbers. */
import { describe, expect, it } from 'vitest';
import { cancelRefund } from './cancelRefund.js';
import type { PaymentMethod } from './cash.js';
import { CalculationError } from './errors.js';

type Paid = [PaymentMethod, string][];
const run = (paid: Paid, allToStoreCredit = false) => {
  const r = cancelRefund({
    payments: paid.map(([method, amount]) => ({ method, amount })),
    allToStoreCredit,
  });
  return {
    refunds: r.refunds.map((x) => [x.method, x.refund.toFixed(2), x.cashRounding.toFixed(2)]),
    storeCredit: r.storeCredit.toFixed(2),
  };
};

describe('§21 refund of a cancelled order', () => {
  it('21.1 Card 110.00 + Cash 100.00 → each back the same way', () => {
    expect(
      run([
        ['CARD', '110.00'],
        ['CASH', '100.00'],
      ]),
    ).toEqual({
      refunds: [
        ['CARD', '110.00', '0.00'],
        ['CASH', '100.00', '0.00'],
      ],
      storeCredit: '0.00',
    });
  });
  it('21.2 Card 110.00 + Cash 100.03 → cash 100.05 (+0.02)', () => {
    expect(
      run([
        ['CARD', '110.00'],
        ['CASH', '100.03'],
      ]).refunds,
    ).toEqual([
      ['CARD', '110.00', '0.00'],
      ['CASH', '100.05', '0.02'],
    ]);
  });
  it('21.3 Card 110.00 + Cash 100.02 → cash 100.00 (−0.02)', () => {
    expect(
      run([
        ['CARD', '110.00'],
        ['CASH', '100.02'],
      ]),
    ).toEqual({
      refunds: [
        ['CARD', '110.00', '0.00'],
        ['CASH', '100.00', '-0.02'],
      ],
      storeCredit: '0.00',
    });
  });
  it('21.4 Finance 2,000.00 + Card 256.45 → all store credit 2,256.45', () => {
    expect(
      run([
        ['FINANCE', '2000.00'],
        ['CARD', '256.45'],
      ]),
    ).toEqual({ refunds: [], storeCredit: '2256.45' });
  });
  it('21.5 Finance alone → all store credit', () => {
    expect(run([['FINANCE', '2256.43']])).toEqual({ refunds: [], storeCredit: '2256.43' });
  });
  it('21.6 two Card payments, e-Transfer and store credit → one refund per method', () => {
    expect(
      run([
        ['CARD', '200.00'],
        ['STORE_CREDIT', '50.00'],
        ['ETRANSFER', '75.25'],
        ['CARD', '100.00'],
      ]),
    ).toEqual({
      refunds: [
        ['CARD', '300.00', '0.00'],
        ['ETRANSFER', '75.25', '0.00'],
      ],
      storeCredit: '50.00',
    });
  });
  it('21.7 the Owner chooses all to store credit → exact amount, nothing rounded', () => {
    expect(
      run(
        [
          ['CARD', '110.00'],
          ['CASH', '100.03'],
        ],
        true,
      ),
    ).toEqual({ refunds: [], storeCredit: '210.03' });
  });
  it('21.8 cash of 0.02 rounds to nothing → store credit 0.02', () => {
    expect(run([['CASH', '0.02']])).toEqual({ refunds: [], storeCredit: '0.02' });
  });
  it('21.10 Finance 50.00 + Card 60.00 + Cash 100.03 → all store credit 210.03, nothing rounded', () => {
    expect(
      run([
        ['FINANCE', '50.00'],
        ['CARD', '60.00'],
        ['CASH', '100.03'],
      ]),
    ).toEqual({ refunds: [], storeCredit: '210.03' });
  });
  it('21.9 nothing paid → nothing back; a negative amount is refused', () => {
    expect(run([])).toEqual({ refunds: [], storeCredit: '0.00' });
    expect(() => run([['CARD', '-1.00']])).toThrow(CalculationError);
  });
});
