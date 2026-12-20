/**
 * Estimates (client 2026-12-12): the client's Wave flow.
 * Create (Draft) → Approve draft → Send estimate / Mark as sent (Resend estimate) →
 * Mark as accepted / Mark as rejected → Convert to invoice. Each button works only at its step;
 * the server checks the same rules.
 */
import { formatMoney, money, shopDate, shopDateTime } from '@hcf/core';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import { usePublicSettings } from '../api/session';
import { ListTable } from '../components/ListTable';
import { LoadState } from '../settings/common';
import { SALE_LISTS, openPdf } from './api';
import { EmailDialog, EmailStatus } from './InvoicePage';
import { InvoiceNoteField } from './InvoiceNoteField';
import { PaymentDueField } from './PaymentDueField';

export type EstimateStatus =
  'DRAFT' | 'APPROVED' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'CONVERTED';

const STATUS: Record<EstimateStatus, { label: string; pill: string }> = {
  DRAFT: { label: 'Draft', pill: 'pill--muted' },
  APPROVED: { label: 'Approved', pill: 'pill--info' },
  SENT: { label: 'Sent', pill: 'pill--info' },
  ACCEPTED: { label: 'Accepted', pill: 'pill--ok' },
  REJECTED: { label: 'Rejected', pill: 'pill--danger' },
  EXPIRED: { label: 'Expired', pill: 'pill--warn' },
  CONVERTED: { label: 'Converted', pill: 'pill--ok' },
};

export function EstimateBadge({ status }: { status: EstimateStatus }) {
  const s = STATUS[status];
  return (
    <span className={`pill ${s.pill}`} data-testid="estimate-status">
      {s.label}
    </span>
  );
}

interface Done {
  at: string;
  by: string;
}

interface EstimateDoc {
  id: string;
  kind: 'ESTIMATE' | 'QUOTATION';
  label: string;
  title: string;
  issuedAt: string;
  revisedAt: string | null;
  validUntil: string;
  status: EstimateStatus;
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
    deliveryCharge: string;
    subtotal: string;
    taxRatePct: string;
    taxTotal: string;
    total: string;
  };
  steps: {
    created: Done;
    approved: Done | null;
    sent: Done | null;
    decided: Done | null;
    converted: Done | null;
  };
  canEdit: boolean;
  delivery: boolean;
  invoice: { id: string; label: string } | null;
  estimate: { id: string; label: string } | null;
}

/** One step card: ticked when done, with when and who; its buttons work only at that step. */
function StepCard({
  n,
  title,
  done,
  doneText,
  current,
  children,
  testId,
}: {
  n: number;
  title: string;
  done: boolean;
  doneText: ReactNode;
  current: boolean;
  children?: ReactNode;
  testId: string;
}) {
  return (
    <section
      className={`card est-step${done ? ' est-step--done' : ''}${current ? ' est-step--current' : ''}`}
      data-testid={testId}
      data-done={done ? 'yes' : 'no'}
    >
      <span className="est-step__mark" aria-hidden="true">
        {done ? '✓' : n}
      </span>
      <div className="est-step__body">
        <h3 className="est-step__title">{title}</h3>
        <p className="muted small" style={{ margin: 0 }}>
          {doneText}
        </p>
      </div>
      <div className="row est-step__actions">{children}</div>
    </section>
  );
}

