import { formatMoney, money, roundToNickel } from '@hcf/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import { LoadState } from '../settings/common';
import { SALE_LISTS, openPdf, useCustomer, useInvoice, type InvoiceDetail } from './api';
import { amountText, moneyProblem } from '../numbers';

type Method = 'CARD' | 'ETRANSFER' | 'CASH' | 'STORE_CREDIT';
type Mode = 'FULL' | 'ADVANCE' | 'CUSTOM';

const METHODS: { value: Method; label: string; note: string }[] = [
  { value: 'CARD', label: 'Card', note: 'Debit or credit' },
  { value: 'ETRANSFER', label: 'e-Transfer', note: 'Interac' },
  { value: 'CASH', label: 'Cash', note: 'Rounded to 5¢' },
  { value: 'STORE_CREDIT', label: 'Store credit', note: '' },
];

/** The help line for the chosen method only (owner testing B7). */
export function methodHelp(method: Method, storeCredit: string): string {
  switch (method) {
    case 'CARD':
      return 'Charge the card on the card machine first, then confirm here.';
    case 'ETRANSFER':
      return 'Check that the e-Transfer arrived in the bank before confirming.';
    case 'CASH':
      return 'Cash is rounded to 5¢ only when it pays off the balance.';
    case 'STORE_CREDIT':
      return `Uses the customer's store credit (balance ${formatMoney(storeCredit)}).`;
  }
}

/**
 * Card or e-Transfer above the balance: the extra becomes the customer's store credit. Say so
 * before confirming (owner testing B3). Null when nothing is extra.
 */
export function overpaymentNote(input: {
  method: Method;
  paying: string | null;
  balance: string;
  customerName: string;
  walkIn: boolean;
}): string | null {
  if (!input.paying || !(input.method === 'CARD' || input.method === 'ETRANSFER')) return null;
  const extra = money(input.paying).minus(input.balance);
  if (!extra.greaterThan(0)) return null;
  if (input.walkIn)
    return `That is ${formatMoney(extra)} more than the balance. A walk-in customer cannot keep store credit: take ${formatMoney(input.balance)}.`;
  return `Extra ${formatMoney(extra)} goes to ${input.customerName}'s store credit.`;
}

/**
 * "Customer takes it now" is offered when some "Customer pickup" pieces are not handed over and no
 * pickup is planned for them (owner testing A1).
 */
