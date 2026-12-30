/**
 * "Edit order" (client decision 2026-12-30, calculations §25): the POS cart loaded with the
 * invoice's pieces not delivered yet. Saving revises the SAME invoice in place — same number,
 * totals worked out again with GST once — and keeps the earlier version (printable as
 * "Superseded"). Money back goes off the payments (§22/§23 order); more to pay is a balance due.
 * The server works everything out and checks every rule again.
 */
import { formatMoney, money } from '@hcf/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../api/client';
import { Dialog } from '../components/Dialog';
import { formatDateTime } from '../time';
import type { CartLine } from './api';
import {
  useApprovers,
  type EditOrderOptions,
  type EditOrderPreview,
  type EditOrderSaved,
  type OrderHistory,
} from './api';

export const EDIT_ORDER_REASONS = [
  'Customer changed the order',
  'Item not available',
  'Price or discount change',
  'Other',
] as const;

export type Discount = { type: 'PERCENT' | 'AMOUNT'; value: string } | null;
type OrderLine = EditOrderOptions['lines'][number];
type Piece = OrderLine['pieces'][number];

/** The edit so far: units kept per piece, and new discounts per single-item line. */
export interface OrderChanges {
  keeps: Record<string, number>;
  discounts: Record<string, Discount>;
}
export const NO_CHANGES: OrderChanges = { keeps: {}, discounts: {} };

const sameDiscount = (a: Discount, b: Discount) =>
  (!a && !b) || (!!a && !!b && a.type === b.type && money(a.value).equals(b.value));

export const discountLabel = (d: Discount) =>
  !d
    ? 'No discount'
    : d.type === 'PERCENT'
      ? `${money(d.value).toString()}% off`
      : `${formatMoney(d.value)} off`;

/** Units of a piece the customer keeps of those still to come (default: all of them). */
export const keptOf = (c: OrderChanges, p: Piece) => c.keeps[p.componentId] ?? p.open;

/** What the server needs: only the pieces and discounts that changed. */
export function editOrderBody(
  options: EditOrderOptions,
  c: OrderChanges,
  lines: CartLine[],
  allToStoreCredit = false,
) {
  const pieces = options.lines.flatMap((l) =>
    l.pieces
      .filter((p) => c.keeps[p.componentId] !== undefined && c.keeps[p.componentId] !== p.open)
      .map((p) => ({ componentId: p.componentId, keep: c.keeps[p.componentId]! })),
  );
  const discounts = options.lines
    .filter((l) => l.lineId in c.discounts && !sameDiscount(c.discounts[l.lineId]!, l.discount))
    .map((l) => ({ lineId: l.lineId, discount: c.discounts[l.lineId]! }));
  return { pieces, discounts, lines, deliveryCharge: '0', allToStoreCredit };
}

export const hasChanges = (body: ReturnType<typeof editOrderBody>) =>
  body.pieces.length > 0 || body.discounts.length > 0 || body.lines.length > 0;

/** Where the money goes, line by line, as shown before saving (§25). */
export function editOrderMoneyLines(p: EditOrderPreview): string[] {
  const d = money(p.difference);
  const out = [
    `Invoice total: ${formatMoney(p.before.total)} → ${formatMoney(p.after.total)} (${d.isNegative() ? '−' : '+'}${formatMoney(d.abs().toFixed(2))})`,
    `New total: ${formatMoney(p.after.subtotal)} + GST ${formatMoney(p.after.taxTotal)} = ${formatMoney(p.after.total)}`,
    `Already paid: ${formatMoney(p.paid)}`,
  ];
  if (money(p.toPay).greaterThan(0))
    out.push(`  ${formatMoney(p.toPay)} still to pay on this invoice`);
  for (const r of p.refunds)
    out.push(
      `  ${formatMoney(r.refund)} back by ${r.label}${money(r.cashRounding).isZero() ? '' : ` (cash rounding ${formatMoney(r.cashRounding)})`}`,
    );
  if (money(p.storeCredit).greaterThan(0))
    out.push(`  ${formatMoney(p.storeCredit)} to the customer's store credit`);
  return out;
}

