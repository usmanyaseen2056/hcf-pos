import { formatMoney, money } from '@hcf/core';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import { can, useMe, usePublicSettings } from '../api/session';
import { ListTable } from '../components/ListTable';
import { LoadState } from '../settings/common';
import { formatLogTime } from '../time';
import { SALE_LISTS, openPdf, type EstimateDetail } from './api';
import { EmailDialog, EmailStatus } from './InvoicePage';

type Filter = 'all' | 'estimates' | 'older' | 'delivery' | 'balance' | 'completed' | 'cancelled';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'estimates', label: 'Estimates' },
  { value: 'delivery', label: 'Waiting for delivery' },
  { value: 'balance', label: 'Balance due' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  // Quotations and rough estimates from before 2026-12-11: readable only.
  { value: 'older', label: 'Older documents' },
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
  const me = useMe().data;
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
        Estimates and invoices — invoice numbers run in order: 184, 185, 186…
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
        {can(me, 'PAYMENT_CONFIRM') && (
          <Link className="btn" to="/sales/finance">
            Finance to collect
          </Link>
        )}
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
  /** ESTIMATE (E-…, since 2026-12-11) or an older QUOTATION (Q-…, readable only). */
  kind: 'ESTIMATE' | 'QUOTATION';
  /** "Estimate" or "Quotation". */
  title: string;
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

/**
 * An Estimate (client 2026-12-11): fixed price until valid-until; print, email, sent / accepted /
 * rejected, convert to an invoice (stock checked then). Older quotations are shown read only.
 */
export function QuotationPage() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: ['quotation', id],
    queryFn: () => api<QuotationDetail>(`/quotations/${id}`),
  });
  // One delivery per sale (client request 2): one choice for the whole quotation.
  const [fulfilment, setFulfilment] = useState<'DELIVERY' | 'PICKUP'>('PICKUP');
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
  const older = d.kind === 'QUOTATION';
  const closed = older || ['CONVERTED', 'REJECTED', 'EXPIRED'].includes(d.status) || d.expired;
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
        body: { fulfilment: d.lines.map(() => fulfilment) },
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
            {d.title} {d.label}
          </h2>
          <p className="muted" style={{ margin: 0 }}>
            {d.customer.name} · prepared by {d.preparedBy} · valid until {d.validUntil}
            {d.estimate ? ` · from old estimate ${d.estimate.label}` : ''}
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
        <table className="table" aria-label={`${d.title} lines`}>
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Qty</th>
              <th className="num">Unit price</th>
              <th className="num">Discount</th>
              <th className="num">Amount</th>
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
            <span>{d.title} total</span>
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
          Email {d.title.toLowerCase()}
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
            <select
              className="input"
              aria-label="Fulfilment"
              style={{ maxWidth: 190 }}
              value={fulfilment}
              onChange={(e) => setFulfilment(e.target.value as 'DELIVERY' | 'PICKUP')}
            >
              <option value="PICKUP">Customer pickup</option>
              <option value="DELIVERY">Delivery</option>
            </select>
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
        {older
          ? 'An older quotation (before estimates replaced quotations): readable only.'
          : 'Estimate = price guaranteed until the valid-until date. Stock is checked and reserved only when it becomes an invoice.'}
      </p>
      {emailing && (
        <EmailDialog
          kind="quotation"
          documentId={id}
          defaultTo={d.customer.email ?? ''}
          title={`Email ${d.title.toLowerCase()} ${d.label}`}
          onClose={() => setEmailing(false)}
        />
      )}
    </div>
  );
}

/**
 * An old rough estimate (before 2026-12-11, price not fixed): readable only. Its items can still
 * be opened in the sale screen to make an Estimate or a sale.
 */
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
          Old estimate {d.label}
        </h2>
        <p className="muted" style={{ margin: 0 }}>
          {d.customer?.name ?? 'No customer'} · prepared by {d.preparedBy} ·{' '}
          {d.status.charAt(0) + d.status.slice(1).toLowerCase()}
        </p>
      </div>
      <p className="alert alert--ok">
        An old estimate: the price was not fixed.{d.notes ? ` Based on: ${d.notes}` : ''}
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
            Open in the sale screen
          </Link>
        )}
        {d.quotation && (
          <Link to={`/sales/quotations/${d.quotation.id}`}>{d.quotation.label} →</Link>
        )}
        {d.invoice && (
          <Link to={`/sales/invoices/${d.invoice.id}`}>Invoice {d.invoice.label} →</Link>
        )}
      </section>
      <EmailStatus documentId={id} />
      {!done && (
        <p className="muted small">
          The sale screen opens with this customer: choose the real products at their final prices,
          then “Estimate” (or confirm the sale). This old estimate is then marked converted.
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
