import { formatMoney, purchaseTotals } from '@hcf/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import { Dialog } from '../components/Dialog';
import { ListTable } from '../components/ListTable';
import { useLocations } from '../inventory/api';
import { amountText, wholeNumber } from '../numbers';
import { LoadState } from '../settings/common';
import { formatLogTime } from '../time';
import { usePublicSettings } from '../api/session';
import {
  PURCHASING_LISTS,
  STATUS_PILL,
  openOrderPdf,
  useGstPct,
  useItems,
  useOrder,
  useOrders,
  useSupplierPayments,
  useSupplierReturns,
  useSuppliers,
  supplierLabel,
  type OrderDetail,
  type OrderItem,
  type SpecialOrderChoice,
} from './api';

const MONEY = /^\d{1,8}(\.\d{1,2})?$/;

/** Purchases · Suppliers sections (Purchasing mock-up). */
export function PurchasingTabs() {
  return (
    <nav className="tabs no-print" aria-label="Purchasing sections">
      <NavLink end to="/purchases" className="tabs__tab">
        Purchase orders
      </NavLink>
      <NavLink to="/suppliers" className="tabs__tab">
        Suppliers
      </NavLink>
      <NavLink to="/purchases/payments" className="tabs__tab">
        Supplier payments
      </NavLink>
      <NavLink to="/purchases/returns" className="tabs__tab">
        Supplier returns
      </NavLink>
    </nav>
  );
}

export function useRefreshPurchasing() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      PURCHASING_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey: [...queryKey] })),
    );
}

// ── Purchase orders list ──────────────────────────────────────────────────

export function PurchaseOrdersPage() {
  const [open, setOpen] = useState(false);
  const list = useOrders(open ? 'open' : undefined);
  return (
    <div className="stack-lg">
      <PurchasingTabs />
      <div className="row no-print">
        <div className="choice-group" role="group" aria-label="Show">
          <button
            type="button"
            className="choice"
            aria-pressed={!open}
            onClick={() => setOpen(false)}
          >
            All
          </button>
          <button
            type="button"
            className="choice"
            aria-pressed={open}
            onClick={() => setOpen(true)}
          >
            Open (not received yet)
          </button>
        </div>
        <span style={{ flex: 1 }} />
        <Link className="btn btn--primary" to="/purchases/orders/new">
          New purchase order
        </Link>
      </div>
      <section className="card card--list">
        {!list.data ? (
          <LoadState query={list} />
        ) : (
          <ListTable
            label="Purchase orders"
            count={list.data.length}
            noun="purchase order"
            head={
              <tr>
                <th>PO</th>
                <th>Supplier</th>
                <th>Date</th>
                <th>Expected</th>
                <th className="num">Received</th>
                <th className="num">Total</th>
                <th>Status</th>
              </tr>
            }
          >
            {list.data.length === 0 && (
              <tr>
                <td colSpan={7} className="muted">
                  No purchase orders yet.
                </td>
              </tr>
            )}
            {list.data.map((o) => (
              <tr key={o.id}>
                <td>
                  <Link to={`/purchases/orders/${o.id}`} className="strong">
                    {o.label}
                  </Link>
                </td>
                <td>{o.supplier}</td>
                <td className="nowrap">{o.date ?? '—'}</td>
                <td className="nowrap">{o.expectedAt ?? '—'}</td>
                <td className="num">
                  {o.received} / {o.ordered}
                </td>
                <td className="num">{formatMoney(o.total)}</td>
                <td>
                  <span className={`pill ${STATUS_PILL[o.status]}`}>{o.statusLabel}</span>
                </td>
              </tr>
            ))}
          </ListTable>
        )}
      </section>
    </div>
  );
}

// ── New / edit purchase order (NewPO mock-up) and Receive goods ───────────

interface DraftLine {
  skuId: string;
  code: string;
  item: string;
  variant: string;
  quantity: string;
  unitCost: string;
  forComponentId: string | null;
  specialLabel: string | null;
}

