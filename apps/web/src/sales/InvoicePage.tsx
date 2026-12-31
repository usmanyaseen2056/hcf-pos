import { formatMoney, money, shopDate, shopDateTime } from '@hcf/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import { usePublicSettings, type Me } from '../api/session';
import { Dialog } from '../components/Dialog';
import { LoadState } from '../settings/common';
import { describeDetails } from '../settings/ActivityTab';
import {
  SALE_LISTS,
  openPdf,
  useApprovers,
  useDeliveryPeople,
  useEmails,
  useInvoice,
  type CancelSplit,
  type InvoiceDetail,
  type InvoiceRevisionRow,
} from './api';
import { amountText } from '../numbers';
import { DeliveryPeopleOptions } from './DeliveryPeopleOptions';
import { DeliveryWhenFields, timeWindowProblem } from './DeliveryWhenFields';
import {
  CancelPiecesDialog,
  cancelledText,
  creditReason,
  deliveredText,
} from './CancelPiecesDialog';
import { OrderHistoryBox } from './EditOrder';
import { formatLongDate } from '../time';

const ACTION: Record<string, string> = {
  SALE_CREATED: 'Order confirmed & invoice issued',
  PAYMENT_RECEIVED: 'Payment received',
  PAYMENT_CONFIRMED: 'e-Transfer confirmed',
  PAYMENT_VOIDED: 'e-Transfer not received',
  DELIVERY_SCHEDULED: 'Delivery scheduled',
  PICKUP_SCHEDULED: 'Pickup scheduled',
  DELIVERY_UPDATED: 'Delivery changed',
  DELIVERED: 'Delivered',
  PICKED_UP: 'Picked up',
  ORDER_CANCELLED: 'Order cancelled',
  PIECES_CANCELLED: 'Some pieces cancelled',
  ORDER_EDITED: 'Invoice edited',
  REFUND_GIVEN: 'Refund',
  RETURN_RECORDED: 'Return',
  EMAIL_QUEUED: 'Email queued',
};