export function hasPickupToHandOver(i: Pick<InvoiceDetail, 'lines' | 'deliveries'>): boolean {
  const planned = i.deliveries.some(
    (d) => d.type === 'PICKUP' && ['SCHEDULED', 'OUT_FOR_DELIVERY'].includes(d.status),
  );
  if (planned) return false;
  return i.lines.some(
    (l) =>
      l.fulfilment === 'PICKUP' &&
      l.components.some((c) => c.deliveredQty + c.returnedQty < c.quantity),
  );
}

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
  detail: InvoiceDetail;
  storeCredit: string;
}) {
  const walkIn = i.customer.type === 'WALK_IN';
  const [method, setMethod] = useState<Method>('CARD');
  const [mode, setMode] = useState<Mode>('FULL');
  const [amount, setAmount] = useState('');
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const [pending, setPending] = useState(false);
  const [takeNow, setTakeNow] = useState(walkIn);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const balance = i.totals.balance;
  const cashDue = roundToNickel(balance).toFixed(2);
  // Store credit: at most what the customer has (owner testing B4).
  const creditCap = money(storeCredit).lessThan(balance) ? money(storeCredit).toFixed(2) : balance;
  const fullAmount = method === 'CASH' ? cashDue : method === 'STORE_CREDIT' ? creditCap : balance;
  const typed = moneyProblem(amount) || !amount.trim() ? null : amount.trim();
  const paying = mode === 'FULL' ? fullAmount : typed;
  const remaining =
    paying && !pending
      ? money(balance).minus(money(paying).greaterThan(balance) ? balance : paying)
      : money(balance);
  const remainingNow = remaining.isNegative() ? money('0') : remaining;
  const change =
    method === 'CASH' && paying && tendered.trim() && !moneyProblem(tendered)
      ? money(tendered.trim()).minus(paying)
      : null;
  const extraNote = overpaymentNote({
    method,
    paying,
    balance,
    customerName: i.customer.name,
    walkIn,
  });
  const offerTakeNow = hasPickupToHandOver(i) && remainingNow.isZero() && !pending;

  if (money(balance).isZero())
    return (
      <section className="card stack">
        <h2 className="card__title">Invoice #{i.number} is paid</h2>
        {saved && (
          <p className="alert alert--ok" role="status" data-testid="pay-saved">
            {saved}
          </p>
        )}
        <p>Nothing is owed on this invoice.</p>
        <Link className="btn" to={`/sales/invoices/${invoiceId}`}>
          Open the invoice
        </Link>
      </section>
    );

  const submit = async () => {
    setError(null);
    setSaved(null);
    if (!paying) return setError('Write the amount received.');
    if (extraNote && walkIn) return setError(extraNote);
    if (extraNote && !window.confirm(`${extraNote} Confirm the payment?`)) return;
    setBusy(true);
    try {
      const r = await api<{
        id: string;
        receipt: string;
        amount: string;
        change: string;
        storeCreditAdded: string;
        balanceAfter: string;
        pickedUp: string | null;
      }>(`/invoices/${invoiceId}/payments`, {
        method: 'POST',
        body: {
          method,
          amount: paying,
          tendered: method === 'CASH' ? tendered.trim() || paying : null,
          reference: reference.trim() || null,
          pending: method === 'ETRANSFER' && pending,
          takeNow: offerTakeNow && takeNow,
        },
      });
      await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
      openPdf('receipt', r.id);
      // A walk-in leaves nothing owing: stay here until the balance is 0 (owner testing A3).
      if (walkIn && money(r.balanceAfter).greaterThan(0)) {
        setSaved(
          `${r.receipt} saved: ${formatMoney(r.amount)} by ${METHODS.find((m) => m.value === method)!.label.toLowerCase()}.` +
            `${money(r.change).greaterThan(0) ? ` Change ${formatMoney(r.change)}.` : ''}` +
            ` Still to pay: ${formatMoney(r.balanceAfter)}.`,
        );
        setAmount('');
        setTendered('');
        setReference('');
        setMode('FULL');
        await qc.invalidateQueries({ queryKey: ['invoice', invoiceId] });
        return;
      }
      void navigate(
        `/sales/invoices/${invoiceId}?paid=${encodeURIComponent(r.receipt)}&change=${r.change}`,
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const amountProblem = moneyProblem(amount);
  const tenderedProblem = moneyProblem(tendered);

  return (
    <section className="card stack" style={{ maxWidth: 720 }}>
      <h2 className="card__title">Take payment</h2>
      <p className="muted" style={{ margin: 0 }}>
        Invoice #{i.number} · {i.customer.name}
      </p>
      {saved && (
        <p className="alert alert--ok" role="status" data-testid="pay-saved">
          {saved}
        </p>
      )}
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
            data-testid={`pay-method-${m.value}`}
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
              method === 'CASH'
                ? `Full amount (cash due ${formatMoney(cashDue)})`
                : method === 'STORE_CREDIT' && creditCap !== balance
                  ? `All store credit (${formatMoney(creditCap)})`
                  : 'Full amount',
            ],
            ['ADVANCE', 'Advance / Deposit'],
            ['CUSTOM', 'Custom amount'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className="choice"
            data-testid={`pay-mode-${value}`}
            aria-pressed={mode === value}
            disabled={walkIn && value === 'ADVANCE'}
            onClick={() => setMode(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {walkIn && (
        <p className="muted small" style={{ margin: 0 }}>
          A walk-in customer leaves nothing owing. To split it (for example card + cash), choose
          Custom amount: this screen stays open until the balance is $0.00.
        </p>
      )}

      <div className="form-grid">
        {mode !== 'FULL' && (
          <div className="field">
            <label htmlFor="pay-amount">Amount received</label>
            <input
              id="pay-amount"
              className="input"
              inputMode="decimal"
              aria-invalid={!!amountProblem}
              value={amount}
              onChange={(e) => setAmount(amountText(e.target.value))}
            />
            {amountProblem && <span className="field__error">{amountProblem}</span>}
          </div>
        )}
        {method === 'CASH' && (
          <div className="field">
            <label htmlFor="pay-tendered">Cash tendered</label>
            <input
              id="pay-tendered"
              className="input"
              inputMode="decimal"
              aria-invalid={!!tenderedProblem}
              value={tendered}
              onChange={(e) => setTendered(amountText(e.target.value))}
            />
            {tenderedProblem && <span className="field__error">{tenderedProblem}</span>}
            {change && !change.isNegative() && (
              <span className="strong" data-testid="pay-change">
                Change {formatMoney(change.toFixed(2))}
              </span>
            )}
          </div>
        )}
        {(method === 'CARD' || method === 'ETRANSFER') && (
          <div className="field">
            <label htmlFor="pay-reference">
              {method === 'CARD' ? 'Card' : 'e-Transfer'} reference (optional)
            </label>
            <input
              id="pay-reference"
              className="input"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </div>
        )}
      </div>
      {method === 'ETRANSFER' && !walkIn && (
        <label className="checkbox">
          <input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} />
          Not in the bank yet — mark as pending (it counts once the Owner or a Manager confirms it)
        </label>
      )}
      <p className="muted small" style={{ margin: 0 }} data-testid="pay-help">
        {methodHelp(method, storeCredit)}
      </p>
      {extraNote && (
        <p className="alert alert--warn small" role="status" data-testid="pay-extra">
          {extraNote}
        </p>
      )}
      <div className="sum-row strong">
        <span>Remaining after this payment</span>
        <span data-testid="pay-remaining">{formatMoney(remainingNow.toFixed(2))}</span>
      </div>
      {offerTakeNow && (
        <label className="checkbox">
          <input
            type="checkbox"
            data-testid="pay-take-now"
            checked={takeNow}
            onChange={(e) => setTakeNow(e.target.checked)}
          />
          Customer takes it now — mark the pickup items as picked up (stock leaves the Showroom)
        </label>
      )}
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <div className="dialog__actions">
        <Link className="btn" to={`/sales/invoices/${invoiceId}`}>
          {saved ? 'Back to the invoice' : 'Cancel'}
        </Link>
        <button
          type="button"
          className="btn btn--primary"
          data-testid="pay-confirm"
          disabled={busy || !paying}
          onClick={() => void submit()}
        >
          {busy ? 'Saving…' : 'Confirm & print receipt'}
        </button>
      </div>
    </section>
  );
}