/** The headline: what the customer pays, or gets back. */
export function editOrderHeadline(p: EditOrderPreview): string {
  if (money(p.toPay).greaterThan(0)) return `Customer pays ${formatMoney(p.toPay)}`;
  if (money(p.back).greaterThan(0)) return `Back to the customer ${formatMoney(p.back)}`;
  return 'Nothing to pay, nothing back';
}

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
}) {
  return (
    <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }} role="group" aria-label={label}>
      <button
        type="button"
        className="cart-row__step"
        aria-label={`Fewer ${label}`}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        −
      </button>
      <span className="strong" data-testid="eo-keep">
        {value}
      </span>
      <button
        type="button"
        className="cart-row__step"
        aria-label={`More ${label}`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        +
      </button>
    </span>
  );
}

/** The order's pieces at the top of the cart: change how many, or a single item's discount. */
export function OrderPieces({
  options,
  changes,
  onKeep,
  onDiscount,
}: {
  options: EditOrderOptions;
  changes: OrderChanges;
  onKeep: (componentId: string, keep: number) => void;
  onDiscount: (line: OrderLine) => void;
}) {
  return (
    <div className="stack" data-testid="order-pieces" style={{ gap: 6 }}>
      <p className="label" style={{ margin: 0 }}>
        On this order (invoice{options.invoices.length > 1 ? 's' : ''}{' '}
        {options.invoices.map((i) => `#${i.number}`).join(', ')})
      </p>
      {options.lines.map((l) => {
        const name = `${l.description}${l.colour ? ` — ${l.colour}` : ''}`;
        const discount = l.lineId in changes.discounts ? changes.discounts[l.lineId]! : l.discount;
        const changed =
          l.pieces.some((p) => keptOf(changes, p) !== p.open) ||
          (l.lineId in changes.discounts &&
            !sameDiscount(changes.discounts[l.lineId]!, l.discount));
        return (
          <div
            key={l.lineId}
            className={`order-piece${l.editable ? '' : ' muted'}${changed ? ' order-piece--changed' : ''}`}
            aria-disabled={l.editable ? undefined : true}
            data-testid="order-line"
          >
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
              <span>
                <span className="strong">{name}</span>
                <span className="muted small"> · invoice #{l.invoiceNumber}</span>
              </span>
              {l.kind === 'ITEM' && l.editable && (
                <Stepper
                  label={name}
                  value={keptOf(changes, l.pieces[0]!)}
                  min={0}
                  max={l.pieces[0]!.open + 50}
                  onChange={(n) => onKeep(l.pieces[0]!.componentId, n)}
                />
              )}
            </div>
            {l.kind === 'ITEM' && (
              <span className="small block muted">
                {formatMoney(l.unitPrice)} each · {discountLabel(discount)}
                {l.editable && (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="btn btn--small"
                      data-testid="eo-discount"
                      onClick={() => onDiscount(l)}
                    >
                      Discount
                    </button>
                  </>
                )}
              </span>
            )}
            {l.kind === 'SET' &&
              l.editable &&
              l.pieces.map((p) => (
                <div
                  key={p.componentId}
                  className="row small"
                  style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}
                >
                  <span>
                    {p.pieceName}
                    {p.open < p.quantity - p.cancelledQty ? (
                      <span className="muted">
                        {' '}
                        ({p.quantity - p.cancelledQty - p.open} locked)
                      </span>
                    ) : null}
                  </span>
                  {p.open > 0 && (
                    <Stepper
                      label={`${l.description} — ${p.pieceName}`}
                      value={keptOf(changes, p)}
                      min={0}
                      max={p.open}
                      onChange={(n) => onKeep(p.componentId, n)}
                    />
                  )}
                </div>
              ))}
            {l.pieces.some((p) => p.deliveredQty > 0) && l.editable && (
              <span className="small block muted">
                {l.pieces.reduce((t, p) => t + p.deliveredQty, 0)} already delivered or picked up
                (locked)
              </span>
            )}
            {l.editable &&
              l.pieces
                .flatMap((p) => p.onDelivery)
                .map((d) => (
                  <span key={d} className="small block muted">
                    {d}
                  </span>
                ))}
            {l.locked && (
              <span className="small block" data-testid="eo-locked">
                🔒 {l.locked}
              </span>
            )}
          </div>
        );
      })}
      {options.newItemsDelivery && (
        <p className="small muted" style={{ margin: 0 }}>
          {options.newItemsDelivery}
        </p>
      )}
    </div>
  );
}

