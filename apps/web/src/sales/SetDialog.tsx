/**
 * Customize set (docs/screens/SetBuilder.dc.html): remove a piece, or take fewer of it (3 of the
 * set's 4 chairs). Priced with the product's rule (calculations §5): "keep the set discount" or
 * "each piece's own price". The sale screen shows the server's price; this is the same formula.
 */
import { formatMoney, money, percentOf, setPrice } from '@hcf/core';
import { useState } from 'react';
import { Dialog } from '../components/Dialog';
import type { CartLine, CatalogTile } from './api';
import './pos-set.css';

type SetTile = Extract<CatalogTile, { kind: 'SET' }>;

/** Units taken per piece: all of them unless lowered or removed (0). */
export type Taken = Record<string, number>;

export const SOLD_COMPLETE =
  'This set is sold complete. To sell some pieces, use the single pieces (search the piece name).';

/** The price (null: nothing taken) and the cart line for the pieces chosen. */
export function setChoice(tile: SetTile, taken: Taken): { price: string | null; line: CartLine } {
  const units = (pieceId: string, quantity: number) => taken[pieceId] ?? quantity;
  let price: string | null;
  try {
    price = setPrice({
      setPrice: tile.price,
      rule: tile.pieceRemovalRule,
      pieces: tile.pieces.map((x) => ({
        individualPrice: x.price,
        quantity: x.quantity,
        takenQuantity: units(x.pieceId, x.quantity),
      })),
    }).toFixed(2);
  } catch {
    price = null;
  }
  return {
    price,
    line: {
      kind: 'SET',
      setSizeId: tile.setSizeId,
      variantId: tile.variantId,
      removedPieceIds: tile.pieces
        .filter((x) => units(x.pieceId, x.quantity) === 0)
        .map((x) => x.pieceId),
      pieceQuantities: tile.pieces
        .filter((x) => {
          const n = units(x.pieceId, x.quantity);
          return n > 0 && n < x.quantity;
        })
        .map((x) => ({ pieceId: x.pieceId, quantity: units(x.pieceId, x.quantity) })),
      quantity: 1,
      discount: null,
      fulfilment: 'PICKUP',
    },
  };
}

export function SetDialog({
  tile,
  canRemove,
  onClose,
  onAdd,
  initial = {},
}: {
  tile: SetTile;
  /** The product allows it and the person has SET_PIECE_REMOVE. */
  canRemove: boolean;
  onClose: () => void;
  onAdd: (line: CartLine) => void;
  /** For tests: the units already chosen. */
  initial?: Taken;
}) {
  const [taken, setTaken] = useState<Taken>(initial);
  const all = tile.pieces.reduce((t, x) => t.plus(money(x.price).times(x.quantity)), money('0'));
  const { price, line } = setChoice(tile, taken);
  const units = (pieceId: string, quantity: number) => taken[pieceId] ?? quantity;
  const set = (pieceId: string, n: number) => setTaken((t) => ({ ...t, [pieceId]: n }));
  return (
    <Dialog title={`${tile.name} — ${tile.variant}`} onClose={onClose} wide>
      <p className="muted" style={{ margin: 0 }}>
        Full set price <strong>{formatMoney(tile.price)}</strong> · Pieces bought alone:{' '}
        {formatMoney(all.toFixed(2))}
      </p>
      <div className="stack">
        {tile.pieces.map((x) => {
          const n = units(x.pieceId, x.quantity);
          const facts = (
            <span className="muted small">
              {x.code} · {x.available} available
            </span>
          );
          const amount = (
            // Removed: the amount it would have been, struck through with the row.
            <span>
              {formatMoney(
                money(x.price)
                  .times(n > 0 ? n : x.quantity)
                  .toFixed(2),
              )}
            </span>
          );
          if (x.quantity === 1 || !canRemove)
            return (
              <button
                key={x.pieceId}
                type="button"
                className="piece-row"
                aria-pressed={n > 0}
                disabled={!canRemove}
                aria-label={`${n > 0 ? 'Remove' : 'Put back'} ${x.name}`}
                onClick={() => set(x.pieceId, n > 0 ? 0 : x.quantity)}
              >
                <span>
                  {x.quantity > 1 ? `${x.quantity} × ` : ''}
                  {x.name} {facts}
                </span>
                {amount}
              </button>
            );
          // Several of this piece in the set: take fewer (1 … all), or none.
          return (
            <div
              key={x.pieceId}
              className="piece-row piece-row--steps"
              role="group"
              aria-label={x.name}
              data-removed={n === 0 || undefined}
            >
              <span>
                {x.name} {facts}
              </span>
              <span className="piece-steps">
                {n > 0 && (
                  <>
                    <button
                      type="button"
                      className="btn btn--small"
                      aria-label={`Fewer ${x.name}`}
                      disabled={n <= 1}
                      onClick={() => set(x.pieceId, n - 1)}
                    >
                      −
                    </button>
                    <span className="piece-steps__count" data-testid={`taken-${x.pieceId}`}>
                      {n} of {x.quantity}
                    </span>
                    <button
                      type="button"
                      className="btn btn--small"
                      aria-label={`More ${x.name}`}
                      disabled={n >= x.quantity}
                      onClick={() => set(x.pieceId, n + 1)}
                    >
                      +
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="btn btn--small"
                  aria-pressed={n > 0}
                  aria-label={`${n > 0 ? 'Remove' : 'Put back'} ${x.name}`}
                  onClick={() => set(x.pieceId, n > 0 ? 0 : x.quantity)}
                >
                  {n > 0 ? 'Remove' : 'Put back'}
                </button>
                {amount}
              </span>
            </div>
          );
        })}
      </div>
      <p className="small muted" style={{ margin: 0 }} data-testid="set-rule">
        {!tile.allowPieceRemoval
          ? SOLD_COMPLETE
          : canRemove
            ? `Price when pieces are left out (set by Owner): ${
                tile.pieceRemovalRule === 'KEEP_SET_DISCOUNT'
                  ? 'keep the set discount on the pieces taken'
                  : "each piece's own price for the pieces taken"
              }.`
            : 'Only a Manager or the Owner can change the pieces of a set.'}
      </p>
      {price ? (
        <div>
          <div className="sum-row">
            <span>Price</span>
            <span data-testid="set-price">{formatMoney(price)}</span>
          </div>
          <div className="sum-row">
            <span>GST 5% (added at payment)</span>
            <span>{formatMoney(percentOf(price, '5').toFixed(2))}</span>
          </div>
        </div>
      ) : (
        <p className="alert alert--danger">Choose at least one piece.</p>
      )}
      {tile.allowPieceRemoval && tile.pieces.some((x) => x.sellSeparately) && (
        <p className="small muted" style={{ margin: 0 }}>
          Selling one piece on its own at its own price? Search for it by name or SKU and add it as
          an item.
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={!price}
          onClick={() => onAdd(line)}
        >
          Add to sale
        </button>
      </div>
    </Dialog>
  );
}
