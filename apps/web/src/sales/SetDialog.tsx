/**
 * Customize set (docs/screens/SetBuilder.dc.html): remove a piece, or take fewer of it (3 of the
 * set's 4 chairs). A set is built from items (calculations §18); each piece's price in the set is
 * its price after its own piece discount. When pieces are left out the set's rule applies (§5):
 * by default only the set discount is lost, or the set discount is shared ("keep the set
 * discount"). The sale screen shows the server's price; this is the same formula.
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
  'This set is sold complete only. To sell some pieces, add them as items (search the item name).';

/** The price (null: nothing taken) and the cart line for the pieces chosen. */
export function setChoice(tile: SetTile, taken: Taken): { price: string | null; line: CartLine } {
  const units = (id: string, quantity: number) => taken[id] ?? quantity;
  let price: string | null;
  try {
    price = setPrice({
      setPrice: tile.price,
      rule: tile.pieceRemovalRule,
      pieces: tile.pieces.map((x) => ({
        individualPrice: x.priceInSet,
        quantity: x.quantity,
        takenQuantity: units(x.setItemId, x.quantity),
      })),
    }).toFixed(2);
  } catch {
    price = null;
  }
  return {
    price,
    line: {
      kind: 'SET',
      variantId: tile.variantId,
      removedSetItemIds: tile.pieces
        .filter((x) => units(x.setItemId, x.quantity) === 0)
        .map((x) => x.setItemId),
      setItemQuantities: tile.pieces
        .filter((x) => {
          const n = units(x.setItemId, x.quantity);
          return n > 0 && n < x.quantity;
        })
        .map((x) => ({ setItemId: x.setItemId, quantity: units(x.setItemId, x.quantity) })),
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
  const units = (id: string, quantity: number) => taken[id] ?? quantity;
  const set = (id: string, n: number) => setTaken((t) => ({ ...t, [id]: n }));
  const leftOut = tile.pieces.some((x) => units(x.setItemId, x.quantity) < x.quantity);
  const setDiscount = money(tile.setDiscount);
  return (
    <Dialog title={`${tile.name} — ${tile.variant}`} onClose={onClose} wide>
      <p className="muted" style={{ margin: 0 }}>
        Full set price <strong>{formatMoney(tile.price)}</strong> · Pieces bought alone:{' '}
        {formatMoney(all.toFixed(2))}
      </p>
      <div className="stack">
        {tile.pieces.map((x) => {
          const n = units(x.setItemId, x.quantity);
          const discounted = money(x.priceInSet).lessThan(x.price);
          const facts = (
            <span className="muted small">
              {x.variant} · {x.code} · {x.available} available
              {discounted &&
                ` · ${formatMoney(x.priceInSet)} each in the set (normal ${formatMoney(x.price)})`}
            </span>
          );
          const amount = (
            // Removed: the amount it would have been, struck through with the row.
            <span>
              {formatMoney(
                money(x.priceInSet)
                  .times(n > 0 ? n : x.quantity)
                  .toFixed(2),
              )}
            </span>
          );
          if (x.quantity === 1 || !canRemove)
            return (
              <button
                key={x.setItemId}
                type="button"
                className="piece-row"
                aria-pressed={n > 0}
                disabled={!canRemove}
                aria-label={`${n > 0 ? 'Remove' : 'Put back'} ${x.name}`}
                onClick={() => set(x.setItemId, n > 0 ? 0 : x.quantity)}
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
              key={x.setItemId}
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
                      onClick={() => set(x.setItemId, n - 1)}
                    >
                      −
                    </button>
                    <span className="piece-steps__count" data-testid={`taken-${x.setItemId}`}>
                      {n} of {x.quantity}
                    </span>
                    <button
                      type="button"
                      className="btn btn--small"
                      aria-label={`More ${x.name}`}
                      disabled={n >= x.quantity}
                      onClick={() => set(x.setItemId, n + 1)}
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
                  onClick={() => set(x.setItemId, n > 0 ? 0 : x.quantity)}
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
                  ? 'the set discount is shared by the pieces taken'
                  : 'each piece keeps its own discount; the set discount is lost'
              }.`
            : 'You may not change the pieces of a set ("Remove a piece from a set").'}
      </p>
      {leftOut && tile.pieceRemovalRule === 'INDIVIDUAL_PRICES' && setDiscount.greaterThan(0) && (
        <p className="alert alert--warn" data-testid="set-discount-lost" style={{ margin: 0 }}>
          Pieces left out: the set discount ({formatMoney(setDiscount.toFixed(2))}) no longer
          applies; each piece keeps its own discount.
        </p>
      )}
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
      {tile.allowPieceRemoval && (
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
