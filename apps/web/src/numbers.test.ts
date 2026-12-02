import { describe, expect, it } from 'vitest';
import { amountText, wholeNumber } from './numbers';

describe('number fields (owner testing: "08" must be 8)', () => {
  it('drops leading zeros from whole numbers', () => {
    expect(wholeNumber('08')).toBe('8');
    expect(wholeNumber('0')).toBe('0');
    expect(wholeNumber('1 2a')).toBe('12');
  });
  it('drops leading zeros from amounts but keeps 0.50', () => {
    expect(amountText('0249.50')).toBe('249.50');
    expect(amountText('0.50')).toBe('0.50');
    expect(amountText('$79')).toBe('79');
  });
});
