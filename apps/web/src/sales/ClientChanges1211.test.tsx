/** Client changes (2026-12-11): split payment preview and the estimate's guarantee date. */
import { describe, expect, it } from 'vitest';
import { overpaymentNote, splitPreview, type SplitRow } from './PaymentPage';
import { paymentBreakdown } from '../pages/DashboardPage';
import { addDaysTo } from '../time';

const row = (method: SplitRow['method'], amount: string): SplitRow => ({
  method,
  amount,
  reference: '',
  financeCompanyId: '',
});

describe('split payment preview (calculations §19)', () => {
  it('19.1 — $210.00 = $100.00 cash + $110.00 card: nothing left, no rounding', () => {
    const p = splitPreview('210.00', [row('CASH', '100.00'), row('CARD', '110.00')]);
    expect(p.problem).toBeNull();
    expect(p.remaining).toBe('0.00');
    expect(p.result?.rows.map((r) => [r.method, r.amount.toFixed(2)])).toEqual([
      ['CASH', '100.00'],
      ['CARD', '110.00'],
    ]);
  });

  it('cash that settles the rest is rounded to 5¢; a part payment shows what is left', () => {
    const settled = splitPreview('210.03', [row('CARD', '110.00'), row('CASH', '100.05')]);
    expect(settled.remaining).toBe('0.00');
    const cash = settled.result?.rows.find((r) => r.method === 'CASH');
    expect(cash?.amount.toFixed(2)).toBe('100.03');
    expect(cash?.cashRounding.toFixed(2)).toBe('0.02');

    const part = splitPreview('500.00', [row('FINANCE', '200.00'), row('CARD', '100.00')]);
    expect(part.remaining).toBe('200.00');
    expect(part.result?.rows.every((r) => r.cashRounding.isZero())).toBe(true);
  });

  it('the exact rest typed as cash settles the bill: $2,569.83 = card 2,000 + cash 569.83 → +0.02', () => {
    const p = splitPreview('2569.83', [row('CARD', '2000'), row('CASH', '569.83')]);
    expect([p.problem, p.remaining]).toEqual([null, '0.00']);
    expect(p.result?.rows[1]?.cashRounding.toFixed(2)).toBe('0.02');
  });

  it('with a problem, remaining is still balance − rows, never the whole bill', () => {
    const p = splitPreview('210.03', [row('CARD', '110'), row('CASH', '100.04')]);
    expect(p.problem).toContain('Cash due is $100.05');
    expect(p.remaining).toBe('0.00');
    const two = splitPreview('500.00', [row('CASH', '100'), row('CASH', '50')]);
    expect(two.problem).not.toBeNull();
    expect(two.remaining).toBe('350.00');
  });

  it('dashboard: store credit and Finance show only above $0', () => {
    const pay = { CARD: '10.00', ETRANSFER: '0.00', CASH: '5.00', STORE_CREDIT: '0.00' };
    expect(paymentBreakdown({ ...pay, FINANCE: '0.00' })).toBe('Card $10.00 · Cash $5.00');
    expect(paymentBreakdown({ ...pay, FINANCE: '40.00' })).toBe(
      'Card $10.00 · Cash $5.00 · Finance $40.00',
    );
  });

  it('empty rows show the whole balance; too much on a card is a problem', () => {
    expect(splitPreview('210.00', [row('CASH', ''), row('CARD', '')])).toEqual({
      result: null,
      remaining: '210.00',
      problem: null,
    });
    expect(splitPreview('210.00', [row('CARD', '300.00')]).problem).not.toBeNull();
  });

  it('Finance can never pay more than the balance', () => {
    expect(
      overpaymentNote({
        method: 'FINANCE',
        paying: '2000.00',
        balance: '1500.00',
        customerName: 'Sarah',
      }),
    ).toContain('$1,500.00');
  });
});

describe('estimate guarantee date', () => {
  it('defaults to 30 days after today, across month and year ends', () => {
    expect(addDaysTo('2026-12-11', 30)).toBe('2027-01-10');
    expect(addDaysTo('2026-02-01', 30)).toBe('2026-03-03');
  });
});
