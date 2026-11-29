/** Canadian addresses and phone numbers (SRS 4), shared by the screens and the API. */

const POSTAL = /^([A-CEGHJ-NPRSTVXY]\d[A-CEGHJ-NPRSTV-Z])\s?(\d[A-CEGHJ-NPRSTV-Z]\d)$/;

/**
 * A Canadian postal code written as A1A 1A1 ("t2x0a1" → "T2X 0A1"), or null when it is not one.
 * Letters D, F, I, O, Q, U are never used; W and Z never start a code.
 */
export function normalizePostalCode(text: string): string | null {
  const m = POSTAL.exec(text.trim().toUpperCase().replace(/\s+/g, ' '));
  return m ? `${m[1]} ${m[2]}` : null;
}

/** Only the digits of a phone number, without a leading 1 ("+1 (403) 555-0142" → "4035550142"). */
export function phoneDigits(text: string): string {
  const digits = text.replace(/\D/g, '');
  return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
}

/** "(403) 555-0142" for a 10-digit number; anything else is kept as typed (trimmed). */
export function formatPhone(text: string): string {
  const d = phoneDigits(text);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : text.trim();
}
