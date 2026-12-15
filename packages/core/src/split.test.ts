/**
 * calculations.md §19 — split payments and Finance (owner 2026-12-11), exact numbers.
 * 19.12 (returns on a Finance sale) is an API rule: apps/api/test/client-changes-2026-12-11.test.ts.
 */
import type { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { splitPayment, takePayment, type SplitRowInput } from './cash.js';
import { CalculationError } from './errors.js';

const c = (value: Decimal | null) => (value ? value.toFixed(2) : null);
const split = (balance: string, rows: SplitRowInput[]) => splitPayment({ balance, rows });
const refusal = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(CalculationError);
    return (e as CalculationError).code;
  }
  throw new Error('expected a refusal');
};

describe('§19 split payments and Finance', () => {
  it('19.1 balance 210.00: Cash 100.00 + Card 110.00 → no rounding, remaining 0.00', () => {
    const r = split('210.00', [
      { method: 'CASH', amount: '100.00' },
      { method: 'CARD', amount: '110.00' },
    ]);
    expect(r.rows.map((x) => [x.method, c(x.amount), c(x.cashRounding)])).toEqual([
      ['CASH', '100.00', '0.00'],
      ['CARD', '110.00', '0.00'],
    ]);
    expect(c(r.rows[0]!.tendered)).toBe('100.00');
    expect(r.rows[1]!.tendered).toBeNull();
    expect(c(r.remaining)).toBe('0.00');
  });

  it('19.2 balance 210.03: Card 110.00 + Cash 100.05 → cash due 100.05, cashRounding +0.02', () => {
    const r = split('210.03', [
      { method: 'CARD', amount: '110.00' },
      { method: 'CASH', amount: '100.05' },
    ]);
    expect(c(r.rows[1]!.amount)).toBe('100.03');
    expect(c(r.rows[1]!.cashRounding)).toBe('0.02');
    expect(c(r.rows[1]!.change)).toBe('0.00');
    expect(c(r.remaining)).toBe('0.00');
  });

  it('19.3 balance 210.03: Cash 100.00 + Card 110.03 → card first, cash not rounded', () => {
    const r = split('210.03', [
      { method: 'CASH', amount: '100.00' },
      { method: 'CARD', amount: '110.03' },
    ]);
    expect(c(r.rows[0]!.amount)).toBe('100.00');
    expect(c(r.rows[0]!.cashRounding)).toBe('0.00');
    expect(c(r.remaining)).toBe('0.00');
  });

  it('19.4 balance 210.02: Card 110.00 + Cash 100.00 → cash due 100.00, cashRounding −0.02', () => {
    const r = split('210.02', [
      { method: 'CARD', amount: '110.00' },
      { method: 'CASH', amount: '100.00' },
    ]);
    expect(c(r.rows[1]!.amount)).toBe('100.02');
    expect(c(r.rows[1]!.cashRounding)).toBe('-0.02');
    expect(c(r.remaining)).toBe('0.00');
  });

  it('19.5 balance 210.03: Card 110.00 + Cash 50.00 → part in cash, not rounded, 50.03 left', () => {
    const r = split('210.03', [
      { method: 'CARD', amount: '110.00' },
      { method: 'CASH', amount: '50.00' },
    ]);
    expect(c(r.rows[1]!.amount)).toBe('50.00');
    expect(c(r.rows[1]!.cashRounding)).toBe('0.00');
    expect(c(r.remaining)).toBe('50.03');
  });

  it('19.6 balance 210.03: Card 110.00 + Cash 120.00 handed over → change 19.95', () => {
    const r = split('210.03', [
      { method: 'CARD', amount: '110.00' },
      { method: 'CASH', amount: '120.00' },
    ]);
    expect(c(r.rows[1]!.amount)).toBe('100.03');
    expect(c(r.rows[1]!.cashRounding)).toBe('0.02');
    expect(c(r.rows[1]!.change)).toBe('19.95');
  });

  it('19.7 balance 210.03: Card 110.00 + Cash 100.03 (the exact rest) → cash due 100.05, +0.02', () => {
    const r = split('210.03', [
      { method: 'CARD', amount: '110.00' },
      { method: 'CASH', amount: '100.03' },
    ]);
    expect(c(r.rows[1]!.amount)).toBe('100.03');
    expect(c(r.rows[1]!.cashRounding)).toBe('0.02');
    expect(c(r.rows[1]!.tendered)).toBe('100.05');
    expect(c(r.rows[1]!.change)).toBe('0.00');
    expect(c(r.remaining)).toBe('0.00');
  });

  it('19.7a the exact rest rounding down: 210.02 = Card 110.00 + Cash 100.02 → cash due 100.00, −0.02', () => {
    const r = split('210.02', [
      { method: 'CARD', amount: '110.00' },
      { method: 'CASH', amount: '100.02' },
    ]);
    expect(c(r.rows[1]!.cashRounding)).toBe('-0.02');
    expect(c(r.rows[1]!.tendered)).toBe('100.00');
    expect(c(r.rows[1]!.change)).toBe('0.00');
  });

  it('19.7b between the rest and the cash due (100.04 on 100.03 left) → refused (cash due 100.05)', () => {
    expect(() =>
      split('210.03', [
        { method: 'CARD', amount: '110.00' },
        { method: 'CASH', amount: '100.04' },
      ]),
    ).toThrow('Cash due is 100.05');
  });

  it('reviewer 2026-12-12: Card 2,000.00 + Cash 569.83 on 2,569.83 → paid, rounding +0.02', () => {
    const r = split('2569.83', [
      { method: 'CARD', amount: '2000.00' },
      { method: 'CASH', amount: '569.83' },
    ]);
    expect(c(r.rows[1]!.cashRounding)).toBe('0.02');
    expect(c(r.rows[1]!.tendered)).toBe('569.85');
    expect(c(r.remaining)).toBe('0.00');
  });

  it('19.8 balance 2,256.45: Finance 2,000.00 + Card 256.45 → paid, nothing rounded', () => {
    const r = split('2256.45', [
      { method: 'FINANCE', amount: '2000.00' },
      { method: 'CARD', amount: '256.45' },
    ]);
    expect(r.rows.map((x) => [x.method, c(x.amount), c(x.cashRounding)])).toEqual([
      ['FINANCE', '2000.00', '0.00'],
      ['CARD', '256.45', '0.00'],
    ]);
    expect(c(r.remaining)).toBe('0.00');
  });

  it('19.9 balance 2,256.43 by Finance alone → 2,256.43 (never rounded)', () => {
    const r = split('2256.43', [{ method: 'FINANCE', amount: '2256.43' }]);
    expect(c(r.rows[0]!.amount)).toBe('2256.43');
    expect(c(r.rows[0]!.cashRounding)).toBe('0.00');
    const single = takePayment({ method: 'FINANCE', balance: '2256.43', tendered: '2256.43' });
    expect(c(single.amount)).toBe('2256.43');
    expect(c(single.cashRounding)).toBe('0.00');
  });

  it('19.10 balance 2,256.45: Finance 2,000.00 + Card 300.00 → refused, more than owed', () => {
    expect(
      refusal(() =>
        split('2256.45', [
          { method: 'FINANCE', amount: '2000.00' },
          { method: 'CARD', amount: '300.00' },
        ]),
      ),
    ).toBe('PAYMENT_EXCEEDS_OWED');
  });

  it('19.11 two Cash rows, or cash with nothing left → refused', () => {
    expect(
      refusal(() =>
        split('210.00', [
          { method: 'CASH', amount: '100.00' },
          { method: 'CASH', amount: '110.00' },
        ]),
      ),
    ).toBe('INVALID_INPUT');
    expect(
      refusal(() =>
        split('210.00', [
          { method: 'CARD', amount: '210.00' },
          { method: 'CASH', amount: '5.00' },
        ]),
      ),
    ).toBe('PAYMENT_EXCEEDS_OWED');
  });

  it('refuses no rows, zero or part-cent amounts, nothing owed, part-cent balance', () => {
    expect(refusal(() => split('10.00', []))).toBe('INVALID_INPUT');
    expect(refusal(() => split('10.00', [{ method: 'CARD', amount: '0' }]))).toBe('INVALID_INPUT');
    expect(refusal(() => split('10.00', [{ method: 'CARD', amount: '1.005' }]))).toBe(
      'INVALID_INPUT',
    );
    expect(refusal(() => split('0.00', [{ method: 'CARD', amount: '1.00' }]))).toBe(
      'NOTHING_TO_PAY',
    );
    expect(refusal(() => split('10.001', [{ method: 'CARD', amount: '1.00' }]))).toBe(
      'INVALID_INPUT',
    );
  });

  it('cash rounding switched off in Settings: cash pays the rest to the cent', () => {
    const r = splitPayment({
      balance: '210.03',
      rows: [
        { method: 'CARD', amount: '110.00' },
        { method: 'CASH', amount: '100.03' },
      ],
      cashRoundingEnabled: false,
    });
    expect(c(r.rows[1]!.amount)).toBe('100.03');
    expect(c(r.rows[1]!.cashRounding)).toBe('0.00');
  });
});