/** An estimate: header (customer, total, valid until, status), the steps, the lines. */
export function QuotationPage() {
  const { id = '' } = useParams();
  const timeZone = usePublicSettings().data?.timeZone;
  const q = useQuery({
    queryKey: ['quotation', id],
    queryFn: () => api<EstimateDoc>(`/quotations/${id}`),
  });
  const [emailing, setEmailing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [validUntil, setValidUntil] = useState<string | null>(null);
  const [paymentDue, setPaymentDue] = useState('');
  const [invoiceNote, setInvoiceNote] = useState('');
  const qc = useQueryClient();
  const navigate = useNavigate();
  const d = q.data;
  if (!d)
    return (
      <section className="card">
        <LoadState query={q} />
      </section>
    );
  const today = shopDate(new Date(), timeZone);
  const when = (x: Done | null, verb: string) =>
    x ? `${verb} ${shopDateTime(new Date(x.at), timeZone)} by ${x.by}` : '';
  const older = d.kind === 'QUOTATION';
  const s = d.status;
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['quotation', id] }),
      qc.invalidateQueries({ queryKey: ['estimates'] }),
      qc.invalidateQueries({ queryKey: ['email', id] }),
    ]);
  const act = async (work: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await work();
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const status = (next: 'APPROVED' | 'SENT' | 'ACCEPTED' | 'REJECTED') =>
    act(() => api(`/quotations/${id}/status`, { method: 'POST', body: { status: next } }));
  const saveValidUntil = (date: string) =>
    act(async () => {
      await api(`/quotations/${id}/valid-until`, { method: 'PATCH', body: { validUntil: date } });
      setValidUntil(null);
    });
  const convert = async () => {
    setError(null);
    if (paymentDue && paymentDue < today)
      return setError('The payment due date cannot be before today.');
    setBusy(true);
    try {
      const r = await api<{ id: string }>(`/quotations/${id}/convert`, {
        method: 'POST',
        body: { paymentDueDate: paymentDue || null, invoiceNote: invoiceNote.trim() || null },
      });
      await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
      await refresh();
      void navigate(`/sales/invoices/${r.id}/pay`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const open = !older && s !== 'EXPIRED';
  const canChangeDate = !older && !['CONVERTED', 'REJECTED'].includes(s);
  const decidedWord = s === 'REJECTED' ? 'Rejected' : 'Accepted';
  const decided = !!d.steps.decided && ['ACCEPTED', 'REJECTED', 'CONVERTED', 'EXPIRED'].includes(s);
  return (
    <div className="stack-lg">
      <p>
        <Link to="/sales/estimates">← Back to estimates</Link>
      </p>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <h2 className="subhead" style={{ fontSize: 22 }}>
            {d.title} {d.label}
          </h2>
          <p style={{ margin: 0 }}>
            <strong data-testid="estimate-customer">{d.customer.name}</strong>
            {d.customer.phone ? <span className="muted"> · {d.customer.phone}</span> : null}
            {d.estimate ? (
              <span className="muted"> · from old estimate {d.estimate.label}</span>
            ) : null}
          </p>
        </div>
        <div className="est-head">
          <div>
            <p className="muted small" style={{ margin: 0 }}>
              Estimate total
            </p>
            <p className="est-head__total" data-testid="estimate-total">
              {formatMoney(d.totals.total)}
            </p>
          </div>
          <div>
            <p className="muted small" style={{ margin: 0 }}>
              Valid until
            </p>
            {validUntil === null ? (
              <p style={{ margin: 0 }}>
                <span data-testid="estimate-valid-until">{d.validUntil}</span>{' '}
                {canChangeDate && (
                  <button
                    type="button"
                    className="btn btn--small"
                    onClick={() => setValidUntil(d.validUntil < today ? today : d.validUntil)}
                  >
                    Change
                  </button>
                )}
              </p>
            ) : (
              <p className="row" style={{ margin: 0 }}>
                <input
                  className="input"
                  type="date"
                  aria-label="Valid until"
                  min={today}
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn--small btn--primary"
                  disabled={busy || !validUntil}
                  onClick={() => void saveValidUntil(validUntil)}
                >
                  Save
                </button>
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => setValidUntil(null)}
                >
                  Cancel
                </button>
              </p>
            )}
          </div>
          <EstimateBadge status={s} />
        </div>
      </div>

      {s === 'EXPIRED' && (
        <p className="alert alert--warn" role="status">
          This estimate was valid until {d.validUntil}. Change the valid-until date to continue.
        </p>
      )}
      {older && (
        <p className="alert alert--warn" role="status">
          An older quotation (before estimates replaced quotations): readable only.
        </p>
      )}
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}

      {!older && (
        <div className="stack est-steps" aria-label="Estimate steps">
          <StepCard
            n={1}
            title="Create (Draft)"
            done
            current={s === 'DRAFT'}
            testId="est-step-create"
            doneText={when(d.steps.created, d.revisedAt ? 'Revised' : 'Created')}
          >
            <button
              type="button"
              className="btn"
              data-testid="estimate-edit"
              disabled={!d.canEdit || busy}
              onClick={() => void navigate(`/pos?editEstimate=${id}&customer=${d.customer.id}`)}
            >
              Edit estimate
            </button>
          </StepCard>
          <StepCard
            n={2}
            title="Approve"
            done={!!d.steps.approved}
            current={open && s === 'DRAFT'}
            testId="est-step-approve"
            doneText={
              d.steps.approved
                ? when(d.steps.approved, 'Approved')
                : 'Check the draft, then approve it.'
            }
          >
            <button
              type="button"
              className="btn btn--primary"
              data-testid="estimate-approve"
              disabled={!open || s !== 'DRAFT' || busy}
              onClick={() => void status('APPROVED')}
            >
              Approve draft
            </button>
          </StepCard>
          <StepCard
            n={3}
            title="Send"
            done={!!d.steps.sent}
            current={open && (s === 'APPROVED' || s === 'SENT')}
            testId="est-step-send"
            doneText={
              d.steps.sent
                ? when(d.steps.sent, 'Sent')
                : 'Email the PDF to the customer, or mark it as sent (printed / handed over).'
            }
          >
            {s === 'SENT' ? (
              <button
                type="button"
                className="btn"
                data-testid="estimate-resend"
                disabled={!open || busy}
                onClick={() => setEmailing(true)}
              >
                Resend estimate
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn--primary"
                  data-testid="estimate-send"
                  disabled={!open || s !== 'APPROVED' || busy}
                  onClick={() => setEmailing(true)}
                >
                  Send estimate
                </button>
                <button
                  type="button"
                  className="btn"
                  data-testid="estimate-mark-sent"
                  disabled={!open || s !== 'APPROVED' || busy}
                  onClick={() => void status('SENT')}
                >
                  Mark as sent
                </button>
              </>
            )}
          </StepCard>
          <StepCard
            n={4}
            title="Customer's answer"
            done={decided}
            current={open && s === 'SENT'}
            testId="est-step-answer"
            doneText={
              decided
                ? when(d.steps.decided, decidedWord)
                : 'When the customer says yes or no, mark it here.'
            }
          >
            <button
              type="button"
              className="btn btn--primary"
              data-testid="estimate-accept"
              disabled={!open || s !== 'SENT' || busy}
              onClick={() => void status('ACCEPTED')}
            >
              Mark as accepted
            </button>
            <button
              type="button"
              className="btn btn--danger"
              data-testid="estimate-reject"
              disabled={!open || s !== 'SENT' || busy}
              onClick={() => void status('REJECTED')}
            >
              Mark as rejected
            </button>
          </StepCard>
          <StepCard
            n={5}
            title="Convert to invoice"
            done={!!d.invoice}
            current={open && s === 'ACCEPTED'}
            testId="est-step-convert"
            doneText={
              d.invoice ? (
                <>
                  {when(d.steps.converted, 'Converted')} —{' '}
                  <Link to={`/sales/invoices/${d.invoice.id}`} data-testid="estimate-invoice-link">
                    Invoice {d.invoice.label}
                  </Link>
                </>
              ) : (
                `Same prices, discounts, pieces and ${d.delivery ? 'delivery' : 'pickup'}. Stock is checked now.`
              )
            }
          >
            {!d.invoice && (
              <>
                <PaymentDueField
                  id="convert-due"
                  testId="convert-payment-due"
                  label="Payment due"
                  today={today}
                  defaultDays={0}
                  disabled={s !== 'ACCEPTED'}
                  value={paymentDue}
                  onChange={setPaymentDue}
                />
                <InvoiceNoteField
                  id="convert-invoice-note"
                  testId="convert-invoice-note"
                  disabled={s !== 'ACCEPTED'}
                  value={invoiceNote}
                  onChange={setInvoiceNote}
                />
                <button
                  type="button"
                  className="btn btn--primary"
                  data-testid="estimate-convert"
                  disabled={!open || s !== 'ACCEPTED' || busy}
                  onClick={() => void convert()}
                >
                  Convert to invoice
                </button>
              </>
            )}
          </StepCard>
        </div>
      )}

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
      <section className="card row">
        <button type="button" className="btn" onClick={() => openPdf('quotation', id)}>
          Print / PDF
        </button>
        <span className="muted small">
          Prepared by {d.preparedBy}. An estimate does not reserve stock and is not a sale.
        </span>
      </section>
      <EmailStatus documentId={id} />
      {emailing && (
        <EmailDialog
          kind="quotation"
          documentId={id}
          defaultTo={d.customer.email ?? ''}
          title={`${s === 'SENT' ? 'Resend' : 'Send'} estimate ${d.label}`}
          onClose={() => setEmailing(false)}
          post={async (to) => {
            await api(`/quotations/${id}/send`, { method: 'POST', body: { to } });
            await refresh();
          }}
        />
      )}
    </div>
  );
}

type Filter = 'draft' | 'sent' | 'accepted' | 'all';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'draft', label: 'Draft' },
  { value: 'sent', label: 'Sent' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'all', label: 'All' },
];

