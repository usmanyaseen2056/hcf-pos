import { check, checkQuantity } from './errors.js';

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
