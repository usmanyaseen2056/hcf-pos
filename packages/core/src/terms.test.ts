import { describe, expect, it } from 'vitest';
import { DEFAULT_TERMS_TEXT } from './terms.js';

describe('the client’s Terms & Conditions (2026-12-12)', () => {
  it('has the heading, an empty line, then the client’s text from first to last word', () => {
    const [heading, empty, body, ...more] = DEFAULT_TERMS_TEXT.split('\n');
    expect(heading).toBe('TERMS & CONDITIONS – HOME COMFORT FURNITURE INC.');
    expect([empty, more]).toEqual(['', []]);
    expect(body).toMatch(/^All sales are final\. No refunds, exchanges or cancellations for /);
    expect(body).toMatch(/All applicable statutory consumer rights remain protected\.$/);
  });

  it('fits the Settings field (2,000 characters)', () => {
    expect(DEFAULT_TERMS_TEXT.length).toBeLessThan(2000);
  });
});
