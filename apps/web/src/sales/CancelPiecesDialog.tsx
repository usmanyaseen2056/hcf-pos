/**
 * "Cancel some pieces" (client 2026-12-28, calculations §22): pieces of an invoice not delivered or
 * picked up yet are cancelled on a credit note; the rest of the order stays, with the same number.
 * The server works out the credit and where the money goes, and checks every rule again.
 */
import { formatMoney, money } from '@hcf/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '../api/client';
import { Dialog } from '../components/Dialog';
import {
  useApprovers,
  type CancelPiecesOptions,
  type CancelPiecesPreview,
  type InvoiceDetail,
} from './api';

export const CANCEL_PIECES_REASONS = [
  'Customer changed mind',
  'Item not available',
  'Price disagreement',
  'Other',
] as const;

/**
 * The items table's "Delivered" cell (owner 2026-12-30): cancelled units say "Cancelled", never
 * "Yes". Every unit cancelled → "Cancelled"; the rest delivered → "Yes · 1 cancelled".
 */
export function deliveredText(
  components: { quantity: number; deliveredQty: number; cancelledQty: number }[],
  invoiceCancelled: boolean,
): string {
  if (components.every((c) => c.cancelledQty >= c.quantity)) return 'Cancelled';
  const done = components.every((c) => c.deliveredQty + c.cancelledQty >= c.quantity);
  const cancelled = components.some((c) => c.cancelledQty > 0);
  if (done) {
    if (!cancelled) return 'Yes';
    return components.length === 1
      ? `Yes · ${components[0]!.cancelledQty} cancelled`
      : 'Yes · some pieces cancelled';
  }
  if (components.some((c) => c.deliveredQty > 0)) return 'Partly';
  return invoiceCancelled ? '—' : 'Not yet';
}

/** "1 cancelled" / "Chair: 1 cancelled" under an invoice line. */
export function cancelledText(l: InvoiceDetail['lines'][number]): string {
  const done = l.components.filter((c) => c.cancelledQty > 0);
  if (l.kind !== 'SET') return `${done[0]?.cancelledQty ?? 0} cancelled`;
  return done.map((c) => `${c.pieceName}: ${c.cancelledQty} cancelled`).join(' · ');
}

/** How a credit note's reason reads on the invoice page. */
export function creditReason(reason: string): string {
  if (reason === 'PIECES_CANCELLED') return 'pieces cancelled';
  if (reason === 'ORDER_EDITED') return 'order changed';
  return reason.toLowerCase();
}

/** What happens to the credit, line by line, as shown before confirming. */
export function cancelPiecesLines(p: CancelPiecesPreview): string[] {
  return [
    ...(money(p.toBalance).greaterThan(0)
      ? [`${formatMoney(p.toBalance)} off the balance still owed`]
      : []),
    ...p.refunds.map(
      (r) =>
        `${formatMoney(r.refund)} back by ${r.method === 'ETRANSFER' ? 'e-Transfer' : r.label.toLowerCase()}` +
        (money(r.cashRounding).isZero() ? '' : ` (${formatMoney(r.amount)}, rounded to 5¢)`),
    ),
    ...(money(p.storeCredit).greaterThan(0)
      ? [`${formatMoney(p.storeCredit)} to store credit`]
      : []),
    `New amount due: ${formatMoney(p.newBalance)}`,
  ];
}

/**
 * The pieces listed: those that can be cancelled, and those out for delivery (greyed, with why);
 * delivered or already cancelled pieces are not listed.
 */
export function shownPieces(pieces: CancelPiecesOptions['pieces']) {
  return pieces.filter((x) => x.cancellable > 0 || x.outForDelivery > 0);
}

