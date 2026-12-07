/** calculations.md §17 (Phase 09): expense GST, the GST report, and report percentages. */
import type { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { CalculationError } from './errors.js';
import { profitReport } from './profitReport.js';
import { changePct, expenseNet, gstIncluded, gstReport, sharePct } from './reports.js';

const c = (value: Decimal) => value.toFixed(2);

describe('§17 expenses and the GST report', () => {
  it('17.1 store purchase $27.35, GST included at 5% → GST 1.30, net 26.05', () => {
    const gst = gstIncluded('27.35', '5');
    expect(c(gst)).toBe('1.30');
    expect(c(expenseNet('27.35', gst))).toBe('26.05');
  });

  it('17.2 fuel $52.50, GST included at 5% → GST 2.50, net 50.00', () => {
    const gst = gstIncluded('52.50', '5');
    expect(c(gst)).toBe('2.50');
    expect(c(expenseNet('52.50', gst))).toBe('50.00');
  });

  it('17.3 GST typed from the receipt: 1.31 accepted (net 26.04); 30.00 refused', () => {
    expect(c(expenseNet('27.35', '1.31'))).toBe('26.04');
    expect(() => expenseNet('27.35', '30.00')).toThrow(CalculationError);
    expect(() => expenseNet('27.35', '30.00')).toThrow('cannot be more than the amount');
  });

  it('17.4 GST report: collected 102.06 − refunded 15.71 − paid 117.80 = net −31.45', () => {
    const r = gstReport({
      invoices: ['84.61', '17.45'],
      creditNotes: ['15.71'],
      supplierBills: ['152.00'],
      supplierCredits: ['38.00'],
      expenses: ['1.30', '2.50'],
    });
    expect(c(r.collected)).toBe('102.06');
    expect(c(r.refunded)).toBe('15.71');
    expect(c(r.paidOnPurchases)).toBe('114.00');
    expect(c(r.paidOnExpenses)).toBe('3.80');
    expect(c(r.paid)).toBe('117.80');
    expect(c(r.net)).toBe('-31.45');
  });

  it('17.5 vector 14.1 plus the $27.35 store purchase → expenses 136.05, net profit 521.95', () => {
    const r = profitReport({
      invoices: [
        {
          subtotal: '1692.10',
          items: [
            { unitCost: '720.00', quantity: 1 },
            { unitCost: '190.00', quantity: 1 },
          ],
        },
      ],
      creditNotes: [{ subtotal: '314.10', items: [{ unitCost: '190.00', quantity: 1 }] }],
      expenses: [
        { amountTotal: '60.00', gstAmount: '0.00', voided: false },
        { amountTotal: '52.50', gstAmount: '2.50', voided: false },
        { amountTotal: '100.00', gstAmount: '0.00', voided: true },
        { amountTotal: '27.35', gstAmount: gstIncluded('27.35', '5'), voided: false },
      ],
    });
    expect(c(r.grossProfit)).toBe('658.00');
    expect(c(r.expensesNet)).toBe('136.05');
    expect(c(r.netProfit)).toBe('521.95');
  });
});

describe('report helpers', () => {
  it('GST included at 0% is 0.00; amounts and rates may not be negative', () => {
    expect(c(gstIncluded('10.00', '0'))).toBe('0.00');
    expect(() => gstIncluded('-1', '5')).toThrow(CalculationError);
    expect(() => gstIncluded('1', '-5')).toThrow(CalculationError);
  });

  it('an expense must be more than 0 and its GST not negative', () => {
    expect(() => expenseNet('0', '0')).toThrow('more than zero');
    expect(() => expenseNet('10', '-0.01')).toThrow('must not be negative');
    expect(c(expenseNet('10.00', '10.00'))).toBe('0.00');
  });

  it('change vs the earlier period: whole percent, half-up; none when it was 0', () => {
    expect(changePct('38420.00', '35574.07')?.toString()).toBe('8');
    expect(changePct('90', '100')?.toString()).toBe('-10');
    expect(changePct('100.5', '100')?.toString()).toBe('1'); // 0.5% → 1 (half-up)
    expect(changePct('50', '-100')?.toString()).toBe('150');
    expect(changePct('100', '0')).toBeNull();
  });

  it('share of a total: one decimal, half-up; none when the total is 0', () => {
    expect(sharePct('13110.00', '38420.00')?.toFixed(1)).toBe('34.1');
    expect(sharePct('2394.84', '6842.40')?.toFixed(1)).toBe('35.0');
    expect(sharePct('1', '0')).toBeNull();
  });
});
