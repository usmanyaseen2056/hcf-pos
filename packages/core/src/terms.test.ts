import { describe, expect, it } from 'vitest';
import { DEFAULT_INVOICE_NOTE, DEFAULT_TERMS_TEXT, PREVIOUS_TERMS_TEXT } from './terms.js';

describe('the client’s Terms & Conditions (2026-12-12)', () => {
  it('has the heading, an empty line, then the client’s text from first to last word', () => {
    const [heading, empty, body, ...more] = DEFAULT_TERMS_TEXT.split('\n');
    expect(heading).toBe('TERMS & CONDITIONS – HOME COMFORT FURNITURE INC.');
    expect([empty, more]).toEqual(['', []]);
    expect(body).toMatch(
      /^Thank you for choosing Home Comfort Furniture! Full payment is required /,
    );
    expect(body).toContain(
      'All sales are final. No refunds, exchanges or cancellations for change of mind.',
    );
    expect(body).toContain('Statutory consumer rights remain protected.');
    expect(body).toMatch(/Thank you for supporting our locally owned Calgary business!$/);
  });

  it('fits the Settings field (2,000 characters)', () => {
    expect(DEFAULT_TERMS_TEXT.length).toBeLessThan(2000);
  });

  it('keeps the previous wording (to update only shops that never changed it)', () => {
    expect(PREVIOUS_TERMS_TEXT).not.toBe(DEFAULT_TERMS_TEXT);
    expect(PREVIOUS_TERMS_TEXT).toMatch(
      /All applicable statutory consumer rights remain protected\.$/,
    );
  });

  it('has the default invoice note (2026-12-20)', () => {
    expect(DEFAULT_INVOICE_NOTE).toBe('Our delivery team will call you before delivery.');
  });
});
