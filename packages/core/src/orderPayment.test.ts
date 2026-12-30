import { describe, expect, it } from 'vitest';
import { CalculationError } from './errors.js';
import { orderPayment, type OrderPaymentResult } from './orderPayment.js';

const show = (r: OrderPaymentResult) => ({
  parts: r.parts.map((p) => [p.applied.toFixed(2), p.cashRounding.toFixed(2)]),
  amountDue: r.amountDue.toFixed(2),
  cashRounding: r.cashRounding.toFixed(2),
  change: r.change.toFixed(2),
  overpayment: r.overpayment.toFixed(2),
  settles: r.settles,
});

describe('calculations §24 — one payment on a delivery of an edited order (owner 2026-12-30)', () => {
  it('24.1 card pays both: 946.90 + 397.95 = 1,344.85', () => {
    expect(
      show(orderPayment({ method: 'CARD', balances: ['946.90', '397.95'], amount: '1344.85' })),
    ).toEqual({
      parts: [
        ['946.90', '0.00'],
        ['397.95', '0.00'],
      ],
      amountDue: '1344.85',
      cashRounding: '0.00',
      change: '0.00',
      overpayment: '0.00',
      settles: true,
    });
  });

  it('24.2 cash settles both: 946.90 + 68.14 = 1,015.04 → cash 1,015.05, +0.01 once on the last; 1,020.00 handed, change 4.95', () => {
    expect(
      show(
        orderPayment({
          method: 'CASH',
          balances: ['946.90', '68.14'],
          amount: '1015.05',
          tendered: '1020.00',
        }),
      ),
    ).toEqual({
      parts: [
        ['946.90', '0.00'],
        ['68.14', '0.01'],
      ],
      amountDue: '1015.05',
      cashRounding: '0.01',
      change: '4.95',
      overpayment: '0.00',
      settles: true,
    });
  });

  it('24.3 cash rounds down once: 946.90 + 68.12 = 1,015.02 → 1,015.00, −0.02', () => {
    const r = orderPayment({ method: 'CASH', balances: ['946.90', '68.12'], amount: '1015.00' });
    expect(show(r).parts).toEqual([
      ['946.90', '0.00'],
      ['68.12', '-0.02'],
    ]);
    expect(r.change.toFixed(2)).toBe('0.00');
  });

  it('24.4 less than the total: card 500.00 fills the oldest invoice first', () => {
    const r = orderPayment({ method: 'CARD', balances: ['946.90', '68.14'], amount: '500.00' });
    expect(show(r).parts).toEqual([
      ['500.00', '0.00'],
      ['0.00', '0.00'],
    ]);
    expect(r.settles).toBe(false);
  });

  it('24.5 partial cash 1,000.00 (1,000.00 handed): 946.90 + 53.10, never rounded', () => {
    expect(
      show(orderPayment({ method: 'CASH', balances: ['946.90', '68.14'], amount: '1000.00' })),
    ).toMatchObject({
      parts: [
        ['946.90', '0.00'],
        ['53.10', '0.00'],
      ],
      cashRounding: '0.00',
      change: '0.00',
      settles: false,
    });
    // Handed more than the partial amount: the rest is change.
    expect(
      orderPayment({
        method: 'CASH',
        balances: ['946.90', '68.14'],
        amount: '1000.00',
        tendered: '1000.50',
      }).change.toFixed(2),
    ).toBe('0.50');
  });

  it('24.6 card above the total: 1,100.00 on 1,015.04 → 84.96 store credit', () => {
    expect(
      orderPayment({
        method: 'CARD',
        balances: ['946.90', '68.14'],
        amount: '1100.00',
      }).overpayment.toFixed(2),
    ).toBe('84.96');
  });

  it('24.7 an invoice already paid is skipped; the rounding goes on the last one that owes', () => {
    const r = orderPayment({ method: 'CASH', balances: ['68.14', '0.00'], amount: '68.15' });
    expect(show(r).parts).toEqual([
      ['68.14', '0.01'],
      ['0.00', '0.00'],
    ]);
    expect(
      orderPayment({
        method: 'CASH',
        balances: ['946.90', '68.14'],
        amount: '1015.04',
        cashRoundingEnabled: false,
      }).cashRounding.toFixed(2),
    ).toBe('0.00');
  });

  it('refuses: nothing owed, zero, not enough cash, cash short of the amount, bad cents', () => {
    expect(() => orderPayment({ method: 'CARD', balances: ['0.00'], amount: '5' })).toThrow(
      CalculationError,
    );
    expect(() => orderPayment({ method: 'CARD', balances: ['5.00'], amount: '0' })).toThrow(
      CalculationError,
    );
    expect(() =>
      orderPayment({ method: 'CASH', balances: ['10.03'], amount: '10.05', tendered: '10.00' }),
    ).toThrow(/Cash due is 10.05/);
    expect(() =>
      orderPayment({ method: 'CASH', balances: ['10.02'], amount: '5.00', tendered: '4.00' }),
    ).toThrow(CalculationError);
    expect(() => orderPayment({ method: 'CARD', balances: ['1.001'], amount: '1' })).toThrow(
      CalculationError,
    );
  });
});
