import type { Decimal } from 'decimal.js';
import { allocateProportionally, indexOfLargest } from './allocate.js';
import { CalculationError, check, checkQuantity } from './errors.js';
import { lineAmounts, type Discount } from './lines.js';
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

export interface SetFromPiecesInput {
  /** The items of the set: each one's normal price (one unit), how many, and its piece discount. */
  pieces: readonly { price: MoneyInput; quantity: number; discount?: Discount | null }[];
  /** The overall set discount, on the pieces' total after their own discounts. */
  setDiscount?: Discount | null;
}

export interface SetFromPieces {
  pieces: {
    /** One unit's price in the set: normal price − piece discount (§1 on one unit). */
    priceInSet: Decimal;
    /** The piece discount on one unit. */
    discountEach: Decimal;
    /** priceInSet × quantity ("line after discount" on the set form). */
    lineInSet: Decimal;
  }[];
  /** Σ normal price × quantity ("bought one by one"). */
  normalTotal: Decimal;
  /** Σ priceInSet × quantity: the pieces after their own discounts (F of §5). */
  piecesTotal: Decimal;
  setDiscountAmount: Decimal;
  /** S = piecesTotal − set discount: the price of the full set, fixed when it is saved. */
  setPrice: Decimal;
  /** normalTotal − S: what the customer saves against buying the pieces one by one. */
  savings: Decimal;
}

/**
 * calculations.md §18 — a set built from existing products (owner, 2026-12-07). The piece discount
 * is per unit and belongs to the piece; the set discount comes off the pieces' total and belongs to
 * the full set. E.g. Nordic Bed Queen 1,099.00 + 4 × Aria chair 149.00 at 10% off (134.10 each)
 * = 1,635.40, set discount 35.40 → S = 1,600.00. Both discounts use the §1 line rule.
 */
export function setFromPieces(input: SetFromPiecesInput): SetFromPieces {
  check(input.pieces.length > 0, 'A set needs at least one piece.');
  const pieces = input.pieces.map((piece) => {
    checkQuantity(piece.quantity, 'Piece quantity', 1);
    const unit = lineAmounts({ quantity: 1, unitPrice: piece.price, discount: piece.discount });
    return {
      priceInSet: unit.lineTotal,
      discountEach: unit.discountAmount,
      lineInSet: unit.lineTotal.times(piece.quantity),
    };
  });
  const normalTotal = round2(sum(input.pieces.map((p) => money(p.price).times(p.quantity))));
  const piecesTotal = round2(sum(pieces.map((p) => p.lineInSet)));
  const set = lineAmounts({ quantity: 1, unitPrice: piecesTotal, discount: input.setDiscount });
  return {
    pieces,
    normalTotal,
    piecesTotal,
    setDiscountAmount: set.discountAmount,
    setPrice: set.lineTotal,
    savings: normalTotal.minus(set.lineTotal),
  };
}
