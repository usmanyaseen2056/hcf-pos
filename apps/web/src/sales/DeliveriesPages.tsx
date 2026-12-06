import { formatMoney, money, roundToNickel } from '@hcf/core';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import { usePublicSettings, type Me } from '../api/session';
import { ListTable } from '../components/ListTable';
import { useLocations } from '../inventory/api';
import { LoadState } from '../settings/common';
import { SALE_LISTS, openPdf, useDeliveryPeople, type DeliveryRow } from './api';
import { amountText, moneyProblem } from '../numbers';

/** "Today" in the shop's time zone, as YYYY-MM-DD. */
function shopToday(timeZone: string | undefined) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone ?? 'America/Edmonton',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dayName = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'short', timeZone: 'UTC' });
const longDay = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-CA', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
const timeWindow = (d: DeliveryRow) =>
  d.windowStart ? `${d.windowStart}–${d.windowEnd ?? ''}` : '—';

/** Deliveries (docs/screens/Deliveries.dc.html): the schedule by day, drivers, notes. */
export function DeliveriesPage() {
  const timeZone = usePublicSettings().data?.timeZone;
  const today = shopToday(timeZone);
  const [day, setDay] = useState(today);
  const start = addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 7) % 7));
  const days = Array.from({ length: 7 }, (_, k) => addDays(start, k));
  const week = useQuery({
    queryKey: ['deliveries', 'week', start],
    queryFn: () => api<DeliveryRow[]>(`/deliveries?from=${start}&to=${addDays(start, 6)}`),
    placeholderData: keepPreviousData,
  });
  const people = useDeliveryPeople();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const rows = (week.data ?? []).filter((d) => d.date === day);
  const undated = (week.data ?? []).filter((d) => !d.date);
  const assign = async (d: DeliveryRow, personId: string) => {
    setError(null);
    try {
      await api(`/deliveries/${d.id}`, {
        method: 'PUT',
        body: { deliveryPersonId: personId || null },
      });
      await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const setStatus = async (d: DeliveryRow, status: 'OUT_FOR_DELIVERY' | 'FAILED' | 'SCHEDULED') => {
    setError(null);
    try {
      await api(`/deliveries/${d.id}`, { method: 'PUT', body: { status } });
      await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const table = (list: DeliveryRow[], label: string) => (
    <ListTable
      label={label}
      count={list.length}
      noun="delivery"
      plural="deliveries"
      head={
        <tr>
          <th>Time</th>
          <th>Invoice</th>
          <th>Customer &amp; address</th>
          <th>Items</th>
          <th>Delivered by</th>
          <th className="num">Driver pay</th>
          <th>Status</th>
          <th />
        </tr>
      }
    >
      {list.length === 0 && (
        <tr>
          <td colSpan={8} className="muted">
            Nothing scheduled.
          </td>
        </tr>
      )}
      {list.map((d) => (
        <tr key={d.id}>
          <td className="nowrap">{d.type === 'PICKUP' ? 'Pickup' : timeWindow(d)}</td>
          <td>
            <Link to={`/sales/invoices/${d.invoiceId}`}>#{d.invoiceNumber}</Link>
            <span className="muted small block">{d.label}</span>
          </td>
          <td>
            {d.customer}
            <span className="muted small block">{d.address ?? 'Customer pickup'}</span>
          </td>
          <td className="small">
            {d.items.map((i) => `${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`).join(', ')}
          </td>
          <td>
            {d.type === 'PICKUP' ? (
              '—'
            ) : (
              <select
                className="input"
                aria-label={`Delivered by ${d.label}`}
                value={d.deliveryPerson?.id ?? ''}
                disabled={['DONE', 'CANCELLED'].includes(d.status)}
                onChange={(e) => void assign(d, e.target.value)}
                style={{ minWidth: 150 }}
              >
                <option value="">Not assigned</option>
                {people.data?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.kind === 'IN_HOUSE' ? 'In-house' : 'Third-party'})
                  </option>
                ))}
              </select>
            )}
          </td>
          <td className="num">{d.driverPay ? formatMoney(d.driverPay) : '—'}</td>
          <td>
            <span className="pill pill--info">{d.statusLabel}</span>
          </td>
          <td className="nowrap">
            {d.status === 'SCHEDULED' && d.type === 'DELIVERY' && (
              <button
                type="button"
                className="btn btn--small"
                onClick={() => void setStatus(d, 'OUT_FOR_DELIVERY')}
              >
                Out for delivery
              </button>
            )}{' '}
            {['SCHEDULED', 'OUT_FOR_DELIVERY', 'FAILED'].includes(d.status) && (
              <Link className="btn btn--small btn--primary" to={`/deliveries/${d.id}/done`}>
                Mark {d.type === 'PICKUP' ? 'picked up' : 'delivered'}
              </Link>
            )}{' '}
            <button
              type="button"
              className="btn btn--small"
              onClick={() => openPdf('delivery-note', d.id)}
            >
              Note
            </button>
          </td>
        </tr>
      ))}
    </ListTable>
  );
  return (
    <div className="stack-lg">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <p className="muted" style={{ margin: 0 }}>
          Delivery schedule by day
        </p>
        <div className="row">
          <button type="button" className="btn btn--small" onClick={() => setDay(addDays(day, -7))}>
            ← Week
          </button>
          <button type="button" className="btn btn--small" onClick={() => setDay(today)}>
            Today
          </button>
          <button type="button" className="btn btn--small" onClick={() => setDay(addDays(day, 7))}>
            Week →
          </button>
          <button
            type="button"
            className="btn btn--small"
            disabled={rows.length === 0}
            onClick={() => rows.forEach((d) => openPdf('delivery-note', d.id))}
          >
            Print day’s delivery notes
          </button>
        </div>
      </div>
      <div className="week" role="group" aria-label="Week">
        {days.map((d) => {
          const n = (week.data ?? []).filter((x) => x.date === d).length;
          return (
            <button key={d} type="button" aria-pressed={d === day} onClick={() => setDay(d)}>
              {dayName(d)} {Number(d.slice(8))}
              <span className="muted small block">
                {n} stop{n === 1 ? '' : 's'}
              </span>
            </button>
          );
        })}
      </div>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <section className="card card--list">
        <h2 className="card__title">
          {longDay(day)} · {rows.length} {rows.length === 1 ? 'delivery' : 'deliveries'}
        </h2>
        {!week.data ? <LoadState query={week} /> : table(rows, 'Deliveries')}
        <p className="muted small">
          Every delivery shows who delivered it. The amount paid to the driver is saved as a
          Delivery payment expense automatically, so the Owner sees it in profit.
        </p>
      </section>
      {undated.length > 0 && (
        <section className="card">
          <h2 className="card__title">Not dated yet</h2>
          {table(undated, 'Not dated')}
        </section>
      )}
    </div>
  );
}

