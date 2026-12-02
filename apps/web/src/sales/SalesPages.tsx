import { formatMoney, money, percentOf } from '@hcf/core';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import { usePublicSettings } from '../api/session';
import { ListTable } from '../components/ListTable';
import { LoadState } from '../settings/common';
import { formatLogTime } from '../time';
import { SALE_LISTS, openPdf } from './api';
import { CustomerDialog } from './CustomerDialog';
import { EmailDialog, EmailStatus } from './InvoicePage';
import { amountText, wholeNumber } from '../numbers';

type Filter =
  'all' | 'estimates' | 'quotations' | 'delivery' | 'balance' | 'completed' | 'cancelled';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'estimates', label: 'Estimates' },
  { value: 'quotations', label: 'Quotations' },
  { value: 'delivery', label: 'Waiting for delivery' },
  { value: 'balance', label: 'Balance due' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
];

interface Row {
  kind: 'INVOICE' | 'QUOTATION' | 'ESTIMATE';
  id: string;
  label: string;
  at: string;
  customer: string;
  total: string;
  balance: string | null;
  delivery: string;
  status: string;
}

/** Sales & Invoices (docs/screens/Orders.dc.html). */
export function SalesListPage() {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(1);
  const timeZone = usePublicSettings().data?.timeZone;
  const list = useQuery({
    queryKey: ['invoices', search, filter, page],
    queryFn: () =>
      api<{ rows: Row[]; hasMore: boolean }>(
        `/invoices?search=${encodeURIComponent(search.trim())}&filter=${filter}&page=${page}`,
      ),
    placeholderData: keepPreviousData,
  });
  const link = (r: Row) =>
    r.kind === 'INVOICE'
      ? `/sales/invoices/${r.id}`
      : r.kind === 'QUOTATION'
        ? `/sales/quotations/${r.id}`
        : `/sales/estimates/${r.id}`;
  return (
    <div className="stack-lg">
      <p className="muted" style={{ margin: 0 }}>
        Estimates, quotations and invoices — invoice numbers run in order: 184, 185, 186…
      </p>
      <div className="row">
        <input
          className="input"
          type="search"
          aria-label="Search by invoice no., customer or phone"
          placeholder="Search by order no., invoice no., customer or phone"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <Link className="btn" to="/sales/estimates/new">
          New estimate
        </Link>
        <Link className="btn btn--primary" to="/pos">
          New Sale
        </Link>
      </div>
      <section className="card card--list">
        <div className="row filters" role="group" aria-label="Show">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              className={`btn btn--small${filter === f.value ? ' btn--primary' : ''}`}
              aria-pressed={filter === f.value}
              onClick={() => {
                setFilter(f.value);
                setPage(1);
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
        {!list.data ? (
          <LoadState query={list} />
        ) : (
          <ListTable
            label="Orders"
            countText={`${list.data.rows.length} shown${page > 1 ? ` (page ${page})` : ''}`}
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
                  disabled={!list.data.hasMore}
                  onClick={() => setPage(page + 1)}
                >
                  Older
                </button>
              </>
            }
            head={
              <tr>
                <th>Order / Invoice</th>
                <th>Date</th>
                <th>Customer</th>
                <th className="num">Total</th>
                <th className="num">Balance</th>
                <th>Delivery</th>
                <th>Status</th>
              </tr>
            }
          >
            {list.data.rows.length === 0 && (
              <tr>
                <td colSpan={7} className="muted">
                  Nothing matches.
                </td>
              </tr>
            )}
            {list.data.rows.map((r) => (
              <tr key={`${r.kind}${r.id}`}>
                <td>
                  <Link to={link(r)}>{r.label}</Link>
                </td>
                <td className="nowrap">{formatLogTime(new Date(r.at), timeZone).slice(0, 10)}</td>
                <td>{r.customer}</td>
                <td className="num">
                  {r.total.startsWith('≈')
                    ? `≈ ${formatMoney(r.total.slice(2))}`
                    : formatMoney(r.total)}
                </td>
                <td className="num">{r.balance === null ? '—' : formatMoney(r.balance)}</td>
                <td>{r.delivery}</td>
                <td>{r.status}</td>
              </tr>
            ))}
          </ListTable>
        )}
      </section>
    </div>
  );
}

interface QuotationDetail {
  id: string;
  label: string;
  issuedAt: string;
  validUntil: string;
  expired: boolean;
  status: string;
  preparedBy: string;
  customer: { id: string; name: string; phone: string | null; email: string | null };
  lines: {
    description: string;
    quantity: number;
    unitPrice: string;
    discountAmount: string;
    lineTotal: string;
  }[];
  totals: {
    itemsTotal: string;
    discountTotal: string;
    deliveryCharge: string;
    subtotal: string;
    taxRatePct: string;
    taxTotal: string;
    total: string;
  };
  invoice: { id: string; label: string } | null;
  estimate: { id: string; label: string } | null;
}

/** A quotation: fixed price until valid-until; print, email, accept / reject, convert to invoice. */
export function QuotationPage() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: ['quotation', id],
    queryFn: () => api<QuotationDetail>(`/quotations/${id}`),
  });
  const [fulfilment, setFulfilment] = useState<Record<number, 'DELIVERY' | 'PICKUP'>>({});
  const [emailing, setEmailing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const d = q.data;
  if (!d)
    return (
      <section className="card">
        <LoadState query={q} />
      </section>
    );
  const closed = ['CONVERTED', 'REJECTED', 'EXPIRED'].includes(d.status) || d.expired;
  const setStatus = async (status: 'SENT' | 'ACCEPTED' | 'REJECTED') => {
    setError(null);
    try {
      await api(`/quotations/${id}/status`, { method: 'POST', body: { status } });
      await qc.invalidateQueries({ queryKey: ['quotation', id] });
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const convert = async () => {
    setError(null);
    try {
      const r = await api<{ id: string }>(`/quotations/${id}/convert`, {
        method: 'POST',
        body: { fulfilment: d.lines.map((_, k) => fulfilment[k] ?? 'PICKUP') },
      });
      await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
      void navigate(`/sales/invoices/${r.id}/pay`);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <div className="stack-lg">
      <p>
        <Link to="/sales">← Back to orders</Link>
      </p>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h2 className="subhead" style={{ fontSize: 22 }}>
            Quotation {d.label}
          </h2>
          <p className="muted" style={{ margin: 0 }}>
            {d.customer.name} · prepared by {d.preparedBy} · valid until {d.validUntil}
            {d.estimate ? ` · from estimate ${d.estimate.label}` : ''}
          </p>
        </div>
        <span
          className={`pill ${d.expired ? 'pill--danger' : 'pill--info'}`}
          data-testid="quotation-status"
        >
          {d.expired && d.status !== 'CONVERTED'
            ? 'Expired'
            : d.status.charAt(0) + d.status.slice(1).toLowerCase()}
        </span>
      </div>
      <section className="card">
        <table className="table" aria-label="Quotation lines">
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Qty</th>
              <th className="num">Unit price</th>
              <th className="num">Discount</th>
              <th className="num">Amount</th>
              {!closed && <th>Fulfilment</th>}
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l, k) => (
              <tr key={k}>
                <td>{l.description}</td>
                <td className="num">{l.quantity}</td>
                <td className="num">{formatMoney(l.unitPrice)}</td>
                <td className="num">
                  {money(l.discountAmount).isZero() ? '—' : formatMoney(l.discountAmount)}
                </td>
                <td className="num">{formatMoney(l.lineTotal)}</td>
                {!closed && (
                  <td>
                    <select
                      className="input"
                      aria-label={`Fulfilment line ${k + 1}`}
                      value={fulfilment[k] ?? 'PICKUP'}
                      onChange={(e) =>
                        setFulfilment({
                          ...fulfilment,
                          [k]: e.target.value as 'DELIVERY' | 'PICKUP',
                        })
                      }
                    >
                      <option value="PICKUP">Customer pickup</option>
                      <option value="DELIVERY">Delivery</option>
                    </select>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ maxWidth: 360, marginLeft: 'auto', marginTop: 12 }}>
          <div className="sum-row">
            <span>Delivery charge</span>
            <span>{formatMoney(d.totals.deliveryCharge)}</span>
          </div>
          <div className="sum-row">
            <span>Subtotal</span>
            <span>{formatMoney(d.totals.subtotal)}</span>
          </div>
          <div className="sum-row">
            <span>GST {d.totals.taxRatePct}%</span>
            <span>{formatMoney(d.totals.taxTotal)}</span>
          </div>
          <div className="sum-row sum-row--total">
            <span>Quotation total</span>
            <span>{formatMoney(d.totals.total)}</span>
          </div>
        </div>
      </section>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <section className="card row">
        <button type="button" className="btn" onClick={() => openPdf('quotation', id)}>
          Print / PDF
        </button>
        <button type="button" className="btn" onClick={() => setEmailing(true)}>
          Email quotation
        </button>
        {!closed && (
          <>
            <button type="button" className="btn" onClick={() => void setStatus('SENT')}>
              Mark as sent
            </button>
            <button type="button" className="btn" onClick={() => void setStatus('ACCEPTED')}>
              Customer accepted
            </button>
            <button
              type="button"
              className="btn btn--danger"
              onClick={() => void setStatus('REJECTED')}
            >
              Customer rejected
            </button>
            <button type="button" className="btn btn--primary" onClick={() => void convert()}>
              Convert to invoice
            </button>
          </>
        )}
        {d.invoice && (
          <Link to={`/sales/invoices/${d.invoice.id}`}>Invoice {d.invoice.label} →</Link>
        )}
      </section>
      <EmailStatus documentId={id} />
      <p className="muted small">
        Quotation = fixed price until the valid-until date. Stock is reserved only when it becomes
        an invoice.
      </p>
      {emailing && (
        <EmailDialog
          kind="quotation"
          documentId={id}
          defaultTo={d.customer.email ?? ''}
          title={`Email quotation ${d.label}`}
          onClose={() => setEmailing(false)}
        />
      )}
    </div>
  );
}

interface EstimateDetail {
  id: string;
  label: string;
  issuedAt: string;
  status: string;
  preparedBy: string;
  notes: string | null;
  customer: { id: string; name: string; phone: string | null; email: string | null } | null;
  lines: { description: string; quantity: number; estUnitPrice: string; estAmount: string }[];
  totals: { subtotal: string; taxTotal: string; total: string };
  quotation: { id: string; label: string } | null;
  invoice: { id: string; label: string } | null;
}

/** An estimate: approximate price. Convert it by making a quotation or a sale from it. */
export function EstimatePage() {
  const { id = '' } = useParams();
  const e = useQuery({
    queryKey: ['estimate', id],
    queryFn: () => api<EstimateDetail>(`/estimates/${id}`),
  });
  const [emailing, setEmailing] = useState(false);
  const d = e.data;
  if (!d)
    return (
      <section className="card">
        <LoadState query={e} />
      </section>
    );
  const done = !!(d.quotation || d.invoice);
  return (
    <div className="stack-lg">
      <p>
        <Link to="/sales">← Back to orders</Link>
      </p>
      <div>
        <h2 className="subhead" style={{ fontSize: 22 }}>
          Estimate {d.label}
        </h2>
        <p className="muted" style={{ margin: 0 }}>
          {d.customer?.name ?? 'No customer'} · prepared by {d.preparedBy} ·{' '}
          {d.status.charAt(0) + d.status.slice(1).toLowerCase()}
        </p>
      </div>
      <p className="alert alert--ok">
        This is an estimate, not a fixed price.{d.notes ? ` Based on: ${d.notes}` : ''}
      </p>
      <section className="card">
        <table className="table" aria-label="Estimate lines">
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Qty</th>
              <th className="num">Estimated price</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l, k) => (
              <tr key={k}>
                <td>{l.description}</td>
                <td className="num">{l.quantity}</td>
                <td className="num">≈ {formatMoney(l.estUnitPrice)}</td>
                <td className="num">≈ {formatMoney(l.estAmount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ maxWidth: 360, marginLeft: 'auto', marginTop: 12 }}>
          <div className="sum-row">
            <span>Estimated subtotal</span>
            <span data-testid="estimate-subtotal">≈ {formatMoney(d.totals.subtotal)}</span>
          </div>
          <div className="sum-row">
            <span>Estimated GST</span>
            <span data-testid="estimate-gst">≈ {formatMoney(d.totals.taxTotal)}</span>
          </div>
          <div className="sum-row sum-row--total">
            <span>Estimated total</span>
            <span data-testid="estimate-total">≈ {formatMoney(d.totals.total)}</span>
          </div>
        </div>
      </section>
      <section className="card row">
        <button type="button" className="btn" onClick={() => openPdf('estimate', id)}>
          Print / PDF
        </button>
        <button type="button" className="btn" onClick={() => setEmailing(true)}>
          Email estimate
        </button>
        {!done && (
          <Link
            className="btn btn--primary"
            to={`/pos?estimate=${id}${d.customer ? `&customer=${d.customer.id}` : ''}`}
          >
            Make quotation / sale from this estimate
          </Link>
        )}
        {d.quotation && (
          <Link to={`/sales/quotations/${d.quotation.id}`}>Quotation {d.quotation.label} →</Link>
        )}
        {d.invoice && (
          <Link to={`/sales/invoices/${d.invoice.id}`}>Invoice {d.invoice.label} →</Link>
        )}
      </section>
      <EmailStatus documentId={id} />
      {!done && (
        <p className="muted small">
          The sale screen opens with this customer: choose the real products at their final prices,
          then “Save as Quotation” (or confirm the sale). The estimate is then marked converted.
        </p>
      )}
      {emailing && (
        <EmailDialog
          kind="estimate"
          documentId={id}
          defaultTo={d.customer?.email ?? ''}
          title={`Email estimate ${d.label}`}
          onClose={() => setEmailing(false)}
        />
      )}
    </div>
  );
}

/** A new estimate written by hand (custom orders whose price is not final yet). */
export function NewEstimatePage() {
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState([{ description: '', quantity: '1', estUnitPrice: '' }]);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const amount = (l: (typeof lines)[number]) =>
    /^\d+$/.test(l.quantity) && /^\d{1,8}(\.\d{1,2})?$/.test(l.estUnitPrice)
      ? money(l.estUnitPrice).times(l.quantity)
      : money('0');
  const subtotal = lines.reduce((t, l) => t.plus(amount(l)), money('0'));
  const gst = percentOf(subtotal.toFixed(2), '5');
  const save = async () => {
    setError(null);
    try {
      const r = await api<{ id: string }>('/estimates', {
        method: 'POST',
        body: {
          customerId: customer?.id ?? null,
          notes: notes || null,
          lines: lines
            .filter((l) => l.description.trim())
            .map((l) => ({
              description: l.description.trim(),
              quantity: Number(l.quantity) || 1,
              estUnitPrice: l.estUnitPrice.trim(),
            })),
        },
      });
      await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
      void navigate(`/sales/estimates/${r.id}`);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <div className="stack-lg">
      <p>
        <Link to="/sales">← Back to orders</Link>
      </p>
      <section className="card stack">
        <h2 className="card__title">New estimate</h2>
        <p className="muted small" style={{ margin: 0 }}>
          For a price that is not final yet (e.g. a custom order). For catalogue items, use the sale
          screen and “Save as Estimate”.
        </p>
        <div className="row">
          <span>
            {customer ? (
              <strong>{customer.name}</strong>
            ) : (
              <span className="muted">No customer chosen</span>
            )}
          </span>
          <button type="button" className="btn btn--small" onClick={() => setChoosing(true)}>
            {customer ? 'Change' : 'Choose customer'}
          </button>
        </div>
        <div className="field">
          <label htmlFor="est-notes">Based on</label>
          <input
            id="est-notes"
            className="input"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Custom sectional, fabric not chosen yet"
          />
        </div>
        <table className="table form-table" aria-label="Estimate lines">
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Qty</th>
              <th className="num">Estimated price</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, k) => (
              <tr key={k}>
                <td>
                  <input
                    aria-label={`Line ${k + 1} item`}
                    className="input"
                    value={l.description}
                    onChange={(e) =>
                      setLines(
                        lines.map((x, j) => (j === k ? { ...x, description: e.target.value } : x)),
                      )
                    }
                  />
                </td>
                <td className="num">
                  <input
                    aria-label={`Line ${k + 1} quantity`}
                    className="input qty-input"
                    type="number"
                    min={1}
                    value={l.quantity}
                    onChange={(e) =>
                      setLines(
                        lines.map((x, j) =>
                          j === k ? { ...x, quantity: wholeNumber(e.target.value) } : x,
                        ),
                      )
                    }
                  />
                </td>
                <td className="num">
                  <input
                    aria-label={`Line ${k + 1} estimated price`}
                    className="input"
                    inputMode="decimal"
                    value={l.estUnitPrice}
                    onChange={(e) =>
                      setLines(
                        lines.map((x, j) =>
                          j === k ? { ...x, estUnitPrice: amountText(e.target.value) } : x,
                        ),
                      )
                    }
                  />
                </td>
                <td className="num">≈ {formatMoney(amount(l).toFixed(2))}</td>
              </tr>
            ))}
            <tr>
              <td colSpan={3} className="strong">
                Estimated subtotal · GST 5% · total
              </td>
              <td className="num strong">
                ≈ {formatMoney(subtotal.toFixed(2))} · {formatMoney(gst.toFixed(2))} ·{' '}
                {formatMoney(subtotal.plus(gst).toFixed(2))}
              </td>
            </tr>
          </tbody>
        </table>
        <div>
          <button
            type="button"
            className="btn btn--small"
            onClick={() =>
              setLines([...lines, { description: '', quantity: '1', estUnitPrice: '' }])
            }
          >
            Add line
          </button>
        </div>
        {error && (
          <p className="alert alert--danger" role="alert">
            {error}
          </p>
        )}
        <div className="dialog__actions">
          <Link className="btn" to="/sales">
            Cancel
          </Link>
          <button type="button" className="btn btn--primary" onClick={() => void save()}>
            Save estimate
          </button>
        </div>
      </section>
      {choosing && (
        <CustomerDialog
          onClose={() => setChoosing(false)}
          onChosen={(c) => {
            setCustomer({ id: c.id, name: c.name });
            setChoosing(false);
          }}
        />
      )}
    </div>
  );
}