const STATUS: Record<InvoiceDetail['status'], string> = {
  ISSUED: 'Open',
  PARTIALLY_FULFILLED: 'Partly delivered',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

type HistoryLine = InvoiceDetail['history'][number];

/** "Order cancelled · approved by Maria S." (owner testing B5). */
export function historyTitle(h: HistoryLine): string {
  const title = ACTION[h.action] ?? h.action;
  return h.approvedBy ? `${title} · approved by ${h.approvedBy}` : title;
}

/** " · Owner · PC-1", or " (by Owner on PC-1)" when someone else approved it. */
export function historyWho(h: HistoryLine): string {
  if (!h.by && !h.workstation) return '';
  if (h.approvedBy)
    return ` (by ${h.by ?? 'someone'}${h.workstation ? ` on ${h.workstation}` : ''})`;
  return `${h.by ? ` · ${h.by}` : ''}${h.workstation ? ` · ${h.workstation}` : ''}`;
}

/** The details, without the approver's id or the refund already shown on its own line. */
export function historyDetails(h: HistoryLine, timeZone?: string): string {
  if (!h.details || typeof h.details !== 'object') return '';
  const d = { ...(h.details as Record<string, unknown>) };
  delete d.approvedBy;
  if (h.action === 'ORDER_CANCELLED') {
    delete d.advance;
    const text = describeDetails(d, timeZone);
    return typeof d.storeCredit === 'string'
      ? `${text} · ${formatMoney(d.storeCredit)} to store credit`
      : text;
  }
  if (h.action === 'REFUND_GIVEN') return typeof d.refund === 'string' ? d.refund : '';
  // Edit order (owner 2026-12-29): the changes as plain lines, not "0: — → …".
  if (h.action === 'ORDER_EDITED') return orderEditedLines(d).join(' · ');
  return describeDetails(d, timeZone);
}

/** §25: every version of a revised invoice; earlier versions open and print as "Superseded". */
export function RevisionsBox({
  revisions,
  timeZone,
}: {
  revisions: InvoiceRevisionRow[];
  timeZone: string | undefined;
}) {
  return (
    <section className="card" data-testid="invoice-revisions">
      <h3 className="card__title">Revisions</h3>
      <ol className="stack" style={{ margin: 0, paddingLeft: 20, gap: 6 }} start={0}>
        {revisions.map((r) => (
          <li key={r.revisionNo} data-testid="invoice-revision">
            <span className="strong">
              {r.revisionNo === 0 ? 'As issued' : `Revision ${r.revisionNo}`}
            </span>
            <span className="muted small"> · {shopDateTime(new Date(r.at), timeZone)}</span>
            <span className="small"> · {formatMoney(r.total)}</span>{' '}
            {r.superseded ? (
              <span className="pill pill--muted">Superseded</span>
            ) : (
              <span className="pill pill--ok">Current</span>
            )}
            {r.superseded && r.documentId && (
              <>
                {' '}
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => openPdf('invoice-version', r.documentId!)}
                >
                  Open / print
                </button>
              </>
            )}
            {r.changes.length > 0 && <span className="small block">{r.changes.join(' · ')}</span>}
            {r.by && (
              <span className="small block muted">
                {r.reason} · by {r.by}
                {r.approvedBy ? `, approved by ${r.approvedBy}` : ''}
              </span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** "Removed 1 × Oslo Coffee Table — Oak (invoice #196)", "Added 1 × Accent Cushion Set", … */
export function orderEditedLines(d: Record<string, unknown>): string[] {
  const list = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  return [
    ...list(d.changes),
    ...(list(d.creditNotes).length ? [`Credit note ${list(d.creditNotes).join(', ')}`] : []),
    ...(typeof d.newInvoice === 'string' ? [`New invoice ${d.newInvoice}`] : []),
    // §25: the invoice revised in place.
    ...(typeof d.revision === 'number' &&
    typeof d.totalBefore === 'string' &&
    typeof d.totalAfter === 'string'
      ? [
          `Revision ${d.revision}: total ${formatMoney(d.totalBefore)} → ${formatMoney(d.totalAfter)}`,
        ]
      : []),
    ...(typeof d.reason === 'string' ? [d.reason] : []),
  ];
}

/** Order / invoice detail (docs/screens/OrderDetail.dc.html). */
export function InvoicePage({ me }: { me: Me }) {
  const { id = '' } = useParams();
  const invoice = useInvoice(id);
  const [params] = useSearchParams();
  const [dialog, setDialog] = useState<'schedule' | 'cancel' | 'cancel-pieces' | 'email' | null>(
    null,
  );
  const publicSettings = usePublicSettings().data;
  const timeZone = publicSettings?.timeZone;
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const i = invoice.data;
  if (!i)
    return (
      <section className="card">
        <LoadState query={invoice} />
      </section>
    );
  const can = (p: Me['permissions'][number]) => me.permissions.includes(p);
  const canEdit = i.canEditOrder && (can('EDIT_ORDER') || can('SALE_CREATE'));
  const canCancelOrder = i.canCancel && can('RETURNS');
  const balance = money(i.totals.balance);
  const lastReceipt = [...i.payments].reverse().find((p) => p.status !== 'VOID');
  const open = i.status !== 'CANCELLED';
  const undelivered = i.lines.some((l) =>
    l.components.some((c) => c.quantity - c.deliveredQty - c.returnedQty - c.cancelledQty > 0),
  );
  const refresh = () =>
    Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));

  const pendingAction = async (paymentId: string, action: 'confirm' | 'not-received') => {
    setError(null);
    try {
      await api(`/payments/${paymentId}/${action}`, { method: 'POST', body: {} });
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="stack-lg">
      <p className="no-print">
        <Link to="/sales">← Back to orders</Link>
      </p>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h2 className="subhead" style={{ fontSize: 22 }}>
            Invoice #{i.number}
          </h2>
          {i.revisionNo > 0 && i.revisedAt && (
            <p className="strong" style={{ margin: 0 }} data-testid="invoice-revised">
              Revised {formatLongDate(new Date(i.revisedAt), timeZone)} (revision {i.revisionNo})
            </p>
          )}
          <p className="muted" style={{ margin: 0 }}>
            {i.customer.name} · {shopDateTime(new Date(i.issuedAt), timeZone)} · served by{' '}
            {i.servedBy}
            {i.quotation ? (
              <span data-testid="invoice-from-estimate">
                {' · from '}
                <Link to={`/sales/quotations/${i.quotation.id}`}>{i.quotation.label}</Link>
              </span>
            ) : null}
            {i.paymentDueDate ? (
              <span data-testid="invoice-payment-due">
                {' · payment due '}
                {shopDate(new Date(i.issuedAt), timeZone) === i.paymentDueDate
                  ? 'on receipt'
                  : i.paymentDueDate}
              </span>
            ) : null}
          </p>
          {i.invoiceNote ? (
            <p style={{ margin: '4px 0 0' }} data-testid="invoice-note">
              Note on invoice: <strong>{i.invoiceNote}</strong>
            </p>
          ) : null}
        </div>
        <span
          className={`pill ${i.status === 'CANCELLED' ? 'pill--danger' : balance.isZero() ? 'pill--ok' : 'pill--warn'}`}
          data-testid="invoice-status"
        >
          {STATUS[i.status]}
          {open
            ? balance.isZero()
              ? ' · Paid'
              : ` · Balance ${formatMoney(i.totals.balance)}`
            : ''}
        </span>
      </div>
      {params.get('paid') && (
        <p className="alert alert--ok" role="status">
          Payment saved — receipt {params.get('paid')}
          {params.get('change') && money(params.get('change') ?? '0').greaterThan(0)
            ? ` · change to give: ${formatMoney(params.get('change') ?? '0')}`
            : ''}
          .
        </p>
      )}
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}

      <div className="two-col">
        <div className="stack-lg">
          <section className="card">
            <h3 className="card__title">Items</h3>
            <table className="table" aria-label="Items">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="num">Qty</th>
                  <th>Delivered</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {i.lines.map((l) => {
                  return (
                    <tr key={l.lineNo}>
                      <td>
                        <span className="strong">{l.description}</span>
                        <span className="muted small block">
                          {l.kind === 'SERVICE'
                            ? ['Service', l.note].filter(Boolean).join(' · ')
                            : l.kind === 'SET'
                              ? l.components
                                  .map(
                                    (c) =>
                                      `${c.quantity / l.quantity} × ${c.pieceName} (${c.code})`,
                                  )
                                  .join(' · ')
                              : `${l.components[0]?.colour ?? ''} · ${l.components[0]?.code ?? ''}`}
                          {l.kind !== 'SERVICE' && l.note ? ` · Note: ${l.note}` : ''}
                          {l.discountLabel ? ` · ${l.discountLabel}` : ''}
                          {l.fulfilment
                            ? ` · ${l.fulfilment === 'DELIVERY' ? 'Delivery' : 'Pickup'}`
                            : ''}
                          {l.approvedBy ? ` · approved by ${l.approvedBy}` : ''}
                        </span>
                        {l.components.some((c) => c.cancelledQty > 0) && (
                          <span className="pill pill--danger" data-testid="cancelled-pieces">
                            {cancelledText(l)}
                          </span>
                        )}
                      </td>
                      <td className="num">{l.quantity}</td>
                      <td>
                        {l.kind === 'SERVICE'
                          ? '—'
                          : deliveredText(l.components, i.status === 'CANCELLED')}
                      </td>
                      <td className="num">{formatMoney(l.lineTotal)}</td>
                    </tr>
                  );
                })}
                {money(i.totals.deliveryCharge).greaterThan(0) && (
                  <tr>
                    <td>
                      Delivery charge <span className="muted small block">Taxable</span>
                    </td>
                    <td className="num">1</td>
                    <td>—</td>
                    <td className="num">{formatMoney(i.totals.deliveryCharge)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>

          <section className="card stack">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h3 className="card__title" style={{ margin: 0 }}>
                Delivery / pickup
              </h3>
              {open && undelivered && (can('DELIVERY_MANAGE') || can('SALE_CREATE')) && (
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => setDialog('schedule')}
                >
                  Schedule delivery or pickup
                </button>
              )}
            </div>
            {i.deliveries.length === 0 && <p className="muted">Nothing scheduled yet.</p>}
            {i.deliveries.map((d) => (
              <div
                key={d.id}
                className="row"
                style={{
                  justifyContent: 'space-between',
                  borderTop: '1px solid var(--line)',
                  paddingTop: 8,
                }}
              >
                <div>
                  <span className="strong">
                    {d.label} · {d.type === 'PICKUP' ? 'Customer pickup' : 'Delivery'}
                  </span>
                  <span className="muted small block">
                    {[
                      d.date ?? 'no date yet',
                      d.window,
                      d.address,
                      d.deliveryPerson,
                      d.driverPay ? `driver pay ${formatMoney(d.driverPay)}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
                <span className="row">
                  <span className="pill pill--info" data-testid={`delivery-status-${d.label}`}>
                    {d.statusLabel}
                  </span>
                  <button
                    type="button"
                    className="btn btn--small"
                    onClick={() => openPdf('delivery-note', d.id)}
                  >
                    Delivery note
                  </button>
                  {['SCHEDULED', 'OUT_FOR_DELIVERY', 'FAILED'].includes(d.status) &&
                    can('DELIVERY_MANAGE') && (
                      <Link className="btn btn--small btn--primary" to={`/deliveries/${d.id}/done`}>
                        Mark as {d.type === 'PICKUP' ? 'picked up' : 'delivered'}
                      </Link>
                    )}
                </span>
              </div>
            ))}
            {i.expenses.map((e) => (
              <p key={e.id} className="muted small" style={{ margin: 0 }}>
                Expense: {e.category} {formatMoney(e.amount)} — {e.note}
              </p>
            ))}
          </section>

          <section className="card">
            <h3 className="card__title">History</h3>
            <ul className="timeline">
              {i.history.map((h, k) => (
                <li key={k} data-testid="history-line">
                  <span className="strong">{historyTitle(h)}</span>
                  <span className="muted small block">
                    {shopDateTime(new Date(h.at), timeZone)}
                    {historyWho(h)}
                    {h.action !== 'ORDER_EDITED' && historyDetails(h, timeZone)
                      ? ` · ${historyDetails(h, timeZone)}`
                      : ''}
                  </span>
                  {h.action === 'ORDER_EDITED' &&
                    h.details !== null &&
                    typeof h.details === 'object' &&
                    orderEditedLines(h.details as Record<string, unknown>).map((line, k) => (
                      <span key={k} className="small block" data-testid="history-edit-line">
                        {line}
                      </span>
                    ))}
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="stack-lg">
          <section className="card stack">
            <h3 className="card__title" style={{ margin: 0 }}>
              Payment summary
            </h3>
            <div>
              <div className="sum-row">
                <span>Items after discount</span>
                <span>
                  {formatMoney(money(i.totals.itemsTotal).minus(i.totals.discountTotal).toFixed(2))}
                </span>
              </div>
              <div className="sum-row">
                <span>Delivery charge</span>
                <span>{formatMoney(i.totals.deliveryCharge)}</span>
              </div>
              <div className="sum-row">
                <span>Subtotal</span>
                <span>{formatMoney(i.totals.subtotal)}</span>
              </div>
              <div className="sum-row">
                <span>GST {i.totals.taxRatePct}%</span>
                <span>{formatMoney(i.totals.taxTotal)}</span>
              </div>
              <div className="sum-row sum-row--total">
                <span>Total</span>
                <span>{formatMoney(i.totals.total)}</span>
              </div>
              <div className="sum-row">
                <span>Paid</span>
                <span>{formatMoney(i.totals.amountPaid)}</span>
              </div>
              {money(i.totals.amountCredited).greaterThan(0) && (
                <div className="sum-row">
                  <span>Credited</span>
                  <span>{formatMoney(i.totals.amountCredited)}</span>
                </div>
              )}
              {i.refunds.map((r, k) => (
                <div key={k} className="sum-row" data-testid="invoice-refund">
                  <span>
                    Refunded {formatMoney(r.amount)} to {r.method.toLowerCase()}
                    {r.creditNote ? ` (${r.creditNote})` : ''}
                  </span>
                  <span>−{formatMoney(r.amount)}</span>
                </div>
              ))}
              <div className="sum-row strong">
                <span>Balance due</span>
                <span data-testid="invoice-balance">{formatMoney(i.totals.balance)}</span>
              </div>
            </div>
            {i.payments.map((p) => (
              <div key={p.id} className="small">
                {p.receipt} · {shopDateTime(new Date(p.at), timeZone)} · {p.method}
                {p.financeCompany ? ` (${p.financeCompany})` : ''} {formatMoney(p.amount)}
                {p.reference ? ` · Ref ${p.reference}` : ''}
                {p.status === 'PENDING_VERIFICATION' && (
                  <>
                    {' '}
                    <span className="pill pill--warn">Pending</span>
                    {can('PAYMENT_CONFIRM') && (
                      <>
                        {' '}
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => void pendingAction(p.id, 'confirm')}
                        >
                          It arrived — confirm
                        </button>{' '}
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => void pendingAction(p.id, 'not-received')}
                        >
                          Not received
                        </button>
                      </>
                    )}
                  </>
                )}
                {p.status === 'VOID' && <span className="pill pill--muted"> Not received</span>}
              </div>
            ))}
            <div className="row">
              {open && balance.greaterThan(0) && can('SALE_CREATE') && (
                <Link className="btn btn--primary" to={`/sales/invoices/${i.id}/pay`}>
                  Take payment
                </Link>
              )}
              <button type="button" className="btn" onClick={() => openPdf('invoice', i.id)}>
                Print invoice
              </button>
              {lastReceipt && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => openPdf('receipt', lastReceipt.id)}
                >
                  Payment receipt
                </button>
              )}
              {publicSettings?.thermalReceiptEnabled && (
                <button type="button" className="btn" onClick={() => openPdf('thermal', i.id)}>
                  80 mm receipt
                </button>
              )}
              <button type="button" className="btn" onClick={() => setDialog('email')}>
                Email invoice
              </button>
            </div>
            <EmailStatus documentId={i.id} />
          </section>

          <section className="card stack">
            <h3 className="card__title" style={{ margin: 0 }}>
              Customer
            </h3>
            <p style={{ margin: 0 }}>
              <span className="strong">{i.customer.name}</span>
              <span className="muted small block">
                {[i.customer.phone, i.customer.email].filter(Boolean).join(' · ')}
              </span>
            </p>
            <Link to={`/customers?id=${i.customer.id}`}>Open customer profile →</Link>
          </section>

          {i.orderHistory && <OrderHistoryBox history={i.orderHistory} />}
          {i.revisions.length > 0 && <RevisionsBox revisions={i.revisions} timeZone={timeZone} />}

          {i.creditNotes.length > 0 && (
            <section className="card">
              <h3 className="card__title">Credit notes</h3>
              {i.creditNotes.map((c) => (
                <p key={c.id} className="small row" style={{ margin: 0 }}>
                  <span style={{ flex: 1 }}>
                    {c.label} · {creditReason(c.reason)} · {formatMoney(c.total)}
                  </span>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => openPdf('credit-note', c.id)}
                  >
                    PDF
                  </button>
                </p>
              ))}
            </section>
          )}

          {i.status !== 'CANCELLED' &&
            i.lines.some((l) => l.components.some((c) => c.deliveredQty > c.returnedQty)) && (
              <section className="card stack">
                <h3 className="card__title" style={{ margin: 0 }}>
                  Returns
                </h3>
                <Link className="btn" to={`/returns?invoice=${i.id}`}>
                  Return or exchange items
                </Link>
              </section>
            )}

          {/* Client 2026-12-31: Edit invoice and Cancel order side by side; "Cancel some pieces"
              is no longer offered here (Edit invoice removes pieces). Its dialog and API stay. */}
          {(canEdit || canCancelOrder) && (
            <section className="card stack" data-testid="invoice-actions">
              <h3 className="card__title" style={{ margin: 0 }}>
                Change this invoice
              </h3>
              {canEdit && (
                <p className="muted small" style={{ margin: 0 }}>
                  Edit invoice: change, remove or add items not delivered yet
                  {i.orderHistory ? ' (from every invoice of this order)' : ''}. The invoice keeps
                  its number and becomes a new revision; a Manager or Owner PIN is needed.
                </p>
              )}
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {canEdit && (
                  <Link
                    className="btn"
                    data-testid="edit-order"
                    to={`/sales/invoices/${i.id}/edit`}
                  >
                    Edit invoice
                  </Link>
                )}
                {canCancelOrder && (
                  <button
                    type="button"
                    className="btn btn--danger"
                    onClick={() => setDialog('cancel')}
                  >
                    Cancel order
                  </button>
                )}
              </div>
            </section>
          )}
        </div>
      </div>

      {dialog === 'schedule' && (
        <ScheduleDialog invoice={i} onClose={() => setDialog(null)} onDone={refresh} />
      )}
      {dialog === 'cancel' && (
        <CancelDialog invoice={i} onClose={() => setDialog(null)} onDone={refresh} />
      )}
      {dialog === 'cancel-pieces' && (
        <CancelPiecesDialog invoice={i} onClose={() => setDialog(null)} onDone={refresh} />
      )}
      {dialog === 'email' && (
        <EmailDialog
          kind="invoice"
          documentId={i.id}
          defaultTo={i.customer.email ?? ''}
          title={`Email invoice #${i.number}`}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

export function EmailStatus({ documentId }: { documentId: string }) {
  const emails = useEmails(documentId);
  if (!emails.data?.length) return null;
  return (
    <div className="small" aria-label="Emails">
      {emails.data.map((e) => (
        <p key={e.id} style={{ margin: 0 }} data-testid="email-status">
          Email to {e.to}:{' '}
          {e.status === 'SENT' ? (
            <span className="pill pill--ok">Sent</span>
          ) : (
            <span className="pill pill--warn">Queued</span>
          )}
          {e.problem ? <span className="muted"> — {e.problem}</span> : null}
        </p>
      ))}
    </div>
  );
}

export function EmailDialog({
  kind,
  documentId,
  defaultTo,
  title,
  onClose,
  post,
}: {
  kind: 'invoice' | 'receipt' | 'estimate' | 'quotation';
  documentId: string;
  defaultTo: string;
  title: string;
  onClose: () => void;
  /** Send another way (an estimate's "Send estimate" also marks it Sent). */
  post?: (to: string) => Promise<unknown>;
}) {
  const [to, setTo] = useState(defaultTo);
  const [error, setError] = useState<string | null>(null);
  const qc = useQueryClient();
  const send = async () => {
    setError(null);
    try {
      if (post) await post(to);
      else await api('/email', { method: 'POST', body: { kind, id: documentId, to } });
      // Try at once; if the internet or email is not working it simply stays queued.
      await api('/email/send-now', { method: 'POST', body: {} }).catch(() => undefined);
      await qc.invalidateQueries({ queryKey: ['email', documentId] });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="field">
        <label htmlFor="email-to">Send to</label>
        <input
          id="email-to"
          className="input"
          type="email"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        The PDF is attached. Without internet the email waits in the queue and is sent later by
        itself.
      </p>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn--primary" onClick={() => void send()}>
          Send email
        </button>
      </div>
    </Dialog>
  );
}

/** Schedule a delivery or customer pickup for the items not delivered yet. */
function ScheduleDialog({
  invoice: i,
  onClose,
  onDone,
}: {
  invoice: InvoiceDetail;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const people = useDeliveryPeople(true);
  const open = i.lines.flatMap((l) =>
    l.components
      .map((c) => ({
        ...c,
        line: l,
        left: c.quantity - c.deliveredQty - c.returnedQty - c.cancelledQty,
      }))
      .filter((c) => c.left > 0),
  );
  const [type, setType] = useState<'DELIVERY' | 'PICKUP'>(
    i.lines.some((l) => l.fulfilment === 'DELIVERY') ? 'DELIVERY' : 'PICKUP',
  );
  const [date, setDate] = useState('');
  const [windowStart, setWindowStart] = useState('');
  const [windowEnd, setWindowEnd] = useState('');
  const [addressId, setAddressId] = useState(
    i.customer.addresses.find((a) => a.isDefault)?.id ?? '',
  );
  const [personId, setPersonId] = useState('');
  const [pay, setPay] = useState('');
  const [instructions, setInstructions] = useState('');
  const [chosen, setChosen] = useState<Record<string, boolean>>(
    Object.fromEntries(open.map((c) => [c.id, true])),
  );
  const [error, setError] = useState<string | null>(null);
  // The times count only with a date (owner, 2026-12-09).
  const withTimes = type === 'DELIVERY' && !!date;
  const save = async () => {
    setError(null);
    const badTimes = withTimes ? timeWindowProblem(windowStart, windowEnd) : null;
    if (badTimes) return setError(badTimes);
    try {
      await api(`/invoices/${i.id}/deliveries`, {
        method: 'POST',
        body: {
          type,
          date: date || null,
          windowStart: withTimes && windowStart ? windowStart : null,
          windowEnd: withTimes && windowEnd ? windowEnd : null,
          addressId: type === 'DELIVERY' ? addressId || null : null,
          instructions: instructions || null,
          deliveryPersonId: type === 'DELIVERY' ? personId || null : null,
          driverPay: type === 'DELIVERY' && pay ? pay : null,
          items: open
            .filter((c) => chosen[c.id])
            .map((c) => ({ componentId: c.id, quantity: c.left })),
        },
      });
      await onDone();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Dialog title={`Schedule — invoice #${i.number}`} onClose={onClose} wide>
      <div className="choice-group" role="group" aria-label="Delivery or pickup">
        <button
          type="button"
          className="choice"
          aria-pressed={type === 'DELIVERY'}
          onClick={() => setType('DELIVERY')}
        >
          Delivery
        </button>
        <button
          type="button"
          className="choice"
          aria-pressed={type === 'PICKUP'}
          onClick={() => setType('PICKUP')}
        >
          Customer pickup
        </button>
      </div>
      <div className="stack">
        {open.map((c) => (
          <label key={c.id} className="checkbox">
            <input
              type="checkbox"
              checked={!!chosen[c.id]}
              onChange={(e) => setChosen({ ...chosen, [c.id]: e.target.checked })}
            />
            {c.line.kind === 'SET' ? `${c.line.description} — ${c.pieceName}` : c.line.description}{' '}
            — {c.colour} ({c.left})
          </label>
        ))}
      </div>
      <div className="form-grid">
        <DeliveryWhenFields
          idPrefix="sch"
          dateLabel="Date"
          date={date}
          onDate={setDate}
          from={windowStart}
          to={windowEnd}
          onTimes={(f, t) => {
            setWindowStart(f);
            setWindowEnd(t);
          }}
          showTimes={type === 'DELIVERY'}
        />
        {type === 'DELIVERY' && (
          <>
            <div className="field form-grid__full">
              <label htmlFor="sch-address">Address</label>
              <select
                id="sch-address"
                className="input"
                value={addressId}
                onChange={(e) => setAddressId(e.target.value)}
              >
                {i.customer.addresses.length === 0 && (
                  <option value="">No address — add it in Customers first</option>
                )}
                {i.customer.addresses.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.text}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="sch-person">Delivered by</label>
              <select
                id="sch-person"
                className="input"
                value={personId}
                onChange={(e) => {
                  setPersonId(e.target.value);
                  setPay(people.data?.find((x) => x.id === e.target.value)?.defaultPay ?? '');
                }}
              >
                <option value="">Not assigned yet</option>
                <DeliveryPeopleOptions people={people.data ?? []} />
              </select>
            </div>
            <div className="field">
              <label htmlFor="sch-pay">Pay to driver</label>
              <input
                id="sch-pay"
                className="input"
                inputMode="decimal"
                value={pay}
                onChange={(e) => setPay(amountText(e.target.value))}
              />
            </div>
          </>
        )}
        <div className="field form-grid__full">
          <label htmlFor="sch-notes">Instructions</label>
          <input
            id="sch-notes"
            className="input"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="e.g. Call 30 minutes before arrival"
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
        <button type="button" className="btn btn--primary" onClick={() => void save()}>
          Schedule
        </button>
      </div>
    </Dialog>
  );
}

/** The refund of a cancelled order, line by line, as shown before confirming. */
export function cancelSplitLines(split: CancelSplit, paid: string, allCredit: boolean): string[] {
  if (allCredit) return [`${formatMoney(paid)} to store credit`];
  return [
    ...split.refunds.map(
      (r) =>
        `${formatMoney(r.refund)} back by ${r.method === 'ETRANSFER' ? 'e-Transfer' : r.label.toLowerCase()}` +
        (money(r.cashRounding).isZero() ? '' : ` (${formatMoney(r.paid)} paid, rounded to 5¢)`),
    ),
    ...(money(split.storeCredit).greaterThan(0)
      ? [`${formatMoney(split.storeCredit)} to store credit`]
      : []),
  ];
}

/** Cancel order (docs/screens/CancelOrder.dc.html). */
function CancelDialog({
  invoice: i,
  onClose,
  onDone,
}: {
  invoice: InvoiceDetail;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  // The money paid goes back the way it was paid (calculations §21); all of it to store credit is
  // the Owner's choice. A finance sale: Owner's PIN only, always all to store credit.
  // The server works out the split and checks the same.
  const finance = i.payments.some((p) => p.methodCode === 'FINANCE' && p.status === 'CONFIRMED');
  const [allCredit, setAllCredit] = useState(false);
  const ownerOnly = finance || allCredit;
  const approvers = useApprovers(ownerOnly);
  const qc = useQueryClient();
  const [reason, setReason] = useState('Customer changed mind');
  const [approverId, setApproverId] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const paid = money(i.totals.amountPaid);
  const choose = (all: boolean) => {
    setAllCredit(all);
    setApproverId(''); // the list of approvers changes with the choice
    setPin('');
  };
  const submit = async () => {
    setError(null);
    try {
      await api(`/invoices/${i.id}/cancel`, {
        method: 'POST',
        body: {
          reason,
          advance: allCredit ? 'STORE_CREDIT' : 'REFUND',
          paidShown: i.totals.amountPaid,
          approverId: approverId || null,
          pin: pin || null,
        },
      });
      await onDone();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setPin('');
      // A payment may have changed meanwhile: show the split as it is now.
      await qc.invalidateQueries({ queryKey: ['invoice', i.id] });
    }
  };
  return (
    <Dialog title="Cancel this order?" onClose={onClose}>
      <p style={{ margin: 0 }}>
        #{i.number} · Not delivered yet · Order total {formatMoney(i.totals.total)} · Advance paid{' '}
        {formatMoney(i.totals.amountPaid)}
      </p>
      <div className="field">
        <label htmlFor="cancel-reason">Reason</label>
        <select
          id="cancel-reason"
          className="input"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        >
          {['Customer changed mind', 'Item not available', 'Price disagreement', 'Other'].map(
            (r) => (
              <option key={r}>{r}</option>
            ),
          )}
        </select>
      </div>
      {finance && (
        <p className="alert alert--danger" data-testid="cancel-finance">
          Finance sale — only the Owner (with PIN) can cancel it, and all the money paid goes to the
          customer&apos;s store credit.
        </p>
      )}
      {paid.greaterThan(0) && i.cancelRefund && (
        <>
          <span className="label strong">
            What happens to the {formatMoney(i.totals.amountPaid)} advance?
          </span>
          {i.cancelRefund.refunds.length > 0 && (
            <div className="choice-group" role="group" aria-label="Advance">
              <button
                type="button"
                className="choice"
                aria-pressed={!allCredit}
                onClick={() => choose(false)}
              >
                Back the way it was paid
                <span className="muted small block">The rest goes to store credit</span>
              </button>
              <button
                type="button"
                className="choice"
                aria-pressed={allCredit}
                onClick={() => choose(true)}
              >
                All to store credit
                <span className="muted small block">Owner only (PIN)</span>
              </button>
            </div>
          )}
          <ul style={{ margin: 0 }} data-testid="cancel-split" aria-label="Refund">
            {cancelSplitLines(i.cancelRefund, i.totals.amountPaid, allCredit).map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </>
      )}
      <div className="form-grid">
        <div className="field">
          <label htmlFor="cancel-approver">
            {ownerOnly ? 'Approved by (Owner only)' : 'Approved by'}
          </label>
          <select
            id="cancel-approver"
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
          <label htmlFor="cancel-pin">Manager / Owner PIN</label>
          <input
            id="cancel-pin"
            className="input"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          />
        </div>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Reserved stock goes back to Available. A credit note cancels the invoice — nothing is
        deleted.
      </p>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onClose}>
          Keep order
        </button>
        <button type="button" className="btn btn--danger" onClick={() => void submit()}>
          Cancel order
        </button>
      </div>
    </Dialog>
  );
}