/** Mark as delivered (docs/screens/MarkDelivered.dc.html). */
export function MarkDeliveredPage({ me }: { me: Me }) {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: ['deliveries', 'one', id],
    queryFn: () => api<DeliveryRow>(`/deliveries/${id}`),
  });
  const d = q.data;
  if (!d)
    return (
      <section className="card">
        <LoadState query={q} />
      </section>
    );
  return <MarkDeliveredForm d={d} canConfirm={me.permissions.includes('PAYMENT_CONFIRM')} />;
}

/**
 * An e-Transfer collected at the door is "not in the bank yet" by default for people who cannot
 * confirm it (Cashiers): it counts once the Owner or a Manager confirms it (owner testing B1).
 */
export const pendingByDefault = (canConfirm: boolean) => !canConfirm;

function MarkDeliveredForm({ d, canConfirm }: { d: DeliveryRow; canConfirm: boolean }) {
  const people = useDeliveryPeople();
  const locations = useLocations();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [items, setItems] = useState<Record<string, boolean>>(
    Object.fromEntries(d.items.map((i) => [i.componentId, true])),
  );
  const [receivedBy, setReceivedBy] = useState('');
  const [method, setMethod] = useState<'CARD' | 'ETRANSFER' | 'CASH' | 'NONE'>(
    money(d.balanceDue).greaterThan(0) ? 'CARD' : 'NONE',
  );
  const [amount, setAmount] = useState(d.balanceDue);
  const [pending, setPending] = useState(pendingByDefault(canConfirm));
  const [personId, setPersonId] = useState(d.deliveryPerson?.id ?? '');
  const [pay, setPay] = useState(d.driverPay ?? '');
  const [payDriver, setPayDriver] = useState(true);
  const [locationId, setLocationId] = useState(d.fromLocationId);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pickup = d.type === 'PICKUP';
  const balance = money(d.balanceDue);
  const cashDue = roundToNickel(d.balanceDue).toFixed(2);
  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      await api(`/deliveries/${d.id}/done`, {
        method: 'POST',
        body: {
          items: d.items
            .filter((i) => items[i.componentId])
            .map((i) => ({ componentId: i.componentId, quantity: i.quantity })),
          receivedByName: receivedBy,
          fromLocationId: locationId,
          deliveryPersonId: pickup ? null : personId || null,
          driverPay: pickup ? null : pay || null,
          payDriver: !pickup && payDriver,
          payment:
            method === 'NONE' || !balance.greaterThan(0)
              ? null
              : {
                  method,
                  amount: method === 'CASH' && amount === d.balanceDue ? cashDue : amount,
                  tendered: method === 'CASH' ? (amount === d.balanceDue ? cashDue : amount) : null,
                  pending: method === 'ETRANSFER' && pending,
                },
        },
      });
      await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
      void navigate(`/sales/invoices/${d.invoiceId}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card stack" style={{ maxWidth: 760 }}>
      <h2 className="card__title">Mark as {pickup ? 'picked up' : 'delivered'}</h2>
      <p className="muted" style={{ margin: 0 }}>
        #{d.invoiceNumber} · {d.customer} · {d.label}
      </p>
      <span className="label strong">Which items were {pickup ? 'picked up' : 'delivered'}?</span>
      {d.items.map((i) => (
        <label key={i.componentId} className="checkbox">
          <input
            type="checkbox"
            checked={!!items[i.componentId]}
            onChange={(e) => setItems({ ...items, [i.componentId]: e.target.checked })}
          />
          {i.name} ({i.quantity})
        </label>
      ))}
      <div className="form-grid">
        <div className="field">
          <label htmlFor="md-received">Received by (name)</label>
          <input
            id="md-received"
            className="input"
            value={receivedBy}
            onChange={(e) => setReceivedBy(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="md-location">Stock leaves from</label>
          <select
            id="md-location"
            className="input"
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
          >
            {locations.data?.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="sum-row strong">
        <span>Balance due</span>
        <span>{formatMoney(d.balanceDue)}</span>
      </div>
      {balance.greaterThan(0) && (
        <>
          <span className="label strong">Balance collected by</span>
          <div className="choice-group" role="group" aria-label="Balance collected by">
            {(
              [
                ['CARD', 'Card'],
                ['ETRANSFER', 'e-Transfer'],
                ['CASH', 'Cash'],
                ['NONE', 'Not collected'],
              ] as const
            ).map(([v, l]) => (
              <button
                key={v}
                type="button"
                className="choice"
                aria-pressed={method === v}
                onClick={() => setMethod(v)}
              >
                {l}
              </button>
            ))}
          </div>
          {method !== 'NONE' && (
            <div className="field" style={{ maxWidth: 260 }}>
              <label htmlFor="md-amount">
                Amount collected{method === 'CASH' ? ` (cash due ${formatMoney(cashDue)})` : ''}
              </label>
              <input
                id="md-amount"
                className="input"
                inputMode="decimal"
                aria-invalid={!!moneyProblem(amount)}
                value={amount}
                onChange={(e) => setAmount(amountText(e.target.value))}
              />
              {moneyProblem(amount) && <span className="field__error">{moneyProblem(amount)}</span>}
            </div>
          )}
          {method === 'ETRANSFER' && (
            <label className="checkbox">
              <input
                type="checkbox"
                data-testid="md-pending"
                checked={pending}
                onChange={(e) => setPending(e.target.checked)}
              />
              Not in the bank yet — mark as pending (it counts once the Owner or a Manager confirms
              it)
            </label>
          )}
        </>
      )}
      {!pickup && (
        <>
          <span className="label strong">Who delivered?</span>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="md-person">Delivered by</label>
              <select
                id="md-person"
                className="input"
                value={personId}
                onChange={(e) => {
                  setPersonId(e.target.value);
                  const p = people.data?.find((x) => x.id === e.target.value);
                  if (p?.defaultPay) setPay(p.defaultPay);
                }}
              >
                <option value="">Choose…</option>
                {people.data?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.kind === 'IN_HOUSE' ? 'in-house driver' : 'delivery company'})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="md-pay">Paid to delivery person</label>
              <input
                id="md-pay"
                className="input"
                inputMode="decimal"
                aria-invalid={!!moneyProblem(pay)}
                value={pay}
                onChange={(e) => setPay(amountText(e.target.value))}
              />
              {moneyProblem(pay) && <span className="field__error">{moneyProblem(pay)}</span>}
            </div>
          </div>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={payDriver}
              onChange={(e) => setPayDriver(e.target.checked)}
            />
            Save{' '}
            {pay
              ? formatMoney(money(/^\d+(\.\d{1,2})?$/.test(pay) ? pay : '0').toFixed(2))
              : 'the pay'}{' '}
            as a Delivery payment expense
          </label>
        </>
      )}
      <p className="muted small" style={{ margin: 0 }}>
        Stock is reduced now: these items move from Reserved to {pickup ? 'Picked up' : 'Delivered'}
        .
      </p>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <div className="dialog__actions">
        <Link className="btn" to={`/sales/invoices/${d.invoiceId}`}>
          Cancel
        </Link>
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || !receivedBy.trim() || !!moneyProblem(pay) || !!moneyProblem(amount)}
          onClick={() => void submit()}
        >
          Confirm {pickup ? 'pickup' : 'delivery'}
        </button>
      </div>
    </section>
  );
}

/** Expenses (read-only list for now; adding expenses arrives with Phase 07). */
export function ExpensesPage() {
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['expenses', page],
    queryFn: () =>
      api<{
        rows: {
          id: string;
          date: string;
          category: string;
          amount: string;
          gst: string;
          paidWith: string;
          note: string | null;
          invoice: { id: string; number: number } | null;
          by: string;
          voided: boolean;
        }[];
        hasMore: boolean;
      }>(`/expenses?page=${page}`),
    placeholderData: keepPreviousData,
  });
  return (
    <div className="stack-lg">
      <p className="muted" style={{ margin: 0 }}>
        Delivery payments are added here automatically when a delivery is marked done. Adding other
        expenses comes with Phase 07.
      </p>
      <section className="card card--list">
        {!q.data ? (
          <LoadState query={q} />
        ) : (
          <ListTable
            label="Expenses"
            count={q.data.rows.length}
            noun="expense"
            footer={
              <>
                <button
                  type="button"
                  className="btn btn--small"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  Newer
                </button>
                <button
                  type="button"
                  className="btn btn--small"
                  disabled={!q.data.hasMore}
                  onClick={() => setPage(page + 1)}
                >
                  Older
                </button>
              </>
            }
            head={
              <tr>
                <th>Date</th>
                <th>Category</th>
                <th>Note</th>
                <th>Invoice</th>
                <th>Paid with</th>
                <th className="num">Amount</th>
              </tr>
            }
          >
            {q.data.rows.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  No expenses yet.
                </td>
              </tr>
            )}
            {q.data.rows.map((e) => (
              <tr key={e.id} className={e.voided ? 'muted' : undefined}>
                <td className="nowrap">{e.date}</td>
                <td>{e.category}</td>
                <td>{e.note}</td>
                <td>
                  {e.invoice ? (
                    <Link to={`/sales/invoices/${e.invoice.id}`}>#{e.invoice.number}</Link>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  {{ CARD: 'Card', ETRANSFER: 'e-Transfer', CASH: 'Cash' }[e.paidWith] ??
                    e.paidWith}
                </td>
                <td className="num">{formatMoney(e.amount)}</td>
              </tr>
            ))}
          </ListTable>
        )}
      </section>
    </div>
  );
}
