import { formatMoney, money, roundToNickel, splitPayment, type SplitResult } from '@hcf/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import { can, useMe } from '../api/session';
import { Dialog } from '../components/Dialog';
import { LoadState } from '../settings/common';
import { SALE_LISTS, openPdf, useCustomer, useInvoice, type InvoiceDetail } from './api';
import { amountText, moneyProblem } from '../numbers';

export type Method = 'CARD' | 'ETRANSFER' | 'CASH' | 'STORE_CREDIT' | 'FINANCE';
/** How much (client 2026-12-12): the whole balance, or part of it (deposit / any amount). */
type Mode = 'FULL' | 'PART';

const METHODS: { value: Method; label: string; note: string }[] = [
  { value: 'CARD', label: 'Card', note: 'Debit or credit' },
  { value: 'ETRANSFER', label: 'e-Transfer', note: 'Interac' },
  { value: 'CASH', label: 'Cash', note: 'Rounded to 5¢' },
  { value: 'STORE_CREDIT', label: 'Store credit', note: '' },
  { value: 'FINANCE', label: 'Finance', note: 'Finance company' },
];
const labelOf = (m: Method) => METHODS.find((x) => x.value === m)!.label;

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
    case 'FINANCE':
      return 'Finance pays the shop later — see Finance to collect.';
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
}): string | null {
  if (!input.paying) return null;
  const extra = money(input.paying).minus(input.balance);
  if (!extra.greaterThan(0)) return null;
  if (input.method === 'FINANCE')
    return `Finance can pay at most the balance: ${formatMoney(input.balance)}.`;
  if (!(input.method === 'CARD' || input.method === 'ETRANSFER')) return null;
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
      l.components.some((c) => c.deliveredQty + c.returnedQty + c.cancelledQty < c.quantity),
  );
}

export interface SplitRow {
  method: Method;
  amount: string;
  reference: string;
  financeCompanyId: string;
}

/**
 * The live figures of a split payment (calculations §19, packages/core): what is still owed, the
 * cash rounding and change — or why it cannot be saved. Rows without an amount are left out.
 */
export function splitPreview(
  balance: string,
  rows: SplitRow[],
): { result: SplitResult | null; remaining: string; problem: string | null } {
  const filled = rows.filter((r) => r.amount.trim() && !moneyProblem(r.amount));
  if (filled.length === 0) return { result: null, remaining: balance, problem: null };
  try {
    const result = splitPayment({
      balance,
      rows: filled.map((r) => ({ method: r.method, amount: r.amount.trim() })),
    });
    return { result, remaining: result.remaining.toFixed(2), problem: null };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // Never the whole bill while rows have amounts: balance − what the rows add up to.
    const typed = filled.reduce((t, r) => t.plus(r.amount.trim()), money('0'));
    const rest = money(balance).minus(typed);
    return {
      result: null,
      remaining: (rest.isNegative() ? money('0') : rest).toFixed(2),
      problem: message.replace(/is (\d)/, 'is $$$1'),
    };
  }
}