const toDraft = (o: OrderDetail): DraftLine[] =>
  o.lines.map((l) => ({
    skuId: l.skuId,
    code: l.code,
    item: l.item,
    variant: l.variant,
    quantity: String(l.quantity),
    unitCost: l.unitCost,
    forComponentId: l.forComponentId,
    specialLabel: l.specialOrder
      ? `Special order #${l.specialOrder.invoiceNumber} · ${l.specialOrder.customer}`
      : null,
  }));

export function OrderPage() {
  const { id } = useParams();
  const order = useOrder(id);
  if (id && !order.data)
    return (
      <section className="card">
        <LoadState query={order} />
      </section>
    );
  return <OrderForm key={order.data?.id ?? 'new'} order={order.data ?? null} />;
}

function OrderForm({ order }: { order: OrderDetail | null }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const refresh = useRefreshPurchasing();
  const suppliers = useSuppliers();
  const gst = useGstPct();
  const [supplierId, setSupplierId] = useState(order?.supplier.id ?? params.get('supplier') ?? '');
  const [orderedAt, setOrderedAt] = useState(order?.orderedAt ?? '');
  const [expectedAt, setExpectedAt] = useState(order?.expectedAt ?? '');
  const [notes, setNotes] = useState(order?.notes ?? '');
  const [lines, setLines] = useState<DraftLine[]>(order ? toDraft(order) : []);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [receiving, setReceiving] = useState(params.get('receive') === '1');
  const [emailing, setEmailing] = useState(false);
  const [changed, setChanged] = useState(false);
  const items = useItems(supplierId, search.trim());
  const editable = !order || order.editable;
  const gstPct = order?.gstPct ?? gst.data?.gstPct ?? '5';
  const valid = lines.every((l) => Number(l.quantity) > 0 && MONEY.test(l.unitCost));
  const totals = valid
    ? purchaseTotals(
        lines.map((l) => ({ quantity: Number(l.quantity), unitCost: l.unitCost })),
        gstPct,
      )
    : null;
  const activeSuppliers = (suppliers.data?.suppliers ?? []).filter(
    (s) => s.isActive || s.id === supplierId,
  );

  const edit = (next: DraftLine[]) => {
    setLines(next);
    setChanged(true);
  };
  const setLine = (k: number, patch: Partial<DraftLine>) =>
    edit(lines.map((l, j) => (j === k ? { ...l, ...patch } : l)));
  const add = (it: OrderItem) => {
    const at = lines.findIndex((l) => l.skuId === it.skuId);
    if (at >= 0) {
      setLine(at, { quantity: String(Number(lines[at]!.quantity || 0) + (it.quantity ?? 1)) });
      return;
    }
    edit([
      ...lines,
      {
        skuId: it.skuId,
        code: it.code,
        item: it.item,
        variant: it.variant,
        quantity: String(it.quantity ?? 1),
        unitCost: it.unitCost,
        forComponentId: null,
        specialLabel: null,
      },
    ]);
  };
  const addLowStock = async () => {
    setError(null);
    try {
      const found = await api<OrderItem[]>(`/purchasing/low-stock?supplierId=${supplierId}`);
      if (found.length === 0) return setError('Nothing of this supplier is low on stock.');
      const next = [...lines];
      for (const it of found)
        if (!next.some((l) => l.skuId === it.skuId))
          next.push({
            skuId: it.skuId,
            code: it.code,
            item: it.item,
            variant: it.variant,
            quantity: String(it.quantity ?? 1),
            unitCost: it.unitCost,
            forComponentId: null,
            specialLabel: null,
          });
      edit(next);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  /** Save (create or change); returns the order id. */
  const save = async (): Promise<string | null> => {
    setError(null);
    if (!supplierId) {
      setError('Choose the supplier.');
      return null;
    }
    if (lines.length === 0) {
      setError('Add at least one item.');
      return null;
    }
    if (!valid) {
      setError('Every line needs a quantity of 1 or more and a cost like 720.00.');
      return null;
    }
    const body = {
      supplierId,
      orderedAt: orderedAt || null,
      expectedAt: expectedAt || null,
      notes: notes.trim() || null,
      lines: lines.map((l) => ({
        skuId: l.skuId,
        quantity: Number(l.quantity),
        unitCost: l.unitCost,
        forComponentId: l.forComponentId,
      })),
    };
    setBusy(true);
    try {
      const r = order
        ? await api<{ id: string }>(`/purchasing/orders/${order.id}`, { method: 'PUT', body })
        : await api<{ id: string }>('/purchasing/orders', { method: 'POST', body });
      await refresh();
      setChanged(false);
      return r.id;
    } catch (e) {
      setError(errorMessage(e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const saveDraft = async () => {
    const savedId = await save();
    if (savedId && !order) void navigate(`/purchases/orders/${savedId}`, { replace: true });
  };

  const setStatus = async (action: 'send' | 'cancel' | 'close') => {
    if (!order) return;
    if (action === 'cancel' && !window.confirm(`Cancel ${order.label}? Nothing has arrived on it.`))
      return;
    if (
      action === 'close' &&
      !window.confirm(`Close ${order.label}? The items not received yet will not come.`)
    )
      return;
    setError(null);
    setBusy(true);
    try {
      if (action === 'send' && changed && !(await save())) return;
      await api(`/purchasing/orders/${order.id}/status`, { method: 'POST', body: { action } });
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const printOrEmail = async () => {
    const savedId = order && !changed ? order.id : await save();
    if (!savedId) return;
    openOrderPdf(savedId);
    if (!order) void navigate(`/purchases/orders/${savedId}?email=1`, { replace: true });
    else setEmailing(true);
  };

  return (
    <div className="stack-lg">
      <PurchasingTabs />
      <section className="card stack">
        <div className="row">
          <h2 className="card__title" style={{ margin: 0, flex: 1 }} data-testid="po-title">
            {order ? `Purchase order ${order.label}` : 'New purchase order'}
          </h2>
          {order && (
            <span className={`pill ${STATUS_PILL[order.status]}`} data-testid="po-status">
              {order.statusLabel}
            </span>
          )}
        </div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="po-supplier">Supplier</label>
            <select
              id="po-supplier"
              data-testid="po-supplier"
              className="input"
              value={supplierId}
              disabled={!!order}
              onChange={(e) => {
                setSupplierId(e.target.value);
                setChanged(true);
              }}
            >
              <option value="">Choose…</option>
              {activeSuppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {supplierLabel(s)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="po-date">Order date</label>
            <input
              id="po-date"
              className="input"
              type="date"
              value={orderedAt}
              disabled={!editable}
              onChange={(e) => {
                setOrderedAt(e.target.value);
                setChanged(true);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="po-expected">Expected date</label>
            <input
              id="po-expected"
              className="input"
              type="date"
              value={expectedAt}
              disabled={!editable}
              onChange={(e) => {
                setExpectedAt(e.target.value);
                setChanged(true);
              }}
            />
          </div>
        </div>

        <table className="table" aria-label="Order lines">
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Qty</th>
              {order && order.status !== 'DRAFT' && <th className="num">Received</th>}
              <th className="num">Cost</th>
              <th className="num">Total</th>
              <th>For customer order</th>
              {editable && <th aria-label="Remove" />}
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 && (
              <tr>
                <td colSpan={7} className="muted">
                  No items yet. Search below, or add the supplier's low-stock items.
                </td>
              </tr>
            )}
            {lines.map((l, k) => {
              const saved = order?.lines.find((x) => x.skuId === l.skuId);
              const total =
                Number(l.quantity) > 0 && MONEY.test(l.unitCost)
                  ? purchaseTotals([{ quantity: Number(l.quantity), unitCost: l.unitCost }], '0')
                      .subtotal
                  : null;
              return (
                <tr key={l.skuId}>
                  <td>
                    <span className="strong">{l.item}</span>
                    <span className="cell-sub">
                      {l.variant} · {l.code}
                    </span>
                  </td>
                  <td className="num">
                    {editable ? (
                      <input
                        className="input qty-input"
                        inputMode="numeric"
                        aria-label={`Qty ${l.code}`}
                        data-testid={`po-qty-${l.code}`}
                        value={l.quantity}
                        onChange={(e) => setLine(k, { quantity: wholeNumber(e.target.value) })}
                      />
                    ) : (
                      l.quantity
                    )}
                  </td>
                  {order && order.status !== 'DRAFT' && (
                    <td className="num">{saved?.receivedQty ?? 0}</td>
                  )}
                  <td className="num">
                    {editable ? (
                      <input
                        className="input qty-input"
                        style={{ width: 110 }}
                        inputMode="decimal"
                        aria-label={`Cost ${l.code}`}
                        data-testid={`po-cost-${l.code}`}
                        value={l.unitCost}
                        onChange={(e) => setLine(k, { unitCost: amountText(e.target.value) })}
                      />
                    ) : (
                      formatMoney(l.unitCost)
                    )}
                  </td>
                  <td className="num">{total ? formatMoney(total) : '—'}</td>
                  <td>
                    {editable ? (
                      <SpecialOrderPicker
                        skuId={l.skuId}
                        code={l.code}
                        value={l.forComponentId}
                        label={l.specialLabel}
                        onChange={(forComponentId, specialLabel) =>
                          setLine(k, { forComponentId, specialLabel })
                        }
                      />
                    ) : (
                      (l.specialLabel ?? '—')
                    )}
                  </td>
                  {editable && (
                    <td>
                      <button
                        type="button"
                        className="btn btn--small"
                        aria-label={`Remove ${l.code}`}
                        onClick={() => edit(lines.filter((_, j) => j !== k))}
                      >
                        Remove
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>

        {editable && supplierId && (
          <div className="stack">
            <div className="row">
              <input
                className="input"
                type="search"
                aria-label="Add item: search this supplier's products"
                data-testid="po-item-search"
                placeholder="Add item: search this supplier's products"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <button type="button" className="btn" onClick={() => void addLowStock()}>
                Add low-stock items
              </button>
            </div>
            {search.trim() && (
              <ul className="list" aria-label="Items found">
                {(items.data ?? []).map((it) => (
                  <li key={it.skuId} className="list__row">
                    <span>
                      <span className="strong">{it.item}</span>{' '}
                      <span className="muted small">
                        {it.variant} · {it.code} · last cost {formatMoney(it.unitCost)}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="btn btn--small"
                      data-testid={`po-add-${it.code}`}
                      onClick={() => add(it)}
                    >
                      Add
                    </button>
                  </li>
                ))}
                {items.data?.length === 0 && <li className="muted">Nothing found.</li>}
              </ul>
            )}
          </div>
        )}

        <div style={{ maxWidth: 420, marginLeft: 'auto', width: '100%' }}>
          <div className="sum-row">
            <span>Subtotal</span>
            <span data-testid="po-subtotal">{totals ? formatMoney(totals.subtotal) : '—'}</span>
          </div>
          <div className="sum-row">
            <span>GST {gstPct.replace(/\.?0+$/, '')}% (paid to supplier)</span>
            <span data-testid="po-gst">{totals ? formatMoney(totals.gst) : '—'}</span>
          </div>
          <div className="sum-row sum-row--total">
            <span>Total</span>
            <span data-testid="po-total">{totals ? formatMoney(totals.total) : '—'}</span>
          </div>
        </div>

        <div className="field">
          <label htmlFor="po-notes">Notes for the supplier (optional)</label>
          <textarea
            id="po-notes"
            className="input"
            rows={2}
            value={notes}
            disabled={!editable}
            onChange={(e) => {
              setNotes(e.target.value);
              setChanged(true);
            }}
          />
        </div>

        {error && (
          <p className="alert alert--danger" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          {editable && (
            <button
              type="button"
              className="btn"
              data-testid="po-save"
              disabled={busy}
              onClick={() => void saveDraft()}
            >
              {order ? 'Save changes' : 'Save draft'}
            </button>
          )}
          <button
            type="button"
            className="btn"
            data-testid="po-print"
            disabled={busy}
            onClick={() => void printOrEmail()}
          >
            Print / email to supplier
          </button>
          {order?.status === 'DRAFT' && (
            <button
              type="button"
              className="btn btn--primary"
              data-testid="po-send"
              disabled={busy}
              onClick={() => void setStatus('send')}
            >
              Mark as sent
            </button>
          )}
          {order?.canReceive && !receiving && (
            <button
              type="button"
              className="btn btn--primary"
              data-testid="po-receive"
              disabled={busy || changed}
              title={changed ? 'Save the changes first' : undefined}
              onClick={() => setReceiving(true)}
            >
              Receive goods
            </button>
          )}
          <span style={{ flex: 1 }} />
          {order && (order.status === 'DRAFT' || order.status === 'SENT') && order.editable && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void setStatus('cancel')}
            >
              Cancel order
            </button>
          )}
          {order?.status === 'PARTIALLY_RECEIVED' && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void setStatus('close')}
            >
              Close (the rest will not come)
            </button>
          )}
        </div>
      </section>

      {order && receiving && <ReceiveForm order={order} onClose={() => setReceiving(false)} />}

      {order && order.receipts.length > 0 && (
        <section className="card stack">
          <h2 className="card__title">Goods received</h2>
          <table className="table" aria-label="Goods received">
            <thead>
              <tr>
                <th>Receipt</th>
                <th>When</th>
                <th>Into</th>
                <th className="num">Good</th>
                <th className="num">Damaged</th>
                <th className="num">Amount (before GST)</th>
                <th>Supplier bill</th>
              </tr>
            </thead>
            <tbody>
              {order.receipts.map((r) => (
                <tr key={r.id}>
                  <td className="strong">{r.label}</td>
                  <td className="nowrap">
                    <ShopTime iso={r.at} /> · {r.receivedBy}
                  </td>
                  <td>{r.location}</td>
                  <td className="num">{r.good}</td>
                  <td className="num">{r.damaged}</td>
                  <td className="num">{formatMoney(r.amount)}</td>
                  <td>
                    {r.bills.length ? (
                      r.bills.join(', ')
                    ) : (
                      <Link
                        className="btn btn--small"
                        to={`/suppliers?id=${order.supplier.id}&bill=${r.id}`}
                      >
                        Enter bill
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small" style={{ margin: 0 }}>
            Damaged units are in Inventory → Damaged stock. Return them to the supplier from the
            Suppliers page.
          </p>
        </section>
      )}

      {order && (emailing || params.get('email') === '1') && (
        <PoEmailDialog
          order={order}
          onClose={() => {
            setEmailing(false);
            if (params.get('email'))
              void navigate(`/purchases/orders/${order.id}`, { replace: true });
          }}
        />
      )}
    </div>
  );
}

function ShopTime({ iso }: { iso: string }) {
  const tz = usePublicSettings().data?.timeZone;
  return <>{formatLogTime(new Date(iso), tz)}</>;
}

function SpecialOrderPicker({
  skuId,
  code,
  value,
  label,
  onChange,
}: {
  skuId: string;
  code: string;
  value: string | null;
  label: string | null;
  onChange: (componentId: string | null, label: string | null) => void;
}) {
  const [choices, setChoices] = useState<SpecialOrderChoice[] | null>(null);
  const load = async () => {
    if (choices) return;
    try {
      setChoices(await api<SpecialOrderChoice[]>(`/purchasing/special-orders?skuId=${skuId}`));
    } catch {
      setChoices([]);
    }
  };
  return (
    <select
      className="input"
      aria-label={`For customer order ${code}`}
      value={value ?? ''}
      onFocus={() => void load()}
      onMouseDown={() => void load()}
      onChange={(e) => {
        const c = choices?.find((x) => x.componentId === e.target.value);
        onChange(
          c ? c.componentId : null,
          c ? `Special order #${c.invoiceNumber} · ${c.customer}` : null,
        );
      }}
    >
      <option value="">— (for stock)</option>
      {value && !choices && <option value={value}>{label ?? 'Special order'}</option>}
      {(choices ?? []).map((c) => (
        <option key={c.componentId} value={c.componentId}>
          Special order #{c.invoiceNumber} · {c.customer} ({c.quantity} waiting)
        </option>
      ))}
    </select>
  );
}

function ReceiveForm({ order, onClose }: { order: OrderDetail; onClose: () => void }) {
  const locations = useLocations();
  const refresh = useRefreshPurchasing();
  const warehouse = locations.data?.find((l) => l.name === 'Warehouse')?.id ?? '';
  const [locationId, setLocationId] = useState('');
  const [note, setNote] = useState('');
  const open = order.lines.filter((l) => l.receivedQty < l.quantity);
  const [rows, setRows] = useState(
    Object.fromEntries(
      open.map((l) => [
        l.id,
        { good: String(l.quantity - l.receivedQty), damaged: '0', unitCost: l.unitCost },
      ]),
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const where = locationId || warehouse;

  const confirm = async () => {
    setError(null);
    setBusy(true);
    try {
      const r = await api<{ label: string; statusLabel: string }>(
        `/purchasing/orders/${order.id}/receive`,
        {
          method: 'POST',
          body: {
            locationId: where,
            note: note.trim() || null,
            lines: open.map((l) => ({
              poLineId: l.id,
              good: Number(rows[l.id]!.good || 0),
              damaged: Number(rows[l.id]!.damaged || 0),
              unitCost: rows[l.id]!.unitCost,
            })),
          },
        },
      );
      setDone(
        `${r.label} saved: the stock is in. ${order.label} is now ${r.statusLabel.toLowerCase()}.`,
      );
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (done)
    return (
      <section className="card stack">
        <p className="alert alert--ok" role="status" data-testid="receive-done">
          {done}
        </p>
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </section>
    );

  return (
    <section className="card stack" aria-label="Receive goods">
      <h2 className="card__title">
        Receive goods · {order.label} [{order.supplier.name}]
        {order.expectedAt ? ` · Expected ${order.expectedAt}` : ''}
      </h2>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="gr-location">Into</label>
          <select
            id="gr-location"
            data-testid="gr-location"
            className="input"
            value={where}
            onChange={(e) => setLocationId(e.target.value)}
          >
            {(locations.data ?? []).map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="gr-note">Note (optional, e.g. what is damaged)</label>
          <input
            id="gr-note"
            className="input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      </div>
      <table className="table" aria-label="Receive lines">
        <thead>
          <tr>
            <th>Item</th>
            <th className="num">Ordered</th>
            <th className="num">Received before</th>
            <th className="num">Receiving now</th>
            <th className="num">Damaged</th>
            <th className="num">Unit cost</th>
          </tr>
        </thead>
        <tbody>
          {open.map((l) => {
            const r = rows[l.id]!;
            const set = (patch: Partial<typeof r>) =>
              setRows({ ...rows, [l.id]: { ...r, ...patch } });
            return (
              <tr key={l.id}>
                <td>
                  <span className="strong">{l.item}</span>
                  <span className="cell-sub">
                    {l.variant} · {l.code}
                    {l.specialOrder ? ` · Special order #${l.specialOrder.invoiceNumber}` : ''}
                  </span>
                </td>
                <td className="num">{l.quantity}</td>
                <td className="num">{l.receivedQty}</td>
                <td className="num">
                  <input
                    className="input qty-input"
                    inputMode="numeric"
                    aria-label={`Receiving now ${l.code}`}
                    data-testid={`gr-good-${l.code}`}
                    value={r.good}
                    onChange={(e) => set({ good: wholeNumber(e.target.value) })}
                  />
                </td>
                <td className="num">
                  <input
                    className="input qty-input"
                    inputMode="numeric"
                    aria-label={`Damaged ${l.code}`}
                    data-testid={`gr-damaged-${l.code}`}
                    value={r.damaged}
                    onChange={(e) => set({ damaged: wholeNumber(e.target.value) })}
                  />
                </td>
                <td className="num">
                  <input
                    className="input qty-input"
                    style={{ width: 110 }}
                    inputMode="decimal"
                    aria-label={`Unit cost ${l.code}`}
                    value={r.unitCost}
                    onChange={(e) => set({ unitCost: amountText(e.target.value) })}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted small" style={{ margin: 0 }}>
        Receiving now = good units. Damaged items go to Damaged stock (not for sale); you can return
        them to the supplier later. The average cost is updated from the good units.
      </p>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--primary"
          data-testid="gr-confirm"
          disabled={busy || !where}
          onClick={() => void confirm()}
        >
          Confirm receipt — add to stock
        </button>
      </div>
    </section>
  );
}

function PoEmailDialog({ order, onClose }: { order: OrderDetail; onClose: () => void }) {
  const [to, setTo] = useState(order.supplier.email ?? '');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const send = async () => {
    setError(null);
    try {
      await api(`/purchasing/orders/${order.id}/email`, { method: 'POST', body: { to } });
      setSent(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Dialog title={`Email ${order.label} to the supplier`} onClose={onClose}>
      {sent ? (
        <p className="alert alert--ok" role="status">
          Queued. It is sent within a minute when the internet and email settings work.
        </p>
      ) : (
        <>
          <p className="muted small" style={{ margin: 0 }}>
            The PDF opened in a new tab to print. To email it too, check the address and press Send.
          </p>
          <div className="field">
            <label htmlFor="po-email-to">Send to</label>
            <input
              id="po-email-to"
              className="input"
              type="email"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
        </>
      )}
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="btn" data-testid="po-email-close" onClick={onClose}>
          {sent ? 'Close' : 'Print only'}
        </button>
        {!sent && (
          <button
            type="button"
            className="btn btn--primary"
            disabled={!to.trim()}
            onClick={() => void send()}
          >
            Send
          </button>
        )}
      </div>
    </Dialog>
  );
}

// ── Supplier payments and returns lists ───────────────────────────────────

export function SupplierPaymentsPage() {
  const list = useSupplierPayments();
  return (
    <div className="stack-lg">
      <PurchasingTabs />
      <div className="row no-print">
        <p className="muted" style={{ margin: 0, flex: 1 }}>
          Every payment to a supplier. Record a payment from the supplier's page.
        </p>
        <Link className="btn btn--primary" to="/suppliers">
          Record payment
        </Link>
      </div>
      <section className="card card--list">
        {!list.data ? (
          <LoadState query={list} />
        ) : (
          <ListTable
            label="Supplier payments"
            count={list.data.length}
            noun="payment"
            head={
              <tr>
                <th>Date</th>
                <th>Supplier</th>
                <th>Method</th>
                <th>Bills</th>
                <th>By</th>
                <th className="num">Amount</th>
              </tr>
            }
          >
            {list.data.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  No supplier payments yet.
                </td>
              </tr>
            )}
            {list.data.map((p) => (
              <tr key={p.id}>
                <td className="nowrap">{p.date}</td>
                <td>
                  <Link to={`/suppliers?id=${p.supplierId}`}>{p.supplier}</Link>
                </td>
                <td>
                  {p.method}
                  {p.reference ? <span className="cell-sub">{p.reference}</span> : null}
                </td>
                <td>{p.bills.join(', ')}</td>
                <td>{p.by}</td>
                <td className="num">{formatMoney(p.amount)}</td>
              </tr>
            ))}
          </ListTable>
        )}
      </section>
    </div>
  );
}

export function SupplierReturnsPage() {
  const list = useSupplierReturns();
  return (
    <div className="stack-lg">
      <PurchasingTabs />
      <div className="row no-print">
        <p className="muted" style={{ margin: 0, flex: 1 }}>
          Items sent back to a supplier. The credit (cost + GST) lowers what you owe them. Start a
          return from the supplier's page.
        </p>
        <Link className="btn btn--primary" to="/suppliers">
          Return items to a supplier
        </Link>
      </div>
      <section className="card card--list">
        {!list.data ? (
          <LoadState query={list} />
        ) : (
          <ListTable
            label="Supplier returns"
            count={list.data.length}
            noun="supplier return"
            head={
              <tr>
                <th>Return</th>
                <th>Date</th>
                <th>Supplier</th>
                <th>Items</th>
                <th>Credit used on</th>
                <th className="num">Credit (incl. GST)</th>
              </tr>
            }
          >
            {list.data.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  No supplier returns yet.
                </td>
              </tr>
            )}
            {list.data.map((r) => (
              <tr key={r.id}>
                <td className="strong">{r.label}</td>
                <td className="nowrap">{r.date}</td>
                <td>{r.supplier}</td>
                <td>
                  {r.items.join('; ')}
                  {r.note ? <span className="cell-sub">{r.note}</span> : null}
                </td>
                <td>{r.appliedTo.length ? r.appliedTo.join(', ') : 'Kept as supplier credit'}</td>
                <td className="num">{formatMoney(r.credit)}</td>
              </tr>
            ))}
          </ListTable>
        )}
      </section>
    </div>
  );
}
