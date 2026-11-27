import { CalculationError, check, checkQuantity } from './errors.js';

/**
 * calculations.md §11 — units of one SKU that can still be sold:
 *   available = Σ onHand over locations − Σ ACTIVE reservations
 * (Stock quantities are whole numbers, not money.) A negative result means more is
 * reserved than is on hand; callers treat anything ≤ 0 as not available.
 */
export function availableQuantity(
  onHandByLocation: readonly number[],
  activeReservations: number,
): number {
  onHandByLocation.forEach((q) => checkQuantity(q, 'On-hand quantity'));
  checkQuantity(activeReservations, 'Reserved quantity');
  return onHandByLocation.reduce((total, q) => total + q, 0) - activeReservations;
}

/**
 * calculations.md §11 — how many complete set sizes can be sold:
 *   setAvailable = min over pieces of floor(available(piece) / piece quantity), never below 0.
 */
export function setAvailableQuantity(
  pieces: readonly { available: number; quantity: number }[],
): number {
  check(pieces.length > 0, 'A set needs at least one piece.');
  const counts = pieces.map((piece) => {
    check(Number.isInteger(piece.available), 'Available must be a whole number.');
    checkQuantity(piece.quantity, 'Piece quantity', 1);
    return Math.floor(piece.available / piece.quantity);
  });
  return Math.max(0, Math.min(...counts));
}

/** Stock of one SKU in one location: sellable on hand and damaged (not for sale). */
export interface StockQuantities {
  onHand: number;
  damaged: number;
}

/**
 * CLAUDE.md rule 8 — the stock after a change; refused (STOCK_NEGATIVE) if either number would go
 * below zero. `change` is + for stock coming in and − for stock going out.
 */
export function stockAfterChange(
  current: StockQuantities,
  change: { sellable: number; damaged: number },
): StockQuantities {
  checkQuantity(current.onHand, 'On-hand quantity');
  checkQuantity(current.damaged, 'Damaged quantity');
  check(
    Number.isInteger(change.sellable) && Number.isInteger(change.damaged),
    'Stock changes must be whole numbers.',
  );
  const next = {
    onHand: current.onHand + change.sellable,
    damaged: current.damaged + change.damaged,
  };
  if (next.onHand < 0) {
    throw new CalculationError(
      'STOCK_NEGATIVE',
      `Not enough stock: only ${current.onHand} for sale here. Stock can never go below zero.`,
    );
  }
  if (next.damaged < 0) {
    throw new CalculationError(
      'STOCK_NEGATIVE',
      `Not enough damaged stock: only ${current.damaged} here. Stock can never go below zero.`,
    );
  }
  return next;
}

/**
 * Stock promised to customers cannot be taken away by an adjustment, damage or count:
 * after the change, Σ on hand over all locations must still cover the active reservations.
 */
export function checkCoversReservations(onHandAllAfter: number, reserved: number): void {
  checkQuantity(reserved, 'Reserved quantity');
  if (onHandAllAfter < reserved) {
    throw new CalculationError(
      'STOCK_RESERVED',
      `${reserved} are reserved for customers' orders; this change would leave only ${onHandAllAfter} in stock.`,
    );
  }
}
