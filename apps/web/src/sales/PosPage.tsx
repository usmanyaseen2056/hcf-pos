import { formatMoney, money, percentOf, setPrice } from '@hcf/core';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import type { Me } from '../api/session';
import { Dialog } from '../components/Dialog';
import { Thumb } from '../inventory/InventoryPage';
import { LoadState } from '../settings/common';
import {
  SALE_LISTS,
  customerTypeLabel,
  useApprovers,
  useCatalog,
  useCustomer,
  usePrice,
  type Cart,
  type CartLine,
  type CatalogTile,
  type CustomerSummary,
  type Discount,
  type PricedCart,
  type PricedLine,
} from './api';
import { CustomerDialog } from './CustomerDialog';
import { amountText } from '../numbers';

const EMPTY: Cart = { customerId: null, lines: [], billDiscount: null, deliveryCharge: '0' };
const KEY = 'hcf-cart';

/** The sale in progress survives moving to another screen (this browser tab only). */
function loadCart(): { cart: Cart; customer: CustomerSummary | null } {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as { cart: Cart; customer: CustomerSummary | null };
  } catch {
    // a damaged saved cart is simply ignored
  }
  return { cart: EMPTY, customer: null };
}

const discountText = (d: Discount) =>
  !d ? '—' : d.type === 'PERCENT' ? `${money(d.value).toString()}%` : formatMoney(d.value);
const REASON: Record<string, string> = {
  BELOW_PROFIT_FLOOR: 'below the minimum profit',
  OVER_DISCOUNT_LIMIT: 'more discount than your limit',
};

