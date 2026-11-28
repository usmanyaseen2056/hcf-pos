import { check, checkQuantity } from './errors.js';

/** Why a SKU is on the Re-stock list. */
export type RestockReason = 'out' | 'low' | 'blocks-set';

export interface RestockInput {
  /** Showroom + Warehouse − Reserved (calculations §11). Damaged stock is never in it. */
  available: number;
  /** Ordered from the supplier and not received yet (purchase orders, Phase 08). */
  onOrder: number;
  /** "Low-stock alert": on the list at or below this. 0 = only when out. */
  lowStockLevel: number;
  /** "Re-stock to": the level to top up to. 0 = not set. */
  restockLevel: number;
  /**
   * Set pieces only: the most of this piece any active set size needs (6 for "Table + 6 chairs").
   * 0 for single items.
   */
  setNeed?: number;
}

export interface RestockSuggestion {
  /** On the Re-stock list at all. */
  needed: boolean;
  reasons: RestockReason[];
  /** The level the suggestion tops up to. */
  target: number;
  /** Units to order: never below 0. */
  suggested: number;
}

/**
 * calculations.md §15 — the Re-stock list:
 *   on the list      = available ≤ 0, or available ≤ low-stock alert, or (set piece) available < setNeed
 *   target           = max(Re-stock to, or alert + 1 when Re-stock to is not set; setNeed)
 *   suggested        = max(0, target − available − on order)
 */
export function restockSuggestion(input: RestockInput): RestockSuggestion {
  check(Number.isInteger(input.available), 'Available must be a whole number.');
  checkQuantity(input.onOrder, 'On order');
  checkQuantity(input.lowStockLevel, 'Low-stock alert');
  checkQuantity(input.restockLevel, 'Re-stock to');
  const setNeed = input.setNeed ?? 0;
  checkQuantity(setNeed, 'Pieces needed for a set');

  const reasons: RestockReason[] = [];
  if (input.available <= 0) reasons.push('out');
  else if (input.lowStockLevel > 0 && input.available <= input.lowStockLevel) reasons.push('low');
  if (setNeed > 0 && input.available < setNeed) reasons.push('blocks-set');

  const level = input.restockLevel > 0 ? input.restockLevel : input.lowStockLevel + 1;
  const target = Math.max(level, setNeed);
  const suggested = Math.max(0, target - input.available - input.onOrder);
  return { needed: reasons.length > 0, reasons, target, suggested };
}

/**
 * "Re-stock to" must be empty (0) or more than the low-stock alert; otherwise the item would still
 * be low right after re-stocking. Returns the message to show, or null when the pair is fine.
 */
export function restockLevelProblem(lowStockLevel: number, restockLevel: number): string | null {
  if (restockLevel > 0 && restockLevel <= lowStockLevel)
    return `Re-stock to (${restockLevel}) must be more than the low-stock alert (${lowStockLevel}), or empty.`;
  return null;
}
