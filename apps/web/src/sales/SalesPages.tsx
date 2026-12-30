import { formatMoney, shopDate } from '@hcf/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../api/client';
import { can, useMe, usePublicSettings } from '../api/session';
import { ListTable } from '../components/ListTable';
import { LoadState } from '../settings/common';
import { openPdf, type EstimateDetail } from './api';
import { EmailDialog, EmailStatus } from './InvoicePage';

type Filter = 'all' | 'estimates' | 'older' | 'delivery' | 'balance' | 'completed' | 'cancelled';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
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
  /** Edit order (owner 2026-12-29): the order was edited N times. */
  editedTimes?: number;
  /** §25: revised N times by Edit order, same number. */
  revisionNo?: number;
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
        <Link className="btn" to="/sales/estimates" data-testid="estimates-link">
          Estimates
        </Link>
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
                  {r.editedTimes ? (
                    <span className="pill pill--info" data-testid="edited-badge">
                      {' '}
                      edited ×{r.editedTimes}
                    </span>
                  ) : null}
                  {r.revisionNo ? (
                    <span className="pill pill--info" data-testid="revised-badge">
                      {' '}
                      revised ×{r.revisionNo}
                    </span>
                  ) : null}
                </td>
                <td className="nowrap">{shopDate(new Date(r.at), timeZone)}</td>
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