/** New Sale (docs/screens/NewSale.dc.html, NewSaleOwner.dc.html). */
export function PosPage({ me }: { me: Me }) {
  const saved = useMemo(() => loadCart(), []);
  const [cart, setCart] = useState<Cart>(saved.cart);
  const [chosen, setCustomer] = useState<CustomerSummary | null>(saved.customer);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [setTile, setSetTile] = useState<Extract<CatalogTile, { kind: 'SET' }> | null>(null);
  const [discountFor, setDiscountFor] = useState<number | 'bill' | null>(null);
  const [choosingCustomer, setChoosingCustomer] = useState(false);
  const [approval, setApproval] = useState<{ priceKey: string; token: string; by: string } | null>(
    null,
  );
  const [askPin, setAskPin] = useState(false);
  const [hideProfit, setHideProfit] = useState(false);
  const [delivery, setDelivery] = useState({ date: '', windowStart: '', windowEnd: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [params] = useSearchParams();
  const estimateId = params.get('estimate');
  const presetCustomer = useCustomer(params.get('customer'));
  // "New sale for this customer" / from an estimate: that customer until someone else is chosen.
  const customer = chosen ?? (params.get('customer') ? (presetCustomer.data ?? null) : null);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const catalog = useCatalog();
  const cartWithCustomer = { ...cart, customerId: customer?.id ?? null };
  const priced = usePrice(cartWithCustomer);
  const p = cart.lines.length ? priced.data : undefined;
  const seeCost = me.permissions.includes('SEE_COST_PROFIT');
  const showProfit = seeCost && !hideProfit;

  useEffect(() => {
    sessionStorage.setItem(KEY, JSON.stringify({ cart, customer: chosen }));
  }, [cart, chosen]);

  const categories = useMemo(
    () => ['All', ...new Set((catalog.data ?? []).map((t) => t.category))],
    [catalog.data],
  );
  const tiles = (catalog.data ?? []).filter((t) => {
    if (category !== 'All' && t.category !== category) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [t.name, t.variant, t.kind === 'ITEM' ? t.code : t.pieces.map((x) => x.code).join(' ')]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });

  const update = (patch: Partial<Cart>) => setCart((c) => ({ ...c, ...patch }));
  const setLine = (i: number, patch: Partial<CartLine>) =>
    setCart((c) => ({
      ...c,
      lines: c.lines.map((l, k) => (k === i ? ({ ...l, ...patch } as CartLine) : l)),
    }));
  const addItem = (skuId: string) =>
    setCart((c) => {
      const same = c.lines.findIndex((l) => l.kind === 'ITEM' && l.skuId === skuId && !l.discount);
      if (same >= 0)
        return {
          ...c,
          lines: c.lines.map((l, k) => (k === same ? { ...l, quantity: l.quantity + 1 } : l)),
        };
      return {
        ...c,
        lines: [
          ...c.lines,
          { kind: 'ITEM', skuId, quantity: 1, discount: null, fulfilment: 'PICKUP' },
        ],
      };
    });
  const clear = () => {
    setCart(EMPTY);
    setCustomer(null);
    setApproval(null);
    setDelivery({ date: '', windowStart: '', windowEnd: '' });
    setError(null);
    sessionStorage.removeItem(KEY);
  };

  const token = approval && p && approval.priceKey === p.priceKey ? approval.token : null;
  const needsPin = !!p?.needsApproval && !token;
  const hasDelivery = cart.lines.some((l) => l.fulfilment === 'DELIVERY');

  async function run(kind: 'sale' | 'estimate' | 'quotation') {
    setError(null);
    if (!p) return;
    if (kind !== 'estimate' && !customer) {
      setChoosingCustomer(true);
      return setError('Choose the customer first.');
    }
    if (kind !== 'estimate' && needsPin) {
      setAskPin(true);
      return;
    }
    if (kind === 'sale' && p.problems.length) return setError(p.problems.join(' '));
    setBusy(true);
    try {
      if (kind === 'sale') {
        const r = await api<{ id: string; number: number }>('/sales', {
          method: 'POST',
          body: {
            ...cartWithCustomer,
            approvalToken: token,
            estimateId,
            delivery:
              hasDelivery && delivery.date
                ? {
                    date: delivery.date,
                    windowStart: delivery.windowStart || null,
                    windowEnd: delivery.windowEnd || null,
                  }
                : null,
          },
        });
        clear();
        await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
        void navigate(`/sales/invoices/${r.id}/pay`);
      } else if (kind === 'quotation') {
        const r = await api<{ id: string }>('/quotations', {
          method: 'POST',
          body: { ...cartWithCustomer, approvalToken: token, estimateId },
        });
        clear();
        await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
        void navigate(`/sales/quotations/${r.id}`);
      } else {
        const r = await api<{ id: string }>('/estimates', {
          method: 'POST',
          body: {
            customerId: customer?.id ?? null,
            cart: {
              lines: cart.lines,
              billDiscount: cart.billDiscount,
              deliveryCharge: cart.deliveryCharge,
            },
          },
        });
        clear();
        await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
        void navigate(`/sales/estimates/${r.id}`);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pos">
      <section className="stack">
        <p className="muted" style={{ margin: 0 }}>
          Tap a product to add it. Prices are before GST.
        </p>
        <input
          className="input"
          type="search"
          aria-label="Search product by name, SKU or color"
          placeholder="Search product by name, SKU or color"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="row filters" role="group" aria-label="Category">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              className={`btn btn--small${category === c ? ' btn--primary' : ''}`}
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
            >
              {c}
            </button>
          ))}
        </div>
        {!catalog.data ? (
          <LoadState query={catalog} />
        ) : (
          <div className="tiles" aria-label="Products">
            {tiles.map((t) => (
              <button
                key={t.key}
                type="button"
                className="tile"
                aria-label={`${t.name} ${t.variant}`}
                onClick={() => (t.kind === 'ITEM' ? addItem(t.skuId) : setSetTile(t))}
              >
                <Thumb productId={t.productId} hasPhoto={t.hasPhoto} />
                <span className="strong">{t.name}</span>
                <span className="muted small">
                  {t.variant}
                  {t.kind === 'SET' ? ' · Set' : ''}
                </span>
                <span className="tile__price">{formatMoney(t.price)}</span>
                <span className={`small ${t.available > 0 ? 'muted' : 'field__error'}`}>
                  {t.kind === 'SET'
                    ? `${t.available} set${t.available === 1 ? '' : 's'}`
                    : `${t.available} available`}
                </span>
                {showProfit && t.cost !== undefined && money(t.price).greaterThan(0) && (
                  <span className="small muted">
                    Cost {formatMoney(t.cost)} ·{' '}
                    {money(t.price).minus(t.cost).dividedBy(t.price).times(100).toFixed(0)}% margin
                  </span>
                )}
              </button>
            ))}
            {tiles.length === 0 && <p className="muted">No product matches.</p>}
          </div>
        )}
      </section>

      <aside className="card cart" aria-label="Current sale">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 className="card__title" style={{ margin: 0 }}>
            Current sale
          </h2>
          {seeCost && (
            <button
              type="button"
              className="btn btn--small"
              onClick={() => setHideProfit(!hideProfit)}
            >
              {hideProfit ? 'Show profit' : 'Hide profit'}
            </button>
          )}
        </div>
        {estimateId && (
          <p className="alert alert--ok small">Making a quotation or sale from an estimate.</p>
        )}
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            {customer ? (
              <>
                <span className="strong" data-testid="sale-customer">
                  {customer.name}
                </span>
                <span className="muted small block">
                  {[customer.phone, customerTypeLabel(customer.type)].filter(Boolean).join(' · ')}
                </span>
              </>
            ) : (
              <span className="muted">No customer chosen</span>
            )}
          </div>
          <button
            type="button"
            className="btn btn--small"
            onClick={() => setChoosingCustomer(true)}
          >
            {customer ? 'Change / New' : 'Choose customer'}
          </button>
        </div>

        {cart.lines.length === 0 && <p className="muted">The sale is empty. Tap a product.</p>}
        {cart.lines.map((line, i) => {
          const pl = p?.lines[i];
          return (
            <CartRow
              key={i}
              line={line}
              priced={pl}
              showProfit={showProfit}
              onQty={(q) =>
                q < 1
                  ? update({ lines: cart.lines.filter((_, k) => k !== i) })
                  : setLine(i, { quantity: q })
              }
              onDiscount={() => setDiscountFor(i)}
              onFulfilment={(f) => setLine(i, { fulfilment: f })}
              onRemove={() => update({ lines: cart.lines.filter((_, k) => k !== i) })}
            />
          );
        })}

        {cart.lines.length > 0 && (
          <>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="delivery-charge">Delivery charge</label>
                <input
                  id="delivery-charge"
                  className="input"
                  inputMode="decimal"
                  value={cart.deliveryCharge === '0' ? '' : cart.deliveryCharge}
                  placeholder="0.00"
                  onChange={(e) =>
                    update({
                      deliveryCharge:
                        amountText(e.target.value) === '' ? '0' : amountText(e.target.value),
                    })
                  }
                />
              </div>
              <div className="field">
                <span className="label">Bill discount</span>
                <button type="button" className="btn" onClick={() => setDiscountFor('bill')}>
                  {cart.billDiscount
                    ? `Bill discount ${discountText(cart.billDiscount)}`
                    : 'Add bill discount'}
                </button>
              </div>
              {hasDelivery && (
                <>
                  <div className="field">
                    <label htmlFor="delivery-date">Delivery date (optional)</label>
                    <input
                      id="delivery-date"
                      className="input"
                      type="date"
                      value={delivery.date}
                      onChange={(e) => setDelivery({ ...delivery, date: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <span className="label">Time window</span>
                    <div className="row">
                      <input
                        aria-label="From"
                        className="input"
                        type="time"
                        value={delivery.windowStart}
                        onChange={(e) => setDelivery({ ...delivery, windowStart: e.target.value })}
                      />
                      <input
                        aria-label="To"
                        className="input"
                        type="time"
                        value={delivery.windowEnd}
                        onChange={(e) => setDelivery({ ...delivery, windowEnd: e.target.value })}
                      />
                    </div>
                  </div>
                </>
              )}
            </div>
            {priced.isError && (
              <p className="alert alert--danger" role="alert">
                {errorMessage(priced.error)}
              </p>
            )}
            {p && <Totals p={p} lines={cart.lines.length} showProfit={showProfit} />}
            {p?.problems.map((x) => (
              <p key={x} className="alert alert--danger small" role="alert">
                {x}
              </p>
            ))}
            {p?.needsApproval && (
              <p className={`alert ${token ? 'alert--ok' : 'alert--danger'} small`} role="status">
                {token
                  ? `Approved by ${approval?.by}.`
                  : `A Manager or Owner PIN is needed: ${[...new Set(p.lines.flatMap((l) => l.check.reasons))].map((r) => REASON[r]).join(', ')}.`}{' '}
                {!token && (
                  <button type="button" className="link-button" onClick={() => setAskPin(true)}>
                    Enter PIN
                  </button>
                )}
              </p>
            )}
          </>
        )}
        {error && (
          <p className="alert alert--danger" role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          className="btn btn--primary btn--main"
          disabled={!p || busy || priced.isFetching}
          onClick={() => void run('sale')}
        >
          Confirm sale &amp; take payment
        </button>
        <div className="row">
          <button
            type="button"
            className="btn"
            disabled={!p || busy}
            onClick={() => void run('estimate')}
          >
            Save as Estimate
          </button>
          <button
            type="button"
            className="btn"
            disabled={!p || busy}
            onClick={() => void run('quotation')}
          >
            Save as Quotation
          </button>
          <button type="button" className="btn btn--danger" onClick={clear}>
            Clear
          </button>
        </div>
        <p className="muted small">
          Sets: tap a set, then remove any piece the customer does not want.
        </p>
      </aside>

      {choosingCustomer && (
        <CustomerDialog
          onClose={() => setChoosingCustomer(false)}
          onChosen={(c) => {
            setCustomer(c);
            setChoosingCustomer(false);
            setError(null);
          }}
        />
      )}
      {setTile && (
        <SetDialog
          tile={setTile}
          canRemove={setTile.allowPieceRemoval && me.permissions.includes('SET_PIECE_REMOVE')}
          onClose={() => setSetTile(null)}
          onAdd={(line) => {
            update({ lines: [...cart.lines, line] });
            setSetTile(null);
          }}
        />
      )}
      {discountFor !== null && (
        <DiscountDialog
          title={
            discountFor === 'bill'
              ? 'Bill discount'
              : `Discount — ${p?.lines[discountFor]?.description ?? ''}`
          }
          base={
            discountFor === 'bill'
              ? (p?.lines
                  .reduce(
                    (t, l) => t.plus(l.lineGross).minus(l.discountAmount).plus(l.billShare),
                    money('0'),
                  )
                  .toFixed(2) ?? '0')
              : (p?.lines[discountFor]?.lineGross ?? '0')
          }
          value={
            discountFor === 'bill' ? cart.billDiscount : (cart.lines[discountFor]?.discount ?? null)
          }
          onClose={() => setDiscountFor(null)}
          onSave={(d) => {
            if (discountFor === 'bill') update({ billDiscount: d });
            else setLine(discountFor, { discount: d });
            setDiscountFor(null);
          }}
        />
      )}
      {askPin && p && (
        <ApprovalDialog
          priced={p}
          onClose={() => setAskPin(false)}
          onApproved={(a) => {
            setApproval(a);
            setAskPin(false);
          }}
        />
      )}
    </div>
  );
}

function CartRow({
  line,
  priced,
  showProfit,
  onQty,
  onDiscount,
  onFulfilment,
  onRemove,
}: {
  line: CartLine;
  priced: PricedLine | undefined;
  showProfit: boolean;
  onQty: (q: number) => void;
  onDiscount: () => void;
  onFulfilment: (f: 'DELIVERY' | 'PICKUP') => void;
  onRemove: () => void;
}) {
  const label = priced?.description ?? '…';
  return (
    <div className="cart-line" aria-label={`Line ${label}`}>
      <div className="cart-line__top">
        <div>
          <span className="strong">{label}</span>
          <span className="muted small block">{priced?.detail}</span>
        </div>
        <span className="strong num">{priced ? formatMoney(priced.lineTotal) : ''}</span>
      </div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="qty">
          <button
            type="button"
            aria-label={`One less ${label}`}
            onClick={() => onQty(line.quantity - 1)}
          >
            −
          </button>
          <span aria-label={`Quantity ${label}`}>{line.quantity}</span>
          <button
            type="button"
            aria-label={`One more ${label}`}
            onClick={() => onQty(line.quantity + 1)}
          >
            +
          </button>
        </span>
        <span className="muted small">
          × {priced ? formatMoney(priced.unitPrice) : ''} · Discount {discountText(line.discount)}
          {priced && money(priced.billShare).greaterThan(0)
            ? ` (+${formatMoney(priced.billShare)} bill)`
            : ''}
        </span>
      </div>
      <div className="row small">
        <button type="button" className="link-button" onClick={onDiscount}>
          Edit discount
        </button>
        <select
          className="input"
          aria-label={`Fulfilment ${label}`}
          value={line.fulfilment}
          onChange={(e) => onFulfilment(e.target.value as 'DELIVERY' | 'PICKUP')}
          style={{ maxWidth: 170, height: 34 }}
        >
          <option value="PICKUP">Customer pickup</option>
          <option value="DELIVERY">Delivery</option>
        </select>
        <button type="button" className="link-button" onClick={onRemove}>
          Remove
        </button>
      </div>
      {priced && !priced.enoughStock && (
        <span className="field__error small">Only {priced.available} available.</span>
      )}
      {priced && priced.check.result !== 'ok' && (
        <span className="field__error small">
          {priced.check.result === 'blocked' ? 'Not allowed: ' : 'PIN needed: '}
          {priced.check.reasons.map((r) => REASON[r]).join(', ')}
        </span>
      )}
      {showProfit && priced?.owner && (
        <div className="owner-box">
          Cost {formatMoney(priced.owner.cost)} · Profit {formatMoney(priced.owner.profit)}
          {priced.owner.marginPct ? ` (${priced.owner.marginPct}%)` : ''} · Lowest allowed price{' '}
          {formatMoney(priced.owner.lowestAllowedPrice)}
        </div>
      )}
    </div>
  );
}

function Totals({ p, lines, showProfit }: { p: PricedCart; lines: number; showProfit: boolean }) {
  const t = p.totals;
  return (
    <div aria-label="Totals">
      <div className="sum-row">
        <span>Items ({lines})</span>
        <span>{formatMoney(t.itemsTotal)}</span>
      </div>
      <div className="sum-row">
        <span>Discount</span>
        <span>−{formatMoney(t.discountTotal)}</span>
      </div>
      <div className="sum-row">
        <span>Delivery charge</span>
        <span>{formatMoney(t.deliveryCharge)}</span>
      </div>
      <div className="sum-row">
        <span>Subtotal</span>
        <span data-testid="sale-subtotal">{formatMoney(t.subtotal)}</span>
      </div>
      <div className="sum-row">
        <span>GST {money(t.taxRatePct).toString()}% (on subtotal)</span>
        <span data-testid="sale-gst">{formatMoney(t.taxTotal)}</span>
      </div>
      <div className="sum-row sum-row--total">
        <span>Total</span>
        <span data-testid="sale-total">{formatMoney(t.total)}</span>
      </div>
      {p.owner &&
        (showProfit ? (
          <div className="owner-box" data-testid="sale-profit" style={{ marginTop: 8 }}>
            Profit on this sale <strong>{formatMoney(p.owner.profit)}</strong>
            {p.owner.marginPct ? ` · Margin ${p.owner.marginPct}% on products` : ''} · Your minimum:{' '}
            {p.owner.minProfitPct}%<br />
            <span className="muted">Delivery charge and GST are not counted as profit.</span>
          </div>
        ) : (
          <p className="muted small">
            Profit hidden — tap “Show profit” when the customer is not looking.
          </p>
        ))}
    </div>
  );
}

/** Customize set (docs/screens/SetBuilder.dc.html): tap a piece to remove it from the deal. */
function SetDialog({
  tile,
  canRemove,
  onClose,
  onAdd,
}: {
  tile: Extract<CatalogTile, { kind: 'SET' }>;
  canRemove: boolean;
  onClose: () => void;
  onAdd: (line: CartLine) => void;
}) {
  const [removed, setRemoved] = useState<string[]>([]);
  const all = tile.pieces.reduce((t, x) => t.plus(money(x.price).times(x.quantity)), money('0'));
  let price: string | null;
  try {
    price = setPrice({
      setPrice: tile.price,
      rule: tile.pieceRemovalRule,
      pieces: tile.pieces.map((x) => ({
        individualPrice: x.price,
        quantity: x.quantity,
        takenQuantity: removed.includes(x.pieceId) ? 0 : x.quantity,
      })),
    }).toFixed(2);
  } catch {
    price = null;
  }
  return (
    <Dialog title={`${tile.name} — ${tile.variant}`} onClose={onClose} wide>
      <p className="muted" style={{ margin: 0 }}>
        Full set price <strong>{formatMoney(tile.price)}</strong> · Pieces bought alone:{' '}
        {formatMoney(all.toFixed(2))}
      </p>
      <div className="stack">
        {tile.pieces.map((x) => {
          const taken = !removed.includes(x.pieceId);
          return (
            <button
              key={x.pieceId}
              type="button"
              className="piece-row"
              aria-pressed={taken}
              disabled={!canRemove}
              aria-label={`${taken ? 'Remove' : 'Put back'} ${x.name}`}
              onClick={() =>
                setRemoved(taken ? [...removed, x.pieceId] : removed.filter((r) => r !== x.pieceId))
              }
            >
              <span>
                {x.quantity > 1 ? `${x.quantity} × ` : ''}
                {x.name}{' '}
                <span className="muted small">
                  {x.code} · {x.available} available
                </span>
              </span>
              <span>{formatMoney(money(x.price).times(x.quantity).toFixed(2))}</span>
            </button>
          );
        })}
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        {canRemove
          ? `Price rule when a piece is removed (set by Owner): ${
              tile.pieceRemovalRule === 'KEEP_SET_DISCOUNT'
                ? 'keep the set discount on the pieces taken'
                : 'individual prices for the pieces taken'
            }.`
          : 'Pieces cannot be removed from this set.'}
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
      {tile.pieces.some((x) => x.sellSeparately) && (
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
          onClick={() =>
            onAdd({
              kind: 'SET',
              setSizeId: tile.setSizeId,
              variantId: tile.variantId,
              removedPieceIds: removed,
              quantity: 1,
              discount: null,
              fulfilment: 'PICKUP',
            })
          }
        >
          Add to sale
        </button>
      </div>
    </Dialog>
  );
}

function DiscountDialog({
  title,
  base,
  value,
  onClose,
  onSave,
}: {
  title: string;
  base: string;
  value: Discount;
  onClose: () => void;
  onSave: (d: Discount) => void;
}) {
  const [type, setType] = useState<'PERCENT' | 'AMOUNT'>(value?.type ?? 'PERCENT');
  const [amount, setAmount] = useState(value?.value ?? '');
  const ok = amount.trim() === '' || /^\d{1,8}(\.\d{1,2})?$/.test(amount.trim());
  const off =
    ok && amount.trim()
      ? type === 'PERCENT'
        ? percentOf(base, amount.trim())
        : money(amount.trim())
      : money('0');
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="choice-group" role="group" aria-label="Discount type">
        <button
          type="button"
          className="choice"
          aria-pressed={type === 'PERCENT'}
          onClick={() => setType('PERCENT')}
        >
          Percent (%)
        </button>
        <button
          type="button"
          className="choice"
          aria-pressed={type === 'AMOUNT'}
          onClick={() => setType('AMOUNT')}
        >
          Amount ($)
        </button>
      </div>
      <div className="field">
        <label htmlFor="discount-value">Discount</label>
        <input
          id="discount-value"
          className="input"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(amountText(e.target.value))}
        />
      </div>
      <div className="sum-row">
        <span>Price</span>
        <span>{formatMoney(base)}</span>
      </div>
      <div className="sum-row">
        <span>After discount</span>
        <span>{ok ? formatMoney(money(base).minus(off).toFixed(2)) : '—'}</span>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Above your own limit or below the minimum profit, a Manager or the Owner enters their PIN.
      </p>
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={() => onSave(null)}>
          No discount
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={!ok}
          onClick={() =>
            onSave(
              amount.trim() && money(amount.trim()).greaterThan(0)
                ? { type, value: amount.trim() }
                : null,
            )
          }
        >
          Apply discount
        </button>
      </div>
    </Dialog>
  );
}

/** Discount approval (docs/screens/DiscountApproval.dc.html): a Manager or the Owner enters a PIN. */
function ApprovalDialog({
  priced,
  onClose,
  onApproved,
}: {
  priced: PricedCart;
  onClose: () => void;
  onApproved: (a: { priceKey: string; token: string; by: string }) => void;
}) {
  const approvers = useApprovers();
  const [approverId, setApproverId] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const lines = priced.lines.filter((l) => l.check.result === 'needsPin');
  const submit = async () => {
    setError(null);
    try {
      const r = await api<{ token: string }>('/approvals', {
        method: 'POST',
        body: { approverId, pin, action: 'SALE_PRICE', details: { cart: priced.priceKey } },
      });
      onApproved({
        priceKey: priced.priceKey,
        token: r.token,
        by: approvers.data?.find((a) => a.id === approverId)?.fullName ?? '',
      });
    } catch (e) {
      setError(errorMessage(e));
      setPin('');
    }
  };
  return (
    <Dialog title="Discount needs approval" onClose={onClose}>
      {lines.map((l) => (
        <p key={l.index} style={{ margin: 0 }}>
          <strong>{l.description}</strong> · {l.detail}: {formatMoney(l.lineGross)} →{' '}
          {formatMoney(l.lineTotal)} ({l.check.reasons.map((r) => REASON[r]).join(', ')})
        </p>
      ))}
      <p className="muted small" style={{ margin: 0 }}>
        A Manager or the Owner must enter their PIN on this computer.
      </p>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="approval-approver">Approved by</label>
          <select
            id="approval-approver"
            className="input"
            value={approverId}
            onChange={(e) => setApproverId(e.target.value)}
          >
            <option value="">Choose…</option>
            {approvers.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.fullName} ({a.role})
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="approval-pin">PIN</label>
          <input
            id="approval-pin"
            className="input"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && void submit()}
          />
        </div>
      </div>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={!approverId || !pin}
          onClick={() => void submit()}
        >
          Approve discount
        </button>
      </div>
    </Dialog>
  );
}
