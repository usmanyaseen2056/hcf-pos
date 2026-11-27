import type { Decimal } from 'decimal.js';
import { allocateProportionally, indexOfLargest } from './allocate.js';
import { CalculationError, check, checkQuantity } from './errors.js';
import { money, round2, sum, type MoneyInput } from './money.js';

/** Same names as the PieceRemovalRule enum in the database. */
export type PieceRemovalRule = 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES';

export interface SetPiece {
  /** The piece's own selling price (one unit). */
  individualPrice: MoneyInput;
  /** Units of this piece in the set size (e.g. 4 chairs). */
  quantity: number;
  /** Units the customer takes (0 … quantity). */
  takenQuantity: number;
}

export interface SetPriceInput {
  /** S: the set price when every piece is taken. */
  setPrice: MoneyInput;
  pieces: readonly SetPiece[];
  rule: PieceRemovalRule;
}

/**
 * calculations.md §5 — price of a set when the customer removes pieces.
 *   F = Σ individual prices of all pieces (× quantities), T = Σ of the pieces taken
 *   all taken → S;  KEEP_SET_DISCOUNT → round2(T × S / F);  INDIVIDUAL_PRICES → T
 */
export function setPrice(input: SetPriceInput): Decimal {
  const S = money(input.setPrice);
  check(!S.isNegative(), 'The set price must not be negative.');
  check(input.pieces.length > 0, 'A set needs at least one piece.');
  for (const piece of input.pieces) {
    checkQuantity(piece.quantity, 'Piece quantity', 1);
    checkQuantity(piece.takenQuantity, 'Taken quantity');
    check(piece.takenQuantity <= piece.quantity, 'Cannot take more pieces than the set has.');
    check(!money(piece.individualPrice).isNegative(), 'Piece prices must not be negative.');
  }

  if (input.pieces.every((p) => p.takenQuantity === 0)) {
    throw new CalculationError('NO_PIECES_TAKEN', 'Choose at least one piece of the set.');
  }
  if (input.pieces.every((p) => p.takenQuantity === p.quantity)) return round2(S);

  const F = sum(input.pieces.map((p) => money(p.individualPrice).times(p.quantity)));
  const T = sum(input.pieces.map((p) => money(p.individualPrice).times(p.takenQuantity)));
  if (input.rule === 'INDIVIDUAL_PRICES') return round2(T);
  check(F.greaterThan(0), 'The pieces of this set have no prices.');
  return round2(T.times(S).dividedBy(F));
}

export interface AllocationPiece {
  /** Snapshot of the piece's own price (one unit). */
  individualPrice: MoneyInput;
  /** InvoiceLineComponent.quantity: total units of this piece on the line. */
  quantity: number;
}

/**
 * calculations.md §6 — share a set line's total (after any line discount) between its pieces:
 *   share_i = round2(lineTotal × individualPrice_i × qty_i / T)
 * The rounding difference goes to the most expensive piece; Σ shares = lineTotal exactly.
 * Saved in InvoiceLineComponent.allocatedAmount. A single item is one piece (§6.3).
 */
export function allocateSetLine(
  lineTotal: MoneyInput,
  pieces: readonly AllocationPiece[],
): Decimal[] {
  check(pieces.length > 0, 'A line needs at least one piece.');
  for (const piece of pieces) {
    checkQuantity(piece.quantity, 'Piece quantity', 1);
    check(!money(piece.individualPrice).isNegative(), 'Piece prices must not be negative.');
  }
  const total = money(lineTotal);
  check(total.decimalPlaces() <= 2, 'The line total must be in whole cents.');
  if (pieces.length === 1) return [round2(total)];

  const prices = pieces.map((p) => p.individualPrice);
  return allocateProportionally({
    total,
    weights: pieces.map((p) => money(p.individualPrice).times(p.quantity)),
    remainderIndex: indexOfLargest(prices),
  });
}

export interface SetSummaryInput {
  /** S: the set size's price. */
  setPrice: MoneyInput;
  pieces: readonly { individualPrice: MoneyInput; cost: MoneyInput; quantity: number }[];
}

export interface SetSummary {
  /** SRS 3.2: set purchase cost = Σ piece cost × quantity. */
  cost: Decimal;
  /** F: Σ individual prices × quantity ("pieces bought alone"). */
  individualTotal: Decimal;
  /** S − cost, and as % of S (null when S is 0). Owner only on screen. */
  profit: Decimal;
  profitPct: Decimal | null;
  /** "Customer saves vs pieces": F − S, and as % of F (null when F is 0). */
  savings: Decimal;
  savingsPct: Decimal | null;
}

/**
 * The figures under a set's price (AddProductSet mock-up): Modern Sofa Set 3,599.99 with pieces
 * 1,699.99 / 1,299.99 / 799.99 costing 900 / 650 / 350 → cost 1,900.00, profit 1,699.99 (47.22%),
 * customer saves 199.98 (5.26%).
 */
export function setSummary(input: SetSummaryInput): SetSummary {
  const S = money(input.setPrice);
  check(!S.isNegative(), 'The set price must not be negative.');
  check(input.pieces.length > 0, 'A set needs at least one piece.');
  for (const piece of input.pieces) checkQuantity(piece.quantity, 'Piece quantity', 1);
  const cost = round2(sum(input.pieces.map((p) => money(p.cost).times(p.quantity))));
  const individualTotal = round2(
    sum(input.pieces.map((p) => money(p.individualPrice).times(p.quantity))),
  );
  const profit = round2(S.minus(cost));
  const savings = round2(individualTotal.minus(S));
  return {
    cost,
    individualTotal,
    profit,
    profitPct: S.greaterThan(0) ? round2(profit.dividedBy(S).times(100)) : null,
    savings,
    savingsPct: individualTotal.greaterThan(0)
      ? round2(savings.dividedBy(individualTotal).times(100))
      : null,
  };
}
