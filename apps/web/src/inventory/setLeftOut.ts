/**
 * Set form, "Can a customer buy this set with some pieces left out?" (client 2026-12-28).
 * Pure helpers for the live table under the choice and the confirm on save. The price math is the
 * core's `setPrice` (calculations §5): nothing is recalculated here.
 */
import { formatMoney, money, setPrice, type PieceRemovalRule } from '@hcf/core';

export interface LeftOutPiece {
  name: string;
  /** One unit's own price. */
  price: string;
  /** Units of this piece in the full set. */
  quantity: number;
}

export interface AloneRow {
  name: string;
  /** "BED" or "One CHAIR" (a piece the set has more than one of). */
  label: string;
  /** What one unit of this piece costs bought alone, under the chosen rule. */
  price: string;
  /** What the customer saves against the piece's own price; null when nothing. */
  saving: string | null;
  /** "BED alone: $1,411.76 (customer saves $588.24)". */
  text: string;
}

/** Each piece bought alone (one unit, the rest left out) under `rule`; [] when not computable. */
export function piecesAloneTable(
  setPriceAmount: string,
  rule: PieceRemovalRule,
  pieces: readonly LeftOutPiece[],
): AloneRow[] {
  // A set of a single unit has nothing to leave out.
  if (pieces.reduce((t, p) => t + p.quantity, 0) < 2) return [];
  try {
    return pieces.map((piece, i) => {
      const price = setPrice({
        setPrice: setPriceAmount,
        rule,
        pieces: pieces.map((p, j) => ({
          individualPrice: p.price,
          quantity: p.quantity,
          takenQuantity: j === i ? 1 : 0,
        })),
      });
      const saved = money(piece.price).minus(price);
      const saving = saved.greaterThan(0) ? formatMoney(saved) : null;
      const label = piece.quantity > 1 ? `One ${piece.name}` : piece.name;
      return {
        name: piece.name,
        label,
        price: formatMoney(price),
        saving,
        text: `${label} alone: ${formatMoney(price)}${saving ? ` (customer saves ${saving})` : ''}`,
      };
    });
  } catch {
    return [];
  }
}

export const KEEP_DISCOUNT_CONFIRM =
  'Customers buying only some pieces will still get the set discount. Are you sure?';

/** True when saving needs the owner to confirm the "keep the set discount" choice first. */
export function needsKeepDiscountConfirm(form: {
  allowPieceRemoval: boolean;
  pieceRemovalRule: PieceRemovalRule;
}): boolean {
  return form.allowPieceRemoval && form.pieceRemovalRule === 'KEEP_SET_DISCOUNT';
}
