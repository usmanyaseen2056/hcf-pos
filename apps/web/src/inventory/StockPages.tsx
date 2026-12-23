import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import { usePublicSettings, type Me } from '../api/session';
import { LoadState } from '../settings/common';
import { formatDateTime } from '../time';
import { STOCK_LISTS, useInventory, useLocations } from './api';
import { PinFields, pinBody, type PinValue } from './PinFields';
import { wholeNumber } from '../numbers';

interface SkuHistory {
  id: string;
  code: string;
  productId: string;
  product: string;
  variant: string;
  piece: string | null;
  showroom: number;
  warehouse: number;
  damaged: number;
  reserved: number;
  movements: {
    id: string;
    at: string;
    location: string;
    status: 'SELLABLE' | 'DAMAGED';
    qtyChange: number;
    reason: string;
    document: string;
    note: string | null;
    by: string;
  }[];
}

const REASON_LABEL: Record<string, string> = {
  OPENING: 'Opening stock',
  GOODS_RECEIPT: 'Goods receipt',
  DELIVERY: 'Delivery',
  PICKUP: 'Pick-up',
  RETURN: 'Return',
  TRANSFER_OUT: 'Transfer out',
  TRANSFER_IN: 'Transfer in',
  ADJUSTMENT: 'Adjustment',
  COUNT: 'Stock count',
  DAMAGE: 'Moved to damaged',
  UNDAMAGE: 'Back to sellable',
  SUPPLIER_RETURN: 'Returned to supplier',
};

const useSku = (id: string | null) =>
  useQuery({
    queryKey: ['inventory', 'sku', id],
    queryFn: () => api<SkuHistory>(`/inventory/skus/${id}`),
    enabled: !!id,
  });

function useRefreshStock() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [...STOCK_LISTS, ['activity']].map((queryKey) => qc.invalidateQueries({ queryKey })),
    );
}

const itemName = (s: Pick<SkuHistory, 'product' | 'variant' | 'piece'>) =>
  `${s.product}${s.piece ? ` · ${s.piece}` : ''} · ${s.variant}`;

// ── Stock adjustment (docs/screens/StockAdjust.dc.html) ──────────────────

type ChangeType = 'W2S' | 'S2W' | 'REMOVE' | 'ADD' | 'TO_DAMAGED';
const CHANGE_TYPES: { value: ChangeType; label: string }[] = [
  { value: 'W2S', label: 'Move Warehouse → Showroom' },
  { value: 'S2W', label: 'Move Showroom → Warehouse' },
  { value: 'REMOVE', label: 'Remove (lost / found less)' },
  { value: 'ADD', label: 'Add (found more)' },
  { value: 'TO_DAMAGED', label: 'Move to damaged' },
];
const REASONS = [
  'Display in showroom',
  'Damaged',
  'Count correction',
  'Lost / stolen',
  'Found',
  'Other',
];