export function CancelPiecesDialog({
  invoice: i,
  onClose,
  onDone,
}: {
  invoice: InvoiceDetail;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const options = useQuery({
    queryKey: ['cancel-pieces', i.id],
    queryFn: () => api<CancelPiecesOptions>(`/invoices/${i.id}/cancel-pieces`),
  });
  const [qty, setQty] = useState<Record<string, number>>({});
  const [refundDelivery, setRefundDelivery] = useState(false);
  const [allToStoreCredit, setAllToStoreCredit] = useState(false);
  const [reason, setReason] = useState<string>(CANCEL_PIECES_REASONS[0]);
  const [note, setNote] = useState('');
  const [approverId, setApproverId] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const items = Object.entries(qty)
    .filter(([, n]) => n > 0)
    .map(([componentId, quantity]) => ({ componentId, quantity }));
  const preview = useQuery({
    queryKey: ['cancel-pieces-preview', i.id, items, refundDelivery, allToStoreCredit],
    enabled: items.length > 0,
    retry: false,
    queryFn: () =>
      api<CancelPiecesPreview>(`/invoices/${i.id}/cancel-pieces/preview`, {
        method: 'POST',
        body: { items, refundDelivery, allToStoreCredit },
      }),
  });
  const p = items.length ? preview.data : undefined;
  const finance = options.data?.financeSale ?? false;
  const ownerOnly = finance || refundDelivery || allToStoreCredit;
  const approvers = useApprovers(ownerOnly);
  const resetApprover = () => {
    setApproverId('');
    setPin('');
  };

  const submit = async () => {
    setError(null);
    if (!items.length) return setError('Choose how many of a piece to cancel.');
    if (!p) return setError('Wait for the credit to be worked out.');
    setSaving(true);
    try {
      await api(`/invoices/${i.id}/cancel-pieces`, {
        method: 'POST',
        body: {
          items,
          refundDelivery,
          allToStoreCredit,
          reason,
          note: note || null,
          totalShown: p.total,
          approverId: approverId || null,
          pin: pin || null,
        },
      });
      await onDone();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setPin('');
    } finally {
      setSaving(false);
    }
  };

  const pieces = shownPieces(options.data?.pieces ?? []);
  return (
    <Dialog title="Cancel some pieces" onClose={onClose}>
      <p style={{ margin: 0 }}>
        #{i.number} · Only pieces not delivered or picked up yet. The rest of the order stays as it
        is, with the same invoice number.
      </p>
      {options.isLoading && <p className="muted">Loading…</p>}
      {options.error && <p className="alert alert--danger">{errorMessage(options.error)}</p>}
      {pieces.length > 0 && (
        <table className="table" aria-label="Pieces to cancel">
          <thead>
            <tr>
              <th>Piece</th>
              <th className="num">Can cancel</th>
              <th className="num">Cancel</th>
            </tr>
          </thead>
          <tbody>
            {pieces.map((x) => (
              <tr
                key={x.componentId}
                className={x.cancellable > 0 ? undefined : 'muted'}
                aria-disabled={x.cancellable > 0 ? undefined : true}
              >
                <td>
                  <span className="strong">{x.description}</span>
                  <span className="muted small block">
                    {x.colour} · {x.code}
                  </span>
                  {x.cancellable > 0 &&
                    x.onDelivery.map((d) => (
                      <span key={d} className="small block" data-testid="cp-on-delivery">
                        {d}
                      </span>
                    ))}
                  {x.outForDelivery > 0 && (
                    <span className="cart-row__warn small block" data-testid="cp-out-for-delivery">
                      {x.cancellable > 0
                        ? `${x.outForDelivery} out for delivery — finish or fail the delivery first`
                        : 'Out for delivery — finish or fail the delivery first'}
                    </span>
                  )}
                  {x.purchaseOrder && (
                    <span className="cart-row__warn small block">
                      Ordered from the supplier on {x.purchaseOrder}: the purchase order is not
                      changed.
                    </span>
                  )}
                </td>
                <td className="num">{x.cancellable}</td>
                <td className="num">
                  {x.cancellable > 0 && (
                    <select
                      className="input qty-input"
                      aria-label={`Cancel ${x.description}`}
                      value={qty[x.componentId] ?? 0}
                      onChange={(e) => {
                        setQty((q) => ({ ...q, [x.componentId]: Number(e.target.value) }));
                        setRefundDelivery(false);
                      }}
                    >
                      {Array.from({ length: x.cancellable + 1 }, (_, n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {finance && (
        <p className="alert alert--danger" data-testid="cancel-pieces-finance">
          Finance sale — only the Owner (with PIN) can cancel pieces, and the money goes to the
          customer&apos;s store credit.
        </p>
      )}
      {items.length > 0 && preview.error && (
        <p className="alert alert--danger" role="alert">
          {errorMessage(preview.error)}
        </p>
      )}
      {p && (
        <div className="stack" data-testid="cancel-pieces-preview">
          <p style={{ margin: 0 }}>
            Credit note: {formatMoney(p.subtotal)} + GST {formatMoney(p.taxTotal)} ={' '}
            <span className="strong">{formatMoney(p.total)}</span>
            {money(p.deliveryRefund).greaterThan(0) &&
              ` (delivery ${formatMoney(p.deliveryRefund)} included)`}
          </p>
          {p.deliveryOffered && (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={refundDelivery}
                onChange={(e) => {
                  setRefundDelivery(e.target.checked);
                  resetApprover();
                }}
              />
              No piece is left to deliver: credit the delivery charge too (Owner only)
            </label>
          )}
          {!finance && p.refunds.length > 0 && (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={allToStoreCredit}
                onChange={(e) => {
                  setAllToStoreCredit(e.target.checked);
                  resetApprover();
                }}
              />
              All to store credit instead (Owner only)
            </label>
          )}
          <ul style={{ margin: 0 }} aria-label="Where the credit goes">
            {cancelPiecesLines(p).map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="form-grid">
        <div className="field">
          <label htmlFor="cp-reason">Reason</label>
          <select
            id="cp-reason"
            className="input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          >
            {CANCEL_PIECES_REASONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="cp-note">Note (optional)</label>
          <input
            id="cp-note"
            className="input"
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="cp-approver">
            {ownerOnly ? 'Approved by (Owner only)' : 'Approved by'}
          </label>
          <select
            id="cp-approver"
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
          <label htmlFor="cp-pin">Manager / Owner PIN</label>
          <input
            id="cp-pin"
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
        Reserved stock for these pieces goes back to Available. A credit note is made — the invoice
        and its number stay; nothing is deleted.
      </p>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onClose}>
          Keep pieces
        </button>
        <button
          type="button"
          className="btn btn--danger"
          disabled={saving || !p}
          onClick={() => void submit()}
        >
          Cancel these pieces
        </button>
      </div>
    </Dialog>
  );
}
