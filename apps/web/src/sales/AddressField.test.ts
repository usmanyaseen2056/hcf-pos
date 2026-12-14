import { describe, expect, it } from 'vitest';
import { nextRow, suggestionPlace } from './AddressField';

const s = { line1: '123 Main St SE', city: 'Calgary', province: 'AB', postalCode: 'T2G 1J8' };

describe('address suggestions', () => {
  it('second line: city, province and postal code; missing parts leave no gap', () => {
    expect(suggestionPlace(s)).toBe('Calgary, AB T2G 1J8');
    expect(suggestionPlace({ ...s, postalCode: '' })).toBe('Calgary, AB');
    expect(suggestionPlace({ ...s, city: '' })).toBe('AB T2G 1J8');
  });
  it('↓ starts at the first row, ↑ at the last, and both go round', () => {
    expect(nextRow(-1, 1, 5)).toBe(0);
    expect(nextRow(-1, -1, 5)).toBe(4);
    expect(nextRow(4, 1, 5)).toBe(0);
    expect(nextRow(0, -1, 5)).toBe(4);
    expect(nextRow(1, 1, 5)).toBe(2);
  });
});