export function StockAdjustPage() {
  const [params] = useSearchParams();
  const [skuId, setSkuId] = useState<string | null>(params.get('sku'));
  const [search, setSearch] = useState('');
  const [type, setType] = useState<ChangeType>('W2S');
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('Display in showroom');
  const [locationName, setLocationName] = useState<'Showroom' | 'Warehouse'>('Showroom');
  const [note, setNote] = useState('');
  const [pin, setPin] = useState<PinValue>({ approverId: '', pin: '' });
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const sku = useSku(skuId);
  const locations = useLocations();
  const found = useInventory(search.trim(), 'all');
  const refresh = useRefreshStock();
  const idOf = (name: string) => locations.data?.find((l) => l.name === name)?.id ?? '';

  const choices = useMemo(
    () =>
      search.trim().length < 2
        ? []
        : (found.data?.rows ?? [])
            .flatMap((r) => [
              ...r.skus.map((s) => ({
                id: s.skuId,
                label: `${r.product}${r.sellAs === 'SET' ? ` · ${s.piece}` : ''} · ${r.variant} (${s.code})`,
              })),
              // A piece sold only in its set is listed under the set: adjusted all the same.
              ...r.pieces
                .filter((p) => p.onlyInSet)
                .map((p) => ({ id: p.skuId, label: `${p.name} · ${p.variant} (${p.code})` })),
            ])
            .filter((c, i, all) => all.findIndex((x) => x.id === c.id) === i)
            .slice(0, 12),
    [found.data, search],
  );

  const q = /^\d+$/.test(quantity) ? Number(quantity) : 0;
  const isMove = type === 'W2S' || type === 'S2W';
  const s = sku.data;
  const after = s
    ? {
        showroom:
          s.showroom +
          (type === 'W2S'
            ? q
            : type === 'S2W'
              ? -q
              : locationName === 'Showroom'
                ? type === 'ADD'
                  ? q
                  : -q
                : 0),
        warehouse:
          s.warehouse +
          (type === 'S2W'
            ? q
            : type === 'W2S'
              ? -q
              : locationName === 'Warehouse'
                ? type === 'ADD'
                  ? q
                  : -q
                : 0),
      }
    : null;

  async function save() {
    if (!s) return;
    setMessage(null);
    setSaving(true);
    try {
      if (isMove) {
        const res = await api<{ number: string }>('/inventory/transfers', {
          method: 'POST',
          body: {
            fromLocationId: idOf(type === 'W2S' ? 'Warehouse' : 'Showroom'),
            toLocationId: idOf(type === 'W2S' ? 'Showroom' : 'Warehouse'),
            lines: [{ skuId: s.id, quantity: q }],
            note: note || null,
          },
        });
        setMessage({ ok: true, text: `Saved as transfer ${res.number}.` });
      } else {
        await api('/inventory/adjustments', {
          method: 'POST',
          body: {
            skuId: s.id,
            locationId: idOf(locationName),
            type,
            quantity: q,
            reason: type === 'TO_DAMAGED' ? 'Damaged' : reason,
            note: note || null,
            ...pinBody(pin),
          },
        });
        setMessage({ ok: true, text: 'Saved.' });
      }
      setPin({ approverId: pin.approverId, pin: '' });
      setNote('');
      await refresh();
    } catch (e) {
      setMessage({ ok: false, text: errorMessage(e) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="stack-lg">
      <p>
        <Link to="/inventory">← Inventory</Link>
      </p>
      <section className="card stack" aria-label="Stock adjustment">
        <h2 className="card__title">Stock adjustment</h2>
        <p className="muted">Every change needs a reason and is recorded.</p>
        <div className="field">
          <label htmlFor="adj-search">Product</label>
          <input
            id="adj-search"
            className="input"
            type="search"
            placeholder="Search product, SKU or colour"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {choices.length > 0 && (
            <ul className="list" aria-label="Matching items">
              {choices.map((c) => (
                <li key={c.id} className="list__row">
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => {
                      setSkuId(c.id);
                      setSearch('');
                      setMessage(null);
                    }}
                  >
                    {c.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {s && (
          <>
            <p className="strong" data-testid="adjust-item">
              {itemName(s)} · {s.code}
            </p>
            <div className="stats">
              <div className="card">
                <p className="stat__label muted">Showroom</p>
                <p className="stat__value" data-testid="adjust-showroom">
                  {s.showroom}
                </p>
              </div>
              <div className="card">
                <p className="stat__label muted">Warehouse</p>
                <p className="stat__value" data-testid="adjust-warehouse">
                  {s.warehouse}
                </p>
              </div>
              <div className="card">
                <p className="stat__label muted">Reserved</p>
                <p className="stat__value">{s.reserved}</p>
              </div>
            </div>
            <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="strong">Change type</legend>
              {CHANGE_TYPES.map((c) => (
                <label key={c.value} className="checkbox">
                  <input
                    type="radio"
                    name="change"
                    checked={type === c.value}
                    onChange={() => setType(c.value)}
                  />
                  {c.label}
                </label>
              ))}
            </fieldset>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="adj-qty">Quantity</label>
                <input
                  id="adj-qty"
                  className="input"
                  inputMode="numeric"
                  value={quantity}
                  onChange={(e) => setQuantity(wholeNumber(e.target.value))}
                />
              </div>
              {!isMove && (
                <div className="field">
                  <label htmlFor="adj-location">Where</label>
                  <select
                    id="adj-location"
                    className="input"
                    value={locationName}
                    onChange={(e) => setLocationName(e.target.value as 'Showroom' | 'Warehouse')}
                  >
                    <option>Showroom</option>
                    <option>Warehouse</option>
                  </select>
                </div>
              )}
              {!isMove && type !== 'TO_DAMAGED' && (
                <div className="field">
                  <label htmlFor="adj-reason">Reason</label>
                  <select
                    id="adj-reason"
                    className="input"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  >
                    {REASONS.map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                </div>
              )}
              <div className="field form-grid__full">
                <label htmlFor="adj-note">Note</label>
                <input
                  id="adj-note"
                  className="input"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            </div>
            {!isMove && <PinFields value={pin} onChange={setPin} />}
            {after && (
              <p className="muted" data-testid="adjust-after">
                Showroom after {after.showroom} · Warehouse after {after.warehouse}
              </p>
            )}
            {message && (
              <p
                className={`alert ${message.ok ? 'alert--ok' : 'alert--danger'}`}
                role={message.ok ? 'status' : 'alert'}
              >
                {message.text}
              </p>
            )}
            <div className="row">
              <Link className="btn" to="/inventory">
                Cancel
              </Link>
              <Link className="btn" to={`/inventory/skus/${s.id}`}>
                History
              </Link>
              <button
                type="button"
                className="btn btn--primary"
                disabled={saving || q < 1}
                onClick={() => void save()}
              >
                Save adjustment
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

// ── History of one SKU ───────────────────────────────────────────────────

export function SkuHistoryPage({ me }: { me: Me }) {
  const { id } = useParams();
  const sku = useSku(id ?? null);
  const timeZone = usePublicSettings().data?.timeZone;
  if (!sku.data) {
    return (
      <section className="card">
        <LoadState query={sku} />
      </section>
    );
  }
  const s = sku.data;
  return (
    <div className="stack-lg">
      <p>
        <Link to="/inventory">← Inventory</Link>
      </p>
      <section className="card stack" aria-label="Stock history">
        <h2 className="card__title">
          {itemName(s)} · {s.code}
        </h2>
        <p data-testid="sku-levels">
          Showroom {s.showroom} · Warehouse {s.warehouse} · Reserved {s.reserved} · Damaged{' '}
          {s.damaged}
        </p>
        {me.permissions.includes('STOCK_MANAGE') && (
          <div>
            <Link className="btn btn--small" to={`/inventory/adjust?sku=${s.id}`}>
              Move or adjust
            </Link>
          </div>
        )}
        <div className="table-scroll">
          <table className="table" aria-label="Movements">
            <thead>
              <tr>
                <th>When</th>
                <th>What</th>
                <th>Where</th>
                <th className="num">Change</th>
                <th>Document</th>
                <th>Who</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {s.movements.map((m) => (
                <tr key={m.id}>
                  <td className="nowrap">{formatDateTime(new Date(m.at), timeZone)}</td>
                  <td>
                    {REASON_LABEL[m.reason] ?? m.reason}
                    {m.status === 'DAMAGED' ? ' (damaged)' : ''}
                  </td>
                  <td>{m.location}</td>
                  <td className="num">
                    {m.qtyChange > 0 ? `+${m.qtyChange}` : `−${-m.qtyChange}`}
                  </td>
                  <td>{m.document}</td>
                  <td>{m.by}</td>
                  <td className="small">{m.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

// ── Damaged stock (docs/screens/DamagedStock.dc.html) ────────────────────

interface DamagedItem {
  id: string;
  code: string;
  product: string;
  variant: string;
  piece: string | null;
  quantity: number;
  location: string;
  source: string;
  note: string | null;
  date: string;
  decision: 'BACK_TO_SELLABLE' | 'CLEARANCE' | 'RETURN_TO_SUPPLIER' | 'WRITE_OFF' | null;
}
const DECISIONS = [
  { value: 'BACK_TO_SELLABLE', label: 'Back to sellable' },
  { value: 'CLEARANCE', label: 'Sell as clearance' },
  { value: 'RETURN_TO_SUPPLIER', label: 'Return to supplier' },
  { value: 'WRITE_OFF', label: 'Write off' },
] as const;

export function DamagedPage() {
  const items = useQuery({
    queryKey: ['inventory', 'damaged'],
    queryFn: () => api<DamagedItem[]>('/inventory/damaged'),
  });
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [pin, setPin] = useState<PinValue>({ approverId: '', pin: '' });
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const timeZone = usePublicSettings().data?.timeZone;
  const refresh = useRefreshStock();
  const decisions = Object.entries(chosen)
    .filter(([, d]) => d)
    .map(([id, decision]) => ({ id, decision }));

  async function save() {
    setMessage(null);
    try {
      await api('/inventory/damaged/decisions', {
        method: 'POST',
        body: { decisions, ...pinBody(pin) },
      });
      setChosen({});
      setPin({ approverId: pin.approverId, pin: '' });
      setMessage({ ok: true, text: 'Saved.' });
      await refresh();
    } catch (e) {
      setMessage({ ok: false, text: errorMessage(e) });
    }
  }

  return (
    <div className="stack-lg">
      <p>
        <Link to="/inventory">← Inventory</Link>
      </p>
      <section className="card stack" aria-label="Damaged stock">
        <h2 className="card__title">Damaged stock</h2>
        <p className="muted">Not for sale until the Owner decides.</p>
        {!items.data ? (
          <LoadState query={items} />
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="num">Qty</th>
                  <th>From</th>
                  <th>Date</th>
                  <th>Note</th>
                  <th>Owner decision</th>
                </tr>
              </thead>
              <tbody>
                {items.data.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted">
                      Nothing is damaged.
                    </td>
                  </tr>
                )}
                {items.data.map((d) => (
                  <tr key={d.id} data-testid={`damaged-${d.code}`}>
                    <td>
                      <span className="strong">{d.product}</span>
                      <br />
                      <span className="muted small">
                        {d.piece ? `${d.piece} · ` : ''}
                        {d.variant} · {d.code} · {d.location}
                      </span>
                    </td>
                    <td className="num" data-testid={`damaged-qty-${d.code}`}>
                      {d.quantity}
                    </td>
                    <td data-testid={`damaged-source-${d.code}`}>{d.source}</td>
                    <td className="nowrap">{formatDateTime(new Date(d.date), timeZone)}</td>
                    <td>{d.note}</td>
                    <td>
                      {d.decision === 'RETURN_TO_SUPPLIER' && (
                        <span className="pill pill--info">Waiting: return to supplier</span>
                      )}
                      <select
                        aria-label={`Decision for ${d.product} ${d.variant}`}
                        className="input"
                        value={chosen[d.id] ?? ''}
                        onChange={(e) => setChosen({ ...chosen, [d.id]: e.target.value })}
                      >
                        <option value="">Choose…</option>
                        {DECISIONS.map((x) => (
                          <option key={x.value} value={x.value}>
                            {x.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">
          Back to sellable and clearance put the item back for sale (give the clearance discount at
          the POS). Write off removes it. Return to supplier keeps it here until the supplier return
          is made.
        </p>
        <PinFields value={pin} onChange={setPin} />
        {message && (
          <p
            className={`alert ${message.ok ? 'alert--ok' : 'alert--danger'}`}
            role={message.ok ? 'status' : 'alert'}
          >
            {message.text}
          </p>
        )}
        <div>
          <button
            type="button"
            className="btn btn--primary"
            disabled={decisions.length === 0}
            onClick={() => void save()}
          >
            Save decisions
          </button>
        </div>
      </section>
    </div>
  );
}
