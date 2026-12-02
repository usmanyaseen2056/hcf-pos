/** Small product-text rules shared by the screens, the API and the Excel import. */

/**
 * Finish / colour names are saved in Title Case: the first letter of every word becomes a capital,
 * the rest stays as typed ("grey" → "Grey", "white marble / gold" → "White Marble / Gold",
 * "LED" stays "LED"). Extra spaces are removed.
 */
export function titleCase(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, ' ')
    .replace(
      /(^|[\s/(-])(\p{Ll})/gu,
      (_, before: string, letter: string) => before + letter.toUpperCase(),
    );
}

/** Width × Depth × Height in inches. */
export interface Dimensions {
  width: string;
  depth: string;
  height: string;
}

const INCHES = /^\d{1,3}(\.\d{1,2})?$/;

/** A size in inches as typed: a number from 0.01 to 999.99, at most 2 decimals. */
export function isInches(value: string): boolean {
  return INCHES.test(value.trim()) && Number(value.trim()) > 0;
}

/** "88 × 35 × 31 in" (how dimensions are stored and shown on screens and documents). */
export function formatDimensions(d: Dimensions): string {
  const n = (v: string) => String(Number(v.trim()));
  return `${n(d.width)} × ${n(d.depth)} × ${n(d.height)} in`;
}

/**
 * Read "88 × 35 × 31 in", "88x35x31", "88 X 35 X 31" or "88*35*31" back into its three numbers;
 * null when it is not three sizes in inches.
 */
export function parseDimensions(text: string): Dimensions | null {
  const parts = text
    .trim()
    .replace(/\s*(in|inches|")\s*$/i, '')
    .split(/\s*[×xX*]\s*/);
  if (parts.length !== 3 || !parts.every(isInches)) return null;
  const [width, depth, height] = parts as [string, string, string];
  return { width, depth, height };
}

/** How a category describes its pieces: W × D × H in inches, or a size from its own list (Beds). */
export interface PieceSizing {
  usesDimensions: boolean;
  sizeOptions: readonly string[];
}

/**
 * A piece's dimensions or size, as stored: "88 × 35 × 31 in", or the category's size ("Queen",
 * matched without caring about capitals). Empty → null. Not valid for the category → undefined.
 */
export function pieceDetail(
  text: string | null | undefined,
  sizing: PieceSizing,
): string | null | undefined {
  const t = (text ?? '').trim();
  if (!t) return null;
  if (!sizing.usesDimensions)
    return sizing.sizeOptions.find((o) => o.toLowerCase() === t.toLowerCase());
  const d = parseDimensions(t);
  return d ? formatDimensions(d) : undefined;
}

/** "Pick one of: Single, Double, Queen, King/Master" / "write width × depth × height in inches …". */
export function pieceDetailProblem(text: string, sizing: PieceSizing): string {
  return sizing.usesDimensions
    ? `Dimensions "${text}" must be width × depth × height in inches, e.g. 88 × 35 × 31`
    : `Size "${text}" must be one of: ${sizing.sizeOptions.join(', ')}`;
}
