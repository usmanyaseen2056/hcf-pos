/** calculations.md §7, vectors 7.6–7.10: each credit-note row's share of the GST. */
import { describe, expect, it } from 'vitest';
import { creditNoteRowTax } from './returns.js';

const row = (amount: string, taxable = true) => ({ amount, taxable });
const shares = (rows: ReturnType<typeof row>[], tax: string) =>
  creditNoteRowTax(rows, tax).map((s) => s.toFixed(2));

describe('§7 GST per credit-note row', () => {
  it('7.6 one item 200.00, GST 10.00 → 10.00', () => {
    expect(shares([row('200.00')], '10.00')).toEqual(['10.00']);
  });
  it('7.7 1,299.00 + 314.10 + delivery 79.00, GST 84.61 → 64.95, 15.71, 3.95', () => {
    expect(shares([row('1299.00'), row('314.10'), row('79.00')], '84.61')).toEqual([
      '64.95',
      '15.71',
      '3.95',
    ]);
  });
  it('7.8 a service without GST gets 0.00', () => {
    expect(shares([row('1299.00'), row('75.00', false)], '64.95')).toEqual(['64.95', '0.00']);
  });
  it('7.9 free item, Assembly 60.00, price taken off −50.00, GST 0.50 → 0.00, 3.00, −2.50', () => {
    expect(shares([row('0.00'), row('60.00'), row('-50.00')], '0.50')).toEqual([
      '0.00',
      '3.00',
      '-2.50',
    ]);
  });
  it('7.10 four rows of 0.10, GST 0.02 → never below zero, adds up to 0.02', () => {
    const s = shares([row('0.10'), row('0.10'), row('0.10'), row('0.10')], '0.02');
    expect([...s].sort()).toEqual(['0.00', '0.00', '0.01', '0.01']);
  });
  it('no GST, or nothing with GST → 0.00', () => {
    expect(shares([row('10.00')], '0.00')).toEqual(['0.00']);
    expect(shares([row('10.00', false)], '0.50')).toEqual(['0.00']);
  });
});