/** Review the changes, then save with the PIN of someone with "Edit order". */
export function EditOrderReview({
  invoiceId,
  body,
  onClose,
  onSaved,
}: {
  invoiceId: string;
  body: Omit<ReturnType<typeof editOrderBody>, 'allToStoreCredit'>;
  onClose: () => void;
  onSaved: (r: EditOrderSaved) => void | Promise<void>;
}) {
  const [allToStoreCredit, setAllToStoreCredit] = useState(false);
  const [reason, setReason] = useState<string>(EDIT_ORDER_REASONS[0]);
  const [note, setNote] = useState('');
  const [approverId, setApproverId] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const full = { ...body, allToStoreCredit };
  const preview = useQuery({
    queryKey: ['edit-order-preview', invoiceId, full],
    retry: false,
    queryFn: () =>
      api<EditOrderPreview>(`/invoices/${invoiceId}/edit-order/preview`, {
        method: 'POST',
        body: full,
      }),
  });
  const p = preview.data;
  const ownerOnly = !!p?.financeSale || (allToStoreCredit && !!p?.ownerChoiceMatters);
  const approvers = useApprovers(ownerOnly, 'EDIT_ORDER');

  const save = async () => {
    setError(null);
    if (!p) return;
    setSaving(true);
    try {
      const r = await api<EditOrderSaved>(`/invoices/${invoiceId}/edit-order`, {
        method: 'POST',
        body: {
          ...full,
          reason,
          note: note || null,
          shown: { toPay: p.toPay, back: p.back },
          approverId: approverId || null,
          pin: pin || null,
        },
      });
      await onSaved(r);
    } catch (e) {
      setError(errorMessage(e));
      setPin('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog title="Save the order changes" onClose={onClose} wide>
      {preview.isLoading && <p className="muted">Working it out…</p>}
      {preview.error && (
        <p className="alert alert--danger" role="alert">
          {errorMessage(preview.error)}
        </p>
      )}
      {p && (
        <div className="stack" data-testid="edit-order-preview">
          <p className="strong" style={{ margin: 0, fontSize: '1.15em' }} data-testid="eo-headline">
            {editOrderHeadline(p)}
          </p>
          <div>
            <p className="label" style={{ margin: 0 }}>
              What changes
            </p>
            <ul style={{ margin: 0 }}>
              {p.changes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </div>
          <div>
            <p className="label" style={{ margin: 0 }}>
              The invoice after the change (revision {p.revisionNo})
            </p>
            <table className="table small" data-testid="eo-lines">
              <tbody>
                {p.lines.map((l, k) => (
                  <tr key={k}>
                    <td>
                      {l.quantity} × {l.description}
                      {l.detail && <span className="muted"> · {l.detail}</span>}{' '}
                      {l.status !== 'same' && (
                        <span className={`pill ${l.status === 'new' ? 'pill--ok' : 'pill--info'}`}>
                          {l.status}
                        </span>
                      )}
                    </td>
                    <td className="num">{formatMoney(l.lineTotal)}</td>
                  </tr>
                ))}
                {p.removed.map((l, k) => (
                  <tr key={`r${k}`} className="muted">
                    <td>
                      <s>
                        {l.quantity} × {l.description}
                      </s>{' '}
                      <span className="pill pill--muted">taken off</span>
                    </td>
                    <td className="num">
                      <s>{formatMoney(l.lineTotal)}</s>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <p className="label" style={{ margin: 0 }}>
              Money
            </p>
            <ul style={{ margin: 0 }} aria-label="Where the money goes" data-testid="eo-money">
              {editOrderMoneyLines(p).map((l) => (
                <li key={l} style={l.startsWith('  ') ? { marginLeft: 16 } : undefined}>
                  {l.trim()}
                </li>
              ))}
            </ul>
          </div>
          {p.problems.map((x) => (
            <p key={x} className="alert alert--danger small" role="alert">
              {x}
            </p>
          ))}
          {p.needsApproval && (
            <p className="alert alert--warn small">
              A new price or discount needs approval: the PIN below must be of someone who can
              approve discounts{p.ownerApprovalOnly ? ' (the Owner)' : ''}.
            </p>
          )}
          {p.financeSale && (
            <p className="alert alert--danger" data-testid="edit-order-finance">
              Finance sale — only the Owner (with PIN) can edit this order, and any money back goes
              to the customer&apos;s store credit.
            </p>
          )}
          {!p.financeSale && p.ownerChoiceMatters && (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={allToStoreCredit}
                onChange={(e) => {
                  setAllToStoreCredit(e.target.checked);
                  setApproverId('');
                  setPin('');
                }}
              />
              All money back to store credit instead (Owner only)
            </label>
          )}
          <p className="muted small" style={{ margin: 0 }}>
            The invoice keeps its number and becomes revision {p.revisionNo}. The earlier version is
            kept and can still be opened and printed (marked Superseded). Nothing is deleted.
          </p>
        </div>
      )}
      <div className="form-grid">
        <div className="field">
          <label htmlFor="eo-reason">Reason</label>
          <select
            id="eo-reason"
            className="input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          >
            {EDIT_ORDER_REASONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="eo-note">Note (optional)</label>
          <input
            id="eo-note"
            className="input"
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="eo-approver">
            {ownerOnly ? 'Approved by (Owner only)' : 'Approved by (Manager / Owner)'}
          </label>
          <select
            id="eo-approver"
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
          <label htmlFor="eo-pin">PIN</label>
          <input
            id="eo-pin"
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
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onClose}>
          Back to the order
        </button>
        <button
          type="button"
          className="btn btn--primary"
          data-testid="edit-order-save"
          disabled={saving || !p || p.problems.length > 0}
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </Dialog>
  );
}

/** Every invoice of an edited order shows the whole story (owner 2026-12-29). */
export function OrderHistoryBox({ history }: { history: OrderHistory }) {
  return (
    <section className="card" data-testid="order-history">
      <h3 className="card__title">
        Order history <span className="pill pill--info">edited ×{history.editedTimes}</span>
      </h3>
      <ol className="stack" style={{ margin: 0, paddingLeft: 20, gap: 6 }}>
        {history.entries.map((e, k) => (
          <li key={k} data-testid="order-history-entry">
            <span className="strong">
              {e.number !== null && e.invoiceId ? (
                e.current ? (
                  `Invoice #${e.number}`
                ) : (
                  <Link to={`/sales/invoices/${e.invoiceId}`}>Invoice #{e.number}</Link>
                )
              ) : (
                'Pieces taken off (no new invoice)'
              )}
            </span>
            <span className="muted small"> · {formatDateTime(new Date(e.at))}</span>
            {e.total !== null && <span className="small"> · {formatMoney(e.total)}</span>}
            {e.latest && <span className="pill pill--ok"> latest</span>}
            {e.current && <span className="pill pill--muted"> this invoice</span>}
            <span className="small block">{e.changes.join(' · ')}</span>
            {e.creditNotes.length > 0 && (
              <span className="small block muted">Credit notes: {e.creditNotes.join(', ')}</span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
