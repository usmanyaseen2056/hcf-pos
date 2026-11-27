/**
 * SKU codes (SRS 3.1: every colour of every piece has its own SKU), e.g. MOD-SOF-GRY.
 * The suggestion is only a starting point: staff may edit it; the database keeps codes unique.
 */

const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);

/**
 * Three letters for a name: the first letter, then the consonants that follow; if that gives
 * fewer than three, the skipped vowels fill in, in their original order.
 * Grey → GRY, Chair → CHR, Black → BLC, Sofa → SOF, Ria → RIA, "White marble / Gold" → WHT.
 * Digits are kept ("3-Seater" → 3ST). Accents and other characters are ignored.
 */
export function abbreviate(name: string, length = 3): string {
  const letters = [...name.toUpperCase().normalize('NFD')].filter((ch) => /[A-Z0-9]/.test(ch));
  if (letters.length <= length) return letters.join('');
  const picked = new Set<number>([0]);
  for (let i = 1; i < letters.length && picked.size < length; i++) {
    if (!VOWELS.has(letters[i] as string)) picked.add(i);
  }
  for (let i = 1; i < letters.length && picked.size < length; i++) picked.add(i);
  return [...picked]
    .sort((a, b) => a - b)
    .map((i) => letters[i])
    .join('');
}

/** A SKU code that is not in `taken`: PRODUCT-PIECE-COLOUR (no piece part for single items). */
export function suggestSkuCode(
  parts: { product: string; piece?: string | null; variant: string },
  taken: ReadonlySet<string>,
): string {
  const base = [parts.product, parts.piece, parts.variant]
    .filter((p): p is string => !!p && p.trim() !== '')
    .map((p) => abbreviate(p))
    .filter((p) => p !== '')
    .join('-');
  const code = base === '' ? 'SKU' : base;
  if (!taken.has(code)) return code;
  for (let n = 2; ; n++) {
    const candidate = `${code}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Codes are stored upper-case: letters, digits and dashes, 2–40 characters. */
export const SKU_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{0,38}[A-Z0-9]$/;

export function normalizeSkuCode(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, '-');
}
