/**
 * "Edit order" (client decision 2026-12-30, calculations §25): the POS cart loaded with the
 * invoice's pieces not delivered yet. Saving revises the SAME invoice in place — same number,
 * totals worked out again with GST once — and keeps the earlier version (printable as
 * "Superseded"). Money back goes off the payments (§22/§23 order); more to pay is a balance due.
 * The server works everything out and checks every rule again.
 */
import { chosenRevisionRefund, formatMoney, money, type RevisionRefundMethod } from '@hcf/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../api/client';
import { Dialog } from '../components/Dialog';
import { formatDateTime } from '../time';
import { amountText, moneyProblem } from '../numbers';
import type { CartLine } from './api';
import {
  openPdf,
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
  if (money(p.back).greaterThan(0)) return `Back to customer ${formatMoney(p.back)}`;
  return 'No change';
}

/** −qty+ in the Qty column (client 2026-12-30: like the POS cart). */
export function MiniStepper({
  label,
  value,
  min,
  max,
  onChange,
  before,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
  /** The quantity before the edit, struck through when it changed. */
  before?: number;
}) {
  return (
    <span className="eo-qty" role="group" aria-label={label}>
      <button
        type="button"
        className="eo-qty__step"
        aria-label={`Fewer ${label}`}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        −
      </button>
      <span className="eo-qty__n">
        {before !== undefined && before !== value && (
          <s className="eo-qty__old" data-testid="eo-old-qty">
            {before}
          </s>
        )}
        <span data-testid="eo-keep">{value}</span>
      </span>
      <button
        type="button"
        className="eo-qty__step"
        aria-label={`More ${label}`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        +
      </button>
    </span>
  );
}

/** Units of a line on the order now: locked units (delivered …) + those kept of the rest. */
export function lineUnits(c: OrderChanges, l: OrderLine): { before: number; now: number } {
  if (l.kind === 'ITEM') {
    const p = l.pieces[0]!;
    const fixed = p.quantity - p.cancelledQty - p.open;
    return { before: p.quantity - p.cancelledQty, now: fixed + keptOf(c, p) };
  }
  if (l.kind === 'SET') {
    const left = l.pieces.some((p) => p.quantity - p.cancelledQty - p.open + keptOf(c, p) > 0);
    return { before: l.quantity, now: left ? l.quantity : 0 };
  }
  return { before: l.quantity, now: l.quantity };
}

/** The item count badge: every item on the order after the edit (client 2026-12-30). */
export function orderItemCount(options: EditOrderOptions, c: OrderChanges, newUnits: number) {
  return options.lines.reduce((t, l) => t + lineUnits(c, l).now, 0) + newUnits;
}

/**
 * The order's lines at the top of the cart, as POS cart rows (client 2026-12-30):
 * description | −qty+ | price | amount. Tap a line for its Discount (and set pieces).
 */
export function OrderPieces({
  options,
  changes,
  amounts,
  selected,
  onSelect,
  onKeep,
  onDiscount,
}: {
  options: EditOrderOptions;
  changes: OrderChanges;
  /** Line amounts after the change (live preview), by line id; null while working it out. */
  amounts: Record<string, string> | null;
  selected: string | null;
  onSelect: (lineId: string | null) => void;
  onKeep: (componentId: string, keep: number) => void;
  onDiscount: (line: OrderLine) => void;
}) {
  return (
    <div data-testid="order-pieces">
      {options.lines.map((l) => {
        const name = `${l.description}${l.colour ? ` — ${l.colour}` : ''}`;
        const discount = l.lineId in changes.discounts ? changes.discounts[l.lineId]! : l.discount;
        const units = lineUnits(changes, l);
        const removed = units.now === 0;
        const isSelected = selected === l.lineId;
        const amount = removed ? null : (amounts?.[l.lineId] ?? l.lineTotal);
        const piece = l.pieces[0]!;
        const fixed = piece.quantity - piece.cancelledQty - piece.open;
        return (
          <div
            key={l.lineId}
            role="group"
            aria-label={`Line ${name}`}
            className={`cart-row${isSelected ? ' cart-row--selected' : ''}${l.editable ? '' : ' cart-row--locked'}${removed ? ' cart-row--removed' : ''}`}
            data-testid="order-line"
          >
            <div className="sale-cart__grid cart-row__main">
              <div className="cart-row__item">
                <button
                  type="button"
                  className="cart-row__name"
                  aria-pressed={isSelected}
                  title={name}
                  onClick={() => onSelect(isSelected ? null : l.lineId)}
                >
                  {removed ? <s>{name}</s> : name}
                  {!isSelected && discount && (
                    <span className="cart-row__inline"> · {discountLabel(discount)}</span>
                  )}
                  {l.locked && <span className="cart-row__inline"> 🔒</span>}
                </button>
              </div>
              {l.kind === 'ITEM' && l.editable ? (
                <MiniStepper
                  label={name}
                  value={units.now}
                  before={units.before}
                  min={fixed}
                  max={fixed + piece.open + 50}
                  onChange={(n) => onKeep(piece.componentId, n - fixed)}
                />
              ) : (
                <span className="cart-row__qty" aria-label={`Quantity ${name}`}>
                  {units.before !== units.now && <s className="eo-qty__old">{units.before}</s>}
                  {units.now}
                </span>
              )}
              <span className="sale-cart__r cart-row__price">{formatMoney(l.unitPrice)}</span>
              <span className="sale-cart__r cart-row__amount">
                {amount === null ? <s>{formatMoney(l.lineTotal)}</s> : formatMoney(amount)}
              </span>
              {l.kind === 'ITEM' && l.editable && !removed ? (
                <button
                  type="button"
                  className="cart-row__remove"
                  aria-label={`Remove line ${name}`}
                  onClick={() => onKeep(piece.componentId, 0)}
                >
                  ✕
                </button>
              ) : (
                <span />
              )}
            </div>
            {isSelected && (
              <div
                className="cart-row__actions"
                style={{ flexDirection: 'column', alignItems: 'stretch' }}
              >
                {l.kind === 'ITEM' && l.editable && (
                  <div className="row" style={{ gap: 8 }}>
                    <span className="small">{discountLabel(discount)}</span>
                    <button
                      type="button"
                      className="cart-row__action"
                      data-testid="eo-discount"
                      onClick={() => onDiscount(l)}
                    >
                      Discount
                    </button>
                  </div>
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
                        {p.open < p.quantity - p.cancelledQty
                          ? ` (${p.quantity - p.cancelledQty - p.open} locked)`
                          : ''}
                      </span>
                      {p.open > 0 && (
                        <MiniStepper
                          label={`${l.description} — ${p.pieceName}`}
                          value={keptOf(changes, p)}
                          before={p.open}
                          min={0}
                          max={p.open}
                          onChange={(n) => onKeep(p.componentId, n)}
                        />
                      )}
                    </div>
                  ))}
                {l.pieces.some((p) => p.deliveredQty > 0) && l.editable && (
                  <span className="small">
                    {l.pieces.reduce((t, p) => t + p.deliveredQty, 0)} already delivered or picked
                    up (locked)
                  </span>
                )}
                {l.editable &&
                  l.pieces
                    .flatMap((p) => p.onDelivery)
                    .map((d) => (
                      <span key={d} className="small">
                        {d}
                      </span>
                    ))}
                {l.locked && (
                  <span className="small" data-testid="eo-locked">
                    🔒 {l.locked}
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}
      {options.newItemsDelivery && (
        <p className="small muted" style={{ margin: '4px 12px' }}>
          {options.newItemsDelivery}
        </p>
      )}
    </div>
  );
}

/** The live summary under the cart (client 2026-12-30), like the POS totals. */
export function editOrderSummary(options: EditOrderOptions, p: EditOrderPreview | null) {
  const after = p
    ? { subtotal: p.after.subtotal, taxTotal: p.after.taxTotal, total: p.after.total }
    : { subtotal: options.subtotal, taxTotal: options.taxTotal, total: options.total };
  return {
    ...after,
    taxRatePct: options.taxRatePct,
    paid: options.paid,
    headline: p ? editOrderHeadline(p) : 'No change',
  };
}

export function EditOrderSummary({
  options,
  preview,
}: {
  options: EditOrderOptions;
  preview: EditOrderPreview | null;
}) {
  const s = editOrderSummary(options, preview);
  return (
    <div aria-label="Totals" className="sale-cart__totals" data-testid="eo-summary">
      <div className="sum-row">
        <span>Subtotal</span>
        <span data-testid="eo-subtotal">{formatMoney(s.subtotal)}</span>
      </div>
      <div className="sum-row">
        <span>GST {s.taxRatePct}%</span>
        <span data-testid="eo-gst">{formatMoney(s.taxTotal)}</span>
      </div>
      <div className="sum-row sale-cart__total">
        <span>New total</span>
        <span data-testid="eo-total">{formatMoney(s.total)}</span>
      </div>
      <div className="sum-row eo-summary__wide">
        <span>Already paid</span>
        <span data-testid="eo-paid">{formatMoney(s.paid)}</span>
      </div>
      <div className="sum-row eo-summary__wide eo-summary__pays">
        <span data-testid="eo-pays">{s.headline}</span>
      </div>
    </div>
  );
}

/** Review the changes, then save with the PIN of someone with "Edit order". */
export function EditOrderReview({
  invoiceId,
  invoiceNumber,
  customerName,
  body,
  onClose,
  onSaved,
}: {
  invoiceId: string;
  invoiceNumber: number;
  customerName: string;
  body: Omit<ReturnType<typeof editOrderBody>, 'allToStoreCredit'>;
  onClose: () => void;
  onSaved: (r: EditOrderSaved) => void | Promise<void>;
}) {
  // Money back is chosen on the Give refund screen (client 2026-12-30), not here.
  const allToStoreCredit = false;
  const [refunding, setRefunding] = useState(false);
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
  const ownerOnly = !!p?.financeSale;
  const approvers = useApprovers(ownerOnly, 'EDIT_ORDER');

  /** Saves the revision — with the refund chosen on the Give refund screen when money goes back. */
  const save = async (refund?: RefundChoice) => {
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
          approverId: refund?.owner?.approverId ?? (approverId || null),
          pin: refund?.owner?.pin ?? (pin || null),
          ...(refund ? { refunds: refund.rows } : {}),
        },
      });
      // The refund receipt to print (client 2026-12-30).
      if (money(r.back).greaterThan(0)) openPdf('refund', r.revisionId);
      await onSaved(r);
    } catch (e) {
      setError(errorMessage(e));
      if (!refund) setPin('');
    } finally {
      setSaving(false);
    }
  };
  const next = () => {
    setError(null);
    if (!p) return;
    if (!approverId || !pin) return setError('Choose who approves and enter the PIN.');
    // Money back: the Give refund screen first; nothing is saved until the refund is confirmed.
    if (money(p.back).greaterThan(0)) return setRefunding(true);
    void save();
  };

  if (refunding && p)
    return (
      <GiveRefund
        invoiceNumber={invoiceNumber}
        customerName={customerName}
        preview={p}
        saving={saving}
        error={error}
        onBack={() => {
          setError(null);
          setRefunding(false);
        }}
        onConfirm={(choice) => void save(choice)}
      />
    );

  return (
    <Dialog title="Save the invoice changes" onClose={onClose} wide>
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
          onClick={next}
        >
          {saving
            ? 'Saving…'
            : p && money(p.back).greaterThan(0)
              ? 'Next: give refund'
              : 'Save changes'}
        </button>
      </div>
    </Dialog>
  );
}

// ── Give refund (client 2026-12-30): looks like Take payment ─────────────────────────────

const REFUND_METHODS: { value: RevisionRefundMethod; label: string; note: string }[] = [
  { value: 'CARD', label: 'Card', note: 'Back to the card' },
  { value: 'ETRANSFER', label: 'e-Transfer', note: 'Interac' },
  { value: 'CASH', label: 'Cash', note: 'Rounded to 5¢' },
  { value: 'STORE_CREDIT', label: 'Store credit', note: 'Owner PIN' },
];
const refundLabel = (m: RevisionRefundMethod) => REFUND_METHODS.find((x) => x.value === m)!.label;

export interface RefundRow {
  method: RevisionRefundMethod;
  amount: string;
  reference: string;
}
export interface RefundChoice {
  rows: { method: RevisionRefundMethod; amount: string; reference: string | null }[];
  /** The Owner's approval, when the choice needs it. */
  owner: { approverId: string; pin: string } | null;
}

/** The way the customer paid (§22 order): what the screen starts with. */
export function suggestedRefundRows(p: EditOrderPreview): RefundRow[] {
  return [
    ...p.refunds.map((r) => ({
      method: r.method as RevisionRefundMethod,
      amount: r.amount,
      reference: '',
    })),
    ...(money(p.storeCredit).greaterThan(0)
      ? [{ method: 'STORE_CREDIT' as const, amount: p.storeCredit, reference: '' }]
      : []),
  ];
}

/**
 * The live figures of the refund: what is still to refund, the cash to hand back, whether the
 * Owner's PIN is needed — or why it cannot be saved. Same rules as the server (packages/core).
 */
export function refundCheck(p: EditOrderPreview, rows: RefundRow[]) {
  const filled = rows.filter((r) => r.amount.trim() && !moneyProblem(r.amount));
  const typed = filled.reduce((t, r) => t.plus(r.amount.trim()), money('0'));
  const rest = money(p.back).minus(typed);
  const remaining = (rest.isNegative() ? money('0') : rest).toFixed(2);
  try {
    const r = chosenRevisionRefund({
      back: p.back,
      rows: filled.map((x) => ({ method: x.method, amount: x.amount.trim() })),
      suggested: {
        refunds: p.refunds.map((x) => ({ method: x.method, paid: x.amount })),
        storeCredit: p.storeCredit,
      },
      finance: p.financeSale,
    });
    const cash = r.refunds.find((x) => x.method === 'CASH');
    return {
      ok: true as const,
      remaining,
      ownerNeeded: r.ownerNeeded,
      cash: cash
        ? { handed: cash.refund.toFixed(2), rounding: cash.cashRounding.toFixed(2) }
        : null,
      problem: null,
    };
  } catch (e) {
    return {
      ok: false as const,
      remaining,
      ownerNeeded: false,
      cash: null,
      problem: e instanceof Error ? e.message : String(e),
    };
  }
}

function GiveRefund({
  invoiceNumber,
  customerName,
  preview: p,
  saving,
  error,
  onBack,
  onConfirm,
}: {
  invoiceNumber: number;
  customerName: string;
  preview: EditOrderPreview;
  saving: boolean;
  error: string | null;
  onBack: () => void;
  onConfirm: (choice: RefundChoice) => void;
}) {
  const suggested = suggestedRefundRows(p);
  const startSplit = suggested.length > 1;
  const [split, setSplit] = useState(startSplit);
  const [method, setMethod] = useState<RevisionRefundMethod>(
    p.financeSale ? 'STORE_CREDIT' : (suggested[0]?.method ?? 'CARD'),
  );
  const [reference, setReference] = useState('');
  const [rows, setRows] = useState<RefundRow[]>(
    startSplit
      ? suggested
      : [
          { method: suggested[0]?.method ?? 'CARD', amount: '', reference: '' },
          { method: 'CASH', amount: '', reference: '' },
        ],
  );
  const [ownerId, setOwnerId] = useState('');
  const [ownerPin, setOwnerPin] = useState('');
  const owners = useApprovers(true, 'EDIT_ORDER');
  const chosen: RefundRow[] = split ? rows : [{ method, amount: p.back, reference }];
  const check = refundCheck(p, chosen);
  const allowed = (m: RevisionRefundMethod) => !p.financeSale || m === 'STORE_CREDIT';
  const setRow = (k: number, patch: Partial<RefundRow>) =>
    setRows((list) => list.map((r, n) => (n === k ? { ...r, ...patch } : r)));

  const confirm = () => {
    if (!check.ok) return;
    onConfirm({
      rows: chosen
        .filter((r) => r.amount.trim())
        .map((r) => ({
          method: r.method,
          amount: money(r.amount.trim()).toFixed(2),
          reference:
            r.method === 'CARD' || r.method === 'ETRANSFER' ? r.reference.trim() || null : null,
        })),
      owner: check.ownerNeeded ? { approverId: ownerId, pin: ownerPin } : null,
    });
  };

  return (
    <Dialog title="Give refund" onClose={onBack} wide>
      <section className="stack" data-testid="give-refund">
        <p className="muted" style={{ margin: 0 }}>
          Invoice #{invoiceNumber} · {customerName}
        </p>
        <div>
          <div className="sum-row">
            <span>New total</span>
            <span>{formatMoney(p.after.total)}</span>
          </div>
          <div className="sum-row">
            <span>Already paid</span>
            <span>{formatMoney(p.paid)}</span>
          </div>
          <div className="sum-row strong">
            <span>Back to customer</span>
            <span data-testid="refund-amount">{formatMoney(p.back)}</span>
          </div>
        </div>

        <span className="label strong">Amount</span>
        <div className="choice-group" role="group" aria-label="How much">
          <button
            type="button"
            className="choice"
            aria-pressed={!split}
            onClick={() => setSplit(false)}
          >
            Full amount
          </button>
          <button
            type="button"
            className="choice"
            data-testid="refund-split"
            aria-pressed={split}
            disabled={p.financeSale}
            onClick={() => setSplit(true)}
          >
            Split (2 methods)
          </button>
        </div>

        {!split ? (
          <>
            <span className="label strong">Refund method</span>
            <div className="choice-group" role="group" aria-label="Refund method">
              {REFUND_METHODS.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  className="choice"
                  data-testid={`refund-method-${m.value}`}
                  aria-pressed={method === m.value}
                  disabled={!allowed(m.value)}
                  onClick={() => setMethod(m.value)}
                >
                  {m.label}
                  <span className="muted small block">
                    {suggested.some((x) => x.method === m.value) ? 'As paid' : m.note}
                  </span>
                </button>
              ))}
            </div>
            {(method === 'CARD' || method === 'ETRANSFER') && (
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="refund-reference">
                    {refundLabel(method)} reference (optional)
                  </label>
                  <input
                    id="refund-reference"
                    className="input"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  />
                </div>
              </div>
            )}
          </>
        ) : (
          <table className="table form-table" aria-label="Split refund">
            <thead>
              <tr>
                <th>Method</th>
                <th className="num">Amount</th>
                <th>Reference</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, k) => (
                <tr key={k} data-testid={`refund-row-${k}`}>
                  <td>
                    <select
                      className="input"
                      aria-label={`Refund ${k + 1} method`}
                      value={r.method}
                      onChange={(e) =>
                        setRow(k, { method: e.target.value as RevisionRefundMethod })
                      }
                    >
                      {REFUND_METHODS.filter((m) => allowed(m.value)).map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="num">
                    <input
                      className="input num"
                      inputMode="decimal"
                      aria-label={`Refund ${k + 1} amount`}
                      value={r.amount}
                      onChange={(e) => setRow(k, { amount: amountText(e.target.value) })}
                    />
                  </td>
                  <td>
                    {r.method === 'CARD' || r.method === 'ETRANSFER' ? (
                      <input
                        className="input"
                        aria-label={`Refund ${k + 1} reference`}
                        placeholder="Ref (optional)"
                        value={r.reference}
                        onChange={(e) => setRow(k, { reference: e.target.value })}
                      />
                    ) : (
                      <span className="muted small">
                        {r.method === 'CASH' ? 'Rounded to 5¢' : "To the customer's store credit"}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {check.cash && (
          <div className="sum-row strong" data-testid="refund-cash">
            <span>
              Cash to hand back {formatMoney(check.cash.handed)}
              {check.cash.rounding === '0.00' ? '' : ` (rounded to 5¢, ${check.cash.rounding})`}
            </span>
          </div>
        )}
        {p.financeSale && (
          <p className="alert alert--danger small" data-testid="refund-finance">
            Finance sale — the money back is store credit only.
          </p>
        )}
        {check.ownerNeeded && (
          <div className="stack" data-testid="refund-owner">
            <p className="alert alert--warn small" style={{ margin: 0 }}>
              Another way than the customer paid, or store credit: the Owner&apos;s PIN is needed.
            </p>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="refund-owner">Approved by (Owner only)</label>
                <select
                  id="refund-owner"
                  className="input"
                  value={ownerId}
                  onChange={(e) => setOwnerId(e.target.value)}
                >
                  <option value="">Choose…</option>
                  {owners.data?.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.fullName} ({a.role})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="refund-owner-pin">Owner PIN</label>
                <input
                  id="refund-owner-pin"
                  className="input"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={6}
                  value={ownerPin}
                  onChange={(e) => setOwnerPin(e.target.value.replace(/\D/g, ''))}
                />
              </div>
            </div>
          </div>
        )}
        {split && check.problem && (
          <p className="alert alert--warn small" role="status" data-testid="refund-problem">
            {check.problem}
          </p>
        )}
        <div className="sum-row strong">
          <span>Remaining to refund</span>
          <span data-testid="refund-remaining">{formatMoney(check.remaining)}</span>
        </div>
        {error && (
          <p className="alert alert--danger" role="alert">
            {error}
          </p>
        )}
        <div className="dialog__actions">
          <button type="button" className="btn" onClick={onBack}>
            Back
          </button>
          <button
            type="button"
            className="btn btn--primary"
            data-testid="refund-confirm"
            disabled={saving || !check.ok || (check.ownerNeeded && (!ownerId || !ownerPin))}
            onClick={confirm}
          >
            {saving ? 'Saving…' : 'Confirm refund & print receipt'}
          </button>
        </div>
      </section>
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