interface FinanceCompany {
  id: string;
  name: string;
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

const emptyRow = (method: Method): SplitRow => ({
  method,
  amount: '',
  reference: '',
  financeCompanyId: '',
});

function PaymentForm({
  invoiceId,
  detail: i,
  storeCredit,
}: {
  invoiceId: string;
  detail: InvoiceDetail;
  storeCredit: string;
}) {
  const [method, setMethod] = useState<Method>('CARD');
  const [mode, setMode] = useState<Mode>('FULL');
  const [split, setSplit] = useState(false);
  const [rows, setRows] = useState<SplitRow[]>([emptyRow('CARD'), emptyRow('CASH')]);
  const [amount, setAmount] = useState('');
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const [financeCompanyId, setFinanceCompanyId] = useState('');
  const [pending, setPending] = useState(false);
  const [takeNow, setTakeNow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const companies = useQuery({
    queryKey: ['finance-companies'],
    queryFn: () => api<FinanceCompany[]>('/finance/companies'),
  });
  // "+ Add finance company" next to the list: Owner / Manager (Settings permission, checked by the
  // server too). The new company is chosen at once.
  const canAddCompany = can(useMe().data, 'SETTINGS_MANAGE');
  const [addingCompany, setAddingCompany] = useState(false);
  // Store credit only when the customer has some (client 2026-12-12).
  const hasCredit = money(storeCredit).greaterThan(0);
  const methods = METHODS.filter((m) => m.value !== 'STORE_CREDIT' || hasCredit);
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
  const preview = splitPreview(balance, rows);
  const remainingNow = split
    ? money(preview.remaining)
    : remaining.isNegative()
      ? money('0')
      : remaining;
  const change =
    method === 'CASH' && paying && tendered.trim() && !moneyProblem(tendered)
      ? money(tendered.trim()).minus(paying)
      : null;
  const extraNote = split
    ? null
    : overpaymentNote({ method, paying, balance, customerName: i.customer.name });
  const offerTakeNow = hasPickupToHandOver(i) && remainingNow.isZero() && !pending;
  const activeCompanies = companies.data ?? [];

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

  const done = async (r: { id: string; receipt: string; change: string }) => {
    await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
    // Client 2026-12-12: print the INVOICE (with the payments so far), not the payment receipt.
    // The receipt stays available from the invoice's "Print" menu.
    openPdf('invoice', invoiceId);
    void navigate(
      `/sales/invoices/${invoiceId}?paid=${encodeURIComponent(r.receipt)}&change=${r.change}`,
    );
  };

  const submit = async () => {
    setError(null);
    if (!paying) return setError('Write the amount received.');
    if (method === 'FINANCE' && !financeCompanyId) return setError('Choose the finance company.');
    if (extraNote && method === 'FINANCE') return setError(extraNote);
    if (extraNote && !window.confirm(`${extraNote} Confirm the payment?`)) return;
    setBusy(true);
    try {
      const r = await api<{ id: string; receipt: string; change: string }>(
        `/invoices/${invoiceId}/payments`,
        {
          method: 'POST',
          body: {
            method,
            amount: paying,
            tendered: method === 'CASH' ? tendered.trim() || paying : null,
            reference: reference.trim() || null,
            pending: method === 'ETRANSFER' && pending,
            financeCompanyId: method === 'FINANCE' ? financeCompanyId : null,
            takeNow: offerTakeNow && takeNow,
          },
        },
      );
      await done(r);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  /** Split payment (calculations §19): every row in one transaction, one receipt. */
  const submitSplit = async () => {
    setError(null);
    const filled = rows.filter((r) => r.amount.trim());
    if (filled.length === 0) return setError('Write the amounts.');
    if (rows.some((r) => r.amount.trim() && moneyProblem(r.amount)))
      return setError('Check the amounts.');
    if (preview.problem) return setError(preview.problem);
    if (filled.some((r) => r.method === 'FINANCE' && !r.financeCompanyId))
      return setError('Choose the finance company.');
    setBusy(true);
    try {
      const r = await api<{ id: string; receipt: string; change: string }>(
        `/invoices/${invoiceId}/payments/split`,
        {
          method: 'POST',
          body: {
            rows: filled.map((x) => ({
              method: x.method,
              amount: x.amount.trim(),
              reference: x.reference.trim() || null,
              financeCompanyId: x.method === 'FINANCE' ? x.financeCompanyId : null,
            })),
            takeNow: offerTakeNow && takeNow,
          },
        },
      );
      await done(r);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const setRow = (k: number, patch: Partial<SplitRow>) =>
    setRows((list) => list.map((r, n) => (n === k ? { ...r, ...patch } : r)));

  const amountProblem = moneyProblem(amount);
  const tenderedProblem = moneyProblem(tendered);
  const cashRow = preview.result?.rows.find((r) => r.method === 'CASH');

  return (
    <section className="card stack" style={{ maxWidth: 760 }}>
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
        {/* Only when something was paid before (client 2026-12-11). */}
        {money(i.totals.amountPaid).greaterThan(0) && (
          <div className="sum-row" data-testid="pay-already">
            <span>Already paid</span>
            <span>{formatMoney(i.totals.amountPaid)}</span>
          </div>
        )}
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

      <span className="label strong">Amount</span>
      <div className="choice-group" role="group" aria-label="How much">
        {(
          [
            [
              'FULL',
              !split && method === 'CASH'
                ? `Full amount (cash due ${formatMoney(cashDue)})`
                : !split && method === 'STORE_CREDIT' && creditCap !== balance
                  ? `All store credit (${formatMoney(creditCap)})`
                  : 'Full amount',
            ],
            ['PART', 'Deposit'], // client 2026-12-28: was "Part payment"
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className="choice"
            data-testid={`pay-mode-${value}`}
            aria-pressed={!split && mode === value}
            onClick={() => {
              setError(null);
              setSplit(false);
              setMode(value);
            }}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className="choice"
          data-testid="pay-split"
          aria-pressed={split}
          onClick={() => {
            setError(null);
            setSplit(true);
          }}
        >
          Split (2 methods)
        </button>
      </div>

      {!split ? (
        <>
          <span className="label strong">Payment method</span>
          <div className="choice-group" role="group" aria-label="Payment method">
            {methods.map((m) => (
              <button
                key={m.value}
                type="button"
                className="choice"
                data-testid={`pay-method-${m.value}`}
                aria-pressed={method === m.value}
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

          <div className="form-grid">
            {mode !== 'FULL' && (
              <div className="field">
                <label htmlFor="pay-amount">Deposit amount</label>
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
            {method === 'FINANCE' && (
              <FinanceCompanyField
                id="pay-finance-company"
                companies={activeCompanies}
                value={financeCompanyId}
                onChange={setFinanceCompanyId}
                onAdd={canAddCompany ? () => setAddingCompany(true) : null}
              />
            )}
            {(method === 'CARD' || method === 'ETRANSFER' || method === 'FINANCE') && (
              <div className="field">
                <label htmlFor="pay-reference">
                  {method === 'FINANCE' ? 'Finance' : labelOf(method)} reference (optional)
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
          {method === 'ETRANSFER' && (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={pending}
                onChange={(e) => setPending(e.target.checked)}
              />
              Not in the bank yet — mark as pending (it counts once the Owner or a Manager confirms
              it)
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
        </>
      ) : (
        <>
          <span className="label strong">Split payment</span>
          <table className="table form-table" aria-label="Split payment">
            <thead>
              <tr>
                <th>Method</th>
                <th className="num">Amount</th>
                <th>Finance company / reference</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, k) => (
                <tr key={k} data-testid={`split-row-${k}`}>
                  <td>
                    <select
                      className="input"
                      aria-label={`Payment ${k + 1} method`}
                      value={r.method}
                      onChange={(e) => setRow(k, { method: e.target.value as Method })}
                    >
                      {METHODS.filter(
                        (m) => m.value !== 'STORE_CREDIT' || money(storeCredit).greaterThan(0),
                      ).map((m) => (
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
                      aria-label={`Payment ${k + 1} amount`}
                      aria-invalid={!!(r.amount && moneyProblem(r.amount))}
                      value={r.amount}
                      onChange={(e) => setRow(k, { amount: amountText(e.target.value) })}
                    />
                  </td>
                  <td>
                    {r.method === 'FINANCE' ? (
                      <div className="row">
                        <select
                          className="input"
                          aria-label={`Payment ${k + 1} finance company`}
                          value={r.financeCompanyId}
                          onChange={(e) => setRow(k, { financeCompanyId: e.target.value })}
                        >
                          <option value="">Choose…</option>
                          {activeCompanies.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                        <input
                          className="input"
                          aria-label={`Payment ${k + 1} reference`}
                          placeholder="Ref (optional)"
                          value={r.reference}
                          onChange={(e) => setRow(k, { reference: e.target.value })}
                        />
                      </div>
                    ) : r.method === 'CARD' || r.method === 'ETRANSFER' ? (
                      <input
                        className="input"
                        aria-label={`Payment ${k + 1} reference`}
                        placeholder="Ref (optional)"
                        value={r.reference}
                        onChange={(e) => setRow(k, { reference: e.target.value })}
                      />
                    ) : r.method === 'CASH' ? (
                      <span className="muted small">
                        Cash counts last; rounded to 5¢ only if it pays the rest
                      </span>
                    ) : (
                      <span className="muted small">Balance {formatMoney(storeCredit)}</span>
                    )}
                  </td>
                  <td>
                    {rows.length > 1 && (
                      <button
                        type="button"
                        className="btn btn--small"
                        aria-label={`Remove payment ${k + 1}`}
                        onClick={() => setRows((list) => list.filter((_, n) => n !== k))}
                      >
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length < 6 && (
            <div>
              <button
                type="button"
                className="btn btn--small"
                data-testid="split-add"
                onClick={() => setRows((list) => [...list, emptyRow('CARD')])}
              >
                + Add another
              </button>
            </div>
          )}
          {cashRow && cashRow.tendered && preview.result?.remaining.isZero() && (
            <div className="sum-row strong" data-testid="split-cash-due">
              <span>
                Cash due {formatMoney(cashRow.amount.plus(cashRow.cashRounding).toFixed(2))}
                {cashRow.cashRounding.isZero() ? '' : ' (rounded to 5¢)'}
              </span>
            </div>
          )}
          {cashRow && !cashRow.cashRounding.isZero() && (
            <div className="sum-row muted">
              <span>Cash rounding (cash pays the rest)</span>
              <span>
                {cashRow.cashRounding.isNegative() ? '' : '+'}
                {cashRow.cashRounding.toFixed(2)}
              </span>
            </div>
          )}
          {cashRow && cashRow.change.greaterThan(0) && (
            <div className="sum-row strong" data-testid="split-change">
              <span>Change</span>
              <span>{formatMoney(cashRow.change.toFixed(2))}</span>
            </div>
          )}
          {preview.problem && (
            <p className="alert alert--warn small" role="status" data-testid="split-problem">
              {preview.problem}
            </p>
          )}
        </>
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
          Cancel
        </Link>
        <button
          type="button"
          className="btn btn--primary"
          data-testid="pay-confirm"
          disabled={busy || (split ? !preview.result : !paying)}
          onClick={() => void (split ? submitSplit() : submit())}
        >
          {busy ? 'Saving…' : 'Confirm & print invoice'}
        </button>
      </div>
      {addingCompany && (
        <AddFinanceCompanyDialog
          onClose={() => setAddingCompany(false)}
          onAdded={(newId) => {
            setFinanceCompanyId(newId);
            setAddingCompany(false);
          }}
        />
      )}
    </section>
  );
}

function FinanceCompanyField({
  id,
  companies,
  value,
  onChange,
  onAdd,
}: {
  id: string;
  companies: FinanceCompany[];
  value: string;
  onChange: (id: string) => void;
  /** "+ Add finance company" (Owner / Manager only); null hides it. */
  onAdd: (() => void) | null;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>Finance company</label>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose…</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {onAdd && (
          <button
            type="button"
            className="btn btn--small nowrap"
            data-testid="pay-add-finance-company"
            onClick={onAdd}
          >
            + Add finance company
          </button>
        )}
      </div>
      {companies.length === 0 && !onAdd && (
        <span className="muted small">Ask the Owner or a Manager to add the finance company.</span>
      )}
    </div>
  );
}

/** "+ Add finance company" on the payment screen: saved like Settings → Finance companies. */
function AddFinanceCompanyDialog({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const save = async () => {
    setError(null);
    if (!name.trim()) return setError('Write the company name.');
    setBusy(true);
    try {
      const r = await api<{ id: string }>('/settings/finance-companies', {
        method: 'POST',
        body: { name: name.trim(), phone: phone.trim() || null, notes: null, isActive: true },
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['finance-companies'] }),
        qc.invalidateQueries({ queryKey: ['settings', 'finance-companies'] }),
      ]);
      onAdded(r.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Add finance company" onClose={onClose}>
      <div className="field">
        <label htmlFor="finance-company-name">Company name *</label>
        <input
          id="finance-company-name"
          className="input"
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="finance-company-phone">Phone</label>
        <input
          id="finance-company-phone"
          className="input"
          inputMode="tel"
          maxLength={30}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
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
        <button
          type="button"
          className="btn btn--primary"
          data-testid="finance-company-save"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? 'Saving…' : 'Add company'}
        </button>
      </div>
    </Dialog>
  );
}
