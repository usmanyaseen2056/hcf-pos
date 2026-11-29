import { describe, expect, it } from 'vitest';
import { formatPhone, normalizePostalCode, phoneDigits } from './address.js';

describe('Canadian postal codes (SRS 4)', () => {
  it('writes them as A1A 1A1', () => {
    expect(normalizePostalCode('t2x0a1')).toBe('T2X 0A1');
    expect(normalizePostalCode(' T2E  0B2 ')).toBe('T2E 0B2');
  });
  it('refuses what is not a postal code', () => {
    expect(normalizePostalCode('12345')).toBeNull();
    expect(normalizePostalCode('D2X 0A1')).toBeNull(); // D is never used
    expect(normalizePostalCode('W2X 0A1')).toBeNull(); // W never starts a code
    expect(normalizePostalCode('T2X 0A')).toBeNull();
  });
});

describe('phone numbers', () => {
  it('compares only the digits, without a leading 1', () => {
    expect(phoneDigits('+1 (403) 555-0142')).toBe('4035550142');
    expect(phoneDigits('403.555.0142')).toBe('4035550142');
    expect(phoneDigits('555-0142')).toBe('5550142');
  });
  it('formats 10 digits as (403) 555-0142, anything else as typed', () => {
    expect(formatPhone('4035550142')).toBe('(403) 555-0142');
    expect(formatPhone(' 555-0142 ')).toBe('555-0142');
  });
});
