import { describe, expect, it } from 'vitest';
import { money, round2, round4, toMoneyString } from './money.js';

describe('round2 (half-up to cents)', () => {
  it.each([
    ['1.005', '1.01'],
    ['1.004', '1.00'],
    ['84.605', '84.61'],
    ['17.1995', '17.20'],
    ['-1.005', '-1.01'],
    ['0', '0.00'],
  ])('%s -> %s', (input, expected) => {
    expect(round2(input).toFixed(2)).toBe(expected);
  });

  it('avoids floating-point errors (0.1 + 0.2 = 0.30)', () => {
    expect(toMoneyString(money('0.1').plus('0.2'))).toBe('0.30');
  });
});

describe('round4 (half-up, average cost)', () => {
  it.each([
    ['412.33335', '412.3334'],
    ['412.33334', '412.3333'],
  ])('%s -> %s', (input, expected) => {
    expect(round4(input).toFixed(4)).toBe(expected);
  });
});

describe('toMoneyString', () => {
  it('always shows two decimals', () => {
    expect(toMoneyString('1299')).toBe('1299.00');
  });
});