interface EstimateRow {
  id: string;
  label: string;
  customer: string;
  total: string;
  validUntil: string;
  status: EstimateStatus;
}

/** Estimates list: Draft / Sent / Accepted / All. */
export function EstimatesListPage() {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ['estimates', search, filter, page],
    queryFn: () =>
      api<{ rows: EstimateRow[]; hasMore: boolean }>(
        `/quotations?search=${encodeURIComponent(search.trim())}&filter=${filter}&page=${page}`,
      ),
    placeholderData: keepPreviousData,
  });
  return (
    <div className="stack-lg">
      <p>
        <Link to="/sales">← Back to orders</Link>
      </p>
      <div className="row">
        <input
          className="input"
          type="search"
          aria-label="Search estimates by number, customer or phone"
          placeholder="Search by estimate no., customer or phone"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <Link className="btn btn--primary" to="/pos">
          New estimate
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
            label="Estimates"
            countText={`${list.data.rows.length} estimate${list.data.rows.length === 1 ? '' : 's'}${page > 1 ? ` (page ${page})` : ''}`}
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
                <th>Number</th>
                <th>Customer</th>
                <th className="num">Total</th>
                <th>Valid until</th>
                <th>Status</th>
              </tr>
            }
          >
            {list.data.rows.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  No estimates here.
                </td>
              </tr>
            )}
            {list.data.rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link to={`/sales/quotations/${r.id}`}>{r.label}</Link>
                </td>
                <td>{r.customer}</td>
                <td className="num">{formatMoney(r.total)}</td>
                <td className="nowrap">{r.validUntil}</td>
                <td>
                  <EstimateBadge status={r.status} />
                </td>
              </tr>
            ))}
          </ListTable>
        )}
      </section>
    </div>
  );
}
