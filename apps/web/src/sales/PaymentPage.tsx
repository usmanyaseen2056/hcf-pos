import { formatMoney, money, roundToNickel } from '@hcf/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import { LoadState } from '../settings/common';
import { SALE_LISTS, openPdf, useCustomer, useInvoice } from './api';
import { amountText } from '../numbers';

type Method = 'CARD' | 'ETRANSFER' | 'CASH' | 'STORE_CREDIT';
type Mode = 'FULL' | 'ADVANCE' | 'CUSTOM';

const METHODS: { value: Method; label: string; note: string }[] = [
  { value: 'CARD', label: 'Card', note: 'Debit or credit' },
  { value: 'ETRANSFER', label: 'e-Transfer', note: 'Interac' },
  { value: 'CASH', label: 'Cash', note: 'Rounded to 5¢' },
  { value: 'STORE_CREDIT', label: 'Store credit', note: '' },
];

/** Take payment (docs/screens/Payment.dc.html). */
export function PaymentPage() {
  const { id = '' } = useParams();
  const invoice = useInvoice(id);
  const i = invoice.data;
  const customer = useCustomer(i?.customer.id ?? null);
  if (!i)
    return (
      <section className="card">
        <LoadState query={invoice} />
      </section>
    );
  return (
    <PaymentForm invoiceId={id} detail={i} storeCredit={customer.data?.storeCredit ?? '0.00'} />
  );
}

function PaymentForm({
  invoiceId,
  detail: i,
  storeCredit,
}: {
  invoiceId: string;
  detail: NonNullable<ReturnType<typeof useInvoice>['data']>;
  storeCredit: string;
}) {
  const [method, setMethod] = useState<Method>('CARD');
  const [mode, setMode] = useState<Mode>('FULL');
  const [amount, setAmount] = useState('');
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const balance = i.totals.balance;
  const walkIn = i.customer.type === 'WALK_IN';
  const cashDue = roundToNickel(balance).toFixed(2);
  const fullAmount = method === 'CASH' ? cashDue : balance;
  const typed = /^\d{1,8}(\.\d{1,2})?$/.test(amount.trim()) ? amount.trim() : null;
  const paying = mode === 'FULL' ? fullAmount : typed;
  const remaining =
    paying && !pending
      ? money(balance).minus(money(paying).greaterThan(balance) ? balance : paying)
      : money(balance);
  const change =
    method === 'CASH' && paying && /^\d{1,8}(\.\d{1,2})?$/.test(tendered.trim())
      ? money(tendered.trim()).minus(paying)
      : null;

  if (money(balance).isZero())
    return (
      <section className="card stack">
        <h2 className="card__title">Invoice #{i.number} is paid</h2>
        <p>Nothing is owed on this invoice.</p>
        <Link className="btn" to={`/sales/invoices/${invoiceId}`}>
          Open the invoice
        </Link>
      </section>
    );

  const submit = async () => {
    setError(null);
    if (!paying) return setError('Write the amount received.');
    setBusy(true);
    try {
      const r = await api<{
        id: string;
        receipt: string;
        change: string;
        storeCreditAdded: string;
      }>(`/invoices/${invoiceId}/payments`, {
        method: 'POST',
        body: {
          method,
          amount: paying,
          tendered: method === 'CASH' ? tendered.trim() || paying : null,
          reference: reference.trim() || null,
          pending: method === 'ETRANSFER' && pending,
        },
      });
      await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
      openPdf('receipt', r.id);
      void navigate(
        `/sales/invoices/${invoiceId}?paid=${encodeURIComponent(r.receipt)}&change=${r.change}`,
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card stack" style={{ maxWidth: 720 }}>
      <h2 className="card__title">Take payment</h2>
      <p className="muted" style={{ margin: 0 }}>
        Invoice #{i.number} · {i.customer.name}
      </p>
      <div>
        <div className="sum-row">
          <span>Subtotal (after discount, incl. delivery)</span>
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
          <span>Already paid</span>
          <span>{formatMoney(i.totals.amountPaid)}</span>
        </div>
        {money(i.totals.pending).greaterThan(0) && (
          <div className="sum-row muted">
            <span>e-Transfer pending (not counted yet)</span>
            <span>{formatMoney(i.totals.pending)}</span>
          </div>
        )}
        <div className="sum-row strong">
          <span>Balance due</span>
          <span data-testid="pay-balance">{formatMoney(balance)}</span>
        </div>
      </div>

      <span className="label strong">Payment method</span>
      <div className="choice-group" role="group" aria-label="Payment method">
        {METHODS.map((m) => (
          <button
            key={m.value}
            type="button"
            className="choice"
            aria-pressed={method === m.value}
            disabled={m.value === 'STORE_CREDIT' && !money(storeCredit).greaterThan(0)}
            onClick={() => {
              setMethod(m.value);
              setPending(false);
            }}
          >
            {m.label}
            <span className="muted small block">
              {m.value === 'STORE_CREDIT' ? `Balance ${formatMoney(storeCredit)}` : m.note}
            </span>
          </button>
        ))}
      </div>

      <div className="choice-group" role="group" aria-label="How much">
        {(
          [
            [
              'FULL',
              method === 'CASH' ? `Full amount (cash due ${formatMoney(cashDue)})` : 'Full amount',
            ],
            ['ADVANCE', 'Advance / Deposit'],
            ['CUSTOM', 'Custom amount'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className="choice"
            aria-pressed={mode === value}
            disabled={walkIn && value !== 'FULL'}
            onClick={() => setMode(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {walkIn && <p className="muted small">A walk-in customer pays the whole amount now.</p>}

      <div className="form-grid">
        {mode !== 'FULL' && (
          <div className="field">
            <label htmlFor="pay-amount">Amount received</label>
            <input
              id="pay-amount"
              className="input"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(amountText(e.target.value))}
            />
          </div>
        )}
        {method === 'CASH' && (
          <div className="field">
            <label htmlFor="pay-tendered">Cash tendered</label>
            <input
              id="pay-tendered"
              className="input"
              inputMode="decimal"
              value={tendered}
              onChange={(e) => setTendered(amountText(e.target.value))}
            />
            {change && !change.isNegative() && (
              <span className="strong" data-testid="pay-change">
                Change {formatMoney(change.toFixed(2))}
              </span>
            )}
          </div>
        )}
        {(method === 'CARD' || method === 'ETRANSFER') && (
          <div className="field">
            <label htmlFor="pay-reference">Card / e-Transfer reference (optional)</label>
            <input
              id="pay-reference"
              className="input"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </div>
        )}
      </div>
      {method === 'ETRANSFER' && (
        <label className="checkbox">
          <input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} />
          Not in the bank yet — mark as pending (it counts once the Owner or a Manager confirms it)
        </label>
      )}
      <p className="muted small" style={{ margin: 0 }}>
        Card is charged on the card machine. e-Transfer: check it arrived in the bank before
        confirming.
      </p>
      <div className="sum-row strong">
        <span>Remaining after this payment</span>
        <span data-testid="pay-remaining">
          {formatMoney(remaining.isNegative() ? '0' : remaining.toFixed(2))}
        </span>
      </div>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <div className="dialog__actions">
        <Link className="btn" to={`/sales/invoices/${invoiceId}`}>
          Cancel
        </Link>
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy}
          onClick={() => void submit()}
        >
          {busy ? 'Saving…' : 'Confirm & print receipt'}
        </button>
      </div>
    </section>
  );
}
