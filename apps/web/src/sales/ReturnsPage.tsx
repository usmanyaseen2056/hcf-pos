import { formatMoney, money, shopDate } from '@hcf/core';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import { usePublicSettings, type Me } from '../api/session';
import { useLocations } from '../inventory/api';
import { LoadState } from '../settings/common';
import { SALE_LISTS, openPdf, useCatalog, usePrice, type CartLine, type Fulfilment } from './api';

type Method = 'CARD' | 'ETRANSFER' | 'CASH' | 'STORE_CREDIT';
type Condition = 'SELLABLE' | 'DAMAGED';

interface Returnable {
  invoiceId: string;
  number: number;
  status: string;
  customer: { id: string; name: string; type: string };
  total: string;
  balance: string;
  deliveryCharge: string;
  deliveryAlreadyRefunded: boolean;
  returnWindowDays: number;
  pieces: {
    componentId: string;
    description: string;
    colour: string;
    code: string;
    quantity: number;
    deliveredQty: number;
    returnedQty: number;
    returnable: number;
    notDelivered: number;
    allocatedAmount: string;
    deliveredOn: string | null;
    lastReturnDay: string | null;
    windowPassed: boolean;
  }[];
  /** Services on the invoice (Assembly …): they cannot be returned. */
  services?: { description: string; amount: string }[];
  refundMethods: { method: Exclude<Method, 'STORE_CREDIT'>; label: string; available: string }[];
  /** Any Finance payment: no returns; the Owner (PIN) may allow store credit only. */
  financeSale?: boolean;
}

interface Preview {
  lines: { componentId: string; amount: string }[];
  deliveryRefund: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  creditNoteNeeded: boolean;
  toBalance: string;
  refund: string;
  cashRefund: string;
}

const REASONS = ['Changed mind', 'Wrong size / color', 'Defect', 'Other'] as const;
const METHOD_NOTE: Record<Method, string> = {
  CARD: 'Refund on the card machine',
  ETRANSFER: 'Send an Interac e-Transfer',
  CASH: 'From the till, rounded to 5¢',
  STORE_CREDIT: 'Customer can use it on a future purchase',
};
const METHOD_LABEL: Record<Method, string> = {
  CARD: 'Card',
  ETRANSFER: 'e-Transfer',
  CASH: 'Cash',
  STORE_CREDIT: 'Store credit',
};

/** Returns & Exchanges (docs/screens/Returns.dc.html, Exchange.dc.html). */
export function ReturnsPage({ me }: { me: Me }) {
  const [params, setParams] = useSearchParams();
  const invoiceId = params.get('invoice');
  return (
    <div className="stack-lg">
      <div>
        <h2 className="card__title">Returns &amp; Exchanges</h2>
        <p className="muted" style={{ margin: 0 }}>
          Only delivered or picked-up pieces can be returned. Refund, store credit or exchange. A
          Manager or the Owner enters a PIN for every return.
        </p>
      </div>
      {invoiceId ? (
        <ReturnForm
          key={invoiceId}
          invoiceId={invoiceId}
          me={me}
          onChangeInvoice={() => setParams({})}
        />
      ) : (
        <FindInvoice onPick={(id) => setParams({ invoice: id })} />
      )}
    </div>
  );
}

function FindInvoice({ onPick }: { onPick: (id: string) => void }) {
  const timeZone = usePublicSettings().data?.timeZone;
  const [search, setSearch] = useState('');
  const q = search.trim();
  const list = useQuery({
    queryKey: ['invoices', 'find-for-return', q],
    queryFn: () =>
      api<{
        rows: {
          kind: string;
          id: string;
          label: string;
          at: string;
          customer: string;
          total: string;
          status: string;
        }[];
      }>(`/invoices?search=${encodeURIComponent(q)}&filter=all&page=1`),
    enabled: q.length > 0,
    placeholderData: keepPreviousData,
  });
  const rows = (list.data?.rows ?? []).filter((r) => r.kind === 'INVOICE');
  return (
    <section className="card stack">
      <label className="label strong" htmlFor="return-find">
        Find the invoice: invoice no., customer name or phone
      </label>
      <input
        id="return-find"
        className="input"
        autoFocus
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {q && rows.length === 0 && !list.isFetching && <p className="muted">No invoice found.</p>}
      {rows.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Date</th>
              <th>Customer</th>
              <th className="num">Total</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="strong">{r.label}</td>
                <td>{shopDate(new Date(r.at), timeZone)}</td>
                <td>{r.customer}</td>
                <td className="num">{formatMoney(r.total)}</td>
                <td>{r.status}</td>
                <td className="num">
                  <button type="button" className="btn btn--sm" onClick={() => onPick(r.id)}>
                    Choose
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

interface Pick {
  quantity: string;
  condition: Condition;
  locationId: string;
}

function ReturnForm({
  invoiceId,
  me,
  onChangeInvoice,
}: {
  invoiceId: string;
  me: Me;
  onChangeInvoice: () => void;
}) {
  const data = useQuery({
    queryKey: ['invoice', invoiceId, 'returnable'],
    queryFn: () => api<Returnable>(`/invoices/${invoiceId}/returnable`),
  });
  const locations = useLocations();
  const r = data.data;
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [reason, setReason] = useState<(typeof REASONS)[number]>('Changed mind');
  const [note, setNote] = useState('');
  const [refundDelivery, setRefundDelivery] = useState(false);
  const [mode, setMode] = useState<'REFUND' | 'EXCHANGE'>('REFUND');
  const [method, setMethod] = useState<Method>('STORE_CREDIT');
  const [newLines, setNewLines] = useState<(CartLine & { name: string })[]>([]);
  const [approverId, setApproverId] = useState('');
  const [pin, setPin] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<null | {
    creditNoteId: string | null;
    creditNote: string | null;
    text: string;
    payInvoiceId?: string;
  }>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const finance = !!data.data?.financeSale;
  const approvers = useQuery({
    queryKey: ['approvers', 'RETURNS', finance],
    queryFn: () =>
      api<{ id: string; fullName: string; role: string }[]>(
        `/approvals/approvers?for=RETURNS${finance ? '&ownerOnly=1' : ''}`,
      ),
    enabled: !!data.data,
  });
  const showroom = locations.data?.find((l) => l.name === 'Showroom')?.id ?? '';

  const items = useMemo(
    () =>
      Object.entries(picks)
        .map(([componentId, p]) => ({
          componentId,
          quantity: Number(p.quantity) || 0,
          condition: p.condition,
          locationId: p.locationId || showroom,
        }))
        .filter((x) => x.quantity > 0),
    [picks, showroom],
  );
  const preview = useQuery({
    queryKey: ['returns', 'preview', invoiceId, JSON.stringify(items), refundDelivery],
    queryFn: () =>
      api<Preview>('/returns/preview', {
        method: 'POST',
        body: {
          invoiceId,
          refundDelivery,
          items: items.map(({ componentId, quantity }) => ({ componentId, quantity })),
        },
      }),
    enabled: items.length > 0,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const p = items.length > 0 ? preview.data : undefined;

  const cart = {
    customerId: r?.customer.id ?? null,
    lines: newLines.map(({ name: _name, ...l }) => l),
    billDiscount: null,
    deliveryCharge: '0',
  };
  const priced = usePrice(cart);
  const newTotal = newLines.length > 0 ? (priced.data?.totals.total ?? null) : '0.00';

  if (!r)
    return (
      <section className="card">
        <LoadState query={data} />
      </section>
    );

  const late = items.some(
    (x) => r.pieces.find((pc) => pc.componentId === x.componentId)?.windowPassed,
  );
  const anyNotDelivered = r.pieces.some((pc) => pc.notDelivered > 0);
  const back = p ? money(p.refund) : money('0');
  const methods: { value: Method; label: string; note: string; disabled: boolean }[] = [
    ...r.refundMethods.map((m) => ({
      value: m.method,
      label: `${m.label} (original payment)`,
      note: money(m.available).lessThan(back)
        ? `At most ${formatMoney(m.available)} — choose store credit`
        : METHOD_NOTE[m.method],
      disabled: money(m.available).lessThan(back),
    })),
    {
      value: 'STORE_CREDIT',
      label: 'Store credit',
      note: METHOD_NOTE.STORE_CREDIT,
      disabled: false,
    },
  ];
  // What the return frees up (after any balance still owed on the old invoice).
  const credit = p ? money(p.refund) : money('0');
  const diff = newTotal !== null ? money(newTotal).minus(credit) : null;
  const setPick = (id: string, patch: Partial<Pick>) =>
    setPicks((all) => ({
      ...all,
      [id]: { quantity: '0', condition: 'SELLABLE', locationId: showroom, ...all[id], ...patch },
    }));

  const submit = async () => {
    setError(null);
    if (items.length === 0) return setError('Choose at least one piece to return.');
    if (!approverId || !pin)
      return setError('A Manager or the Owner must choose their name and enter their PIN.');
    if (late && !overrideReason.trim())
      return setError('The return window has passed: the Owner must write the reason.');
    if (mode === 'EXCHANGE' && newLines.length === 0)
      return setError('Add the item(s) the customer takes instead.');
    if (mode === 'EXCHANGE' && !priced.data)
      return setError('Wait for the new items to be priced.');
    setBusy(true);
    try {
      const { token } = await api<{ token: string }>('/approvals', {
        method: 'POST',
        body: { approverId, pin, action: 'RETURN', details: { invoice: invoiceId } },
      });
      const ret = {
        invoiceId,
        items,
        reason,
        note: note.trim() || null,
        refundDelivery,
        approvalToken: token,
        overrideReason: late ? overrideReason.trim() : null,
      };
      if (mode === 'REFUND') {
        const res = await api<{
          creditNoteId: string | null;
          creditNote: string | null;
          toBalance: string;
          paidOut: string;
          refunded: string;
        }>('/returns', { method: 'POST', body: { ...ret, refundMethod: method } });
        const parts = [
          res.creditNote
            ? `Credit note ${res.creditNote} is saved.`
            : 'The return is saved (nothing to refund: the pieces were free).',
          money(res.toBalance).greaterThan(0)
            ? `${formatMoney(res.toBalance)} came off what the customer still owed.`
            : '',
          money(res.refunded).greaterThan(0)
            ? method === 'STORE_CREDIT'
              ? `${formatMoney(res.refunded)} was added to the customer's store credit.`
              : `Give back ${formatMoney(res.paidOut)} by ${METHOD_LABEL[method]}.`
            : '',
        ];
        setDone({
          creditNoteId: res.creditNoteId,
          creditNote: res.creditNote,
          text: parts.filter(Boolean).join(' '),
        });
        if (res.creditNoteId) openPdf('credit-note', res.creditNoteId);
      } else {
        const res = await api<{
          creditNote: string;
          creditNoteId: string;
          newInvoiceId: string;
          newInvoiceNumber: number;
          customerPays: string;
          refundDue: string;
        }>('/exchanges', {
          method: 'POST',
          body: {
            return: ret,
            sale: { ...cart, customerId: undefined, notes: `Exchange for invoice #${r.number}` },
            refundMethod: method,
          },
        });
        const pays = money(res.customerPays).greaterThan(0);
        setDone({
          creditNoteId: res.creditNoteId,
          creditNote: res.creditNote,
          payInvoiceId: pays ? res.newInvoiceId : undefined,
          text: pays
            ? `Credit note ${res.creditNote} and invoice #${res.newInvoiceNumber} are saved. The customer pays ${formatMoney(res.customerPays)}.`
            : `Credit note ${res.creditNote} and invoice #${res.newInvoiceNumber} are saved. ${
                money(res.refundDue).greaterThan(0)
                  ? method === 'STORE_CREDIT'
                    ? `${formatMoney(res.refundDue)} was added to the customer's store credit.`
                    : `Give back ${formatMoney(res.refundDue)} by ${METHOD_LABEL[method]}.`
                  : 'Nothing more to pay.'
              }`,
        });
        openPdf('credit-note', res.creditNoteId);
      }
      await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
    } catch (e) {
      setError(errorMessage(e));
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  if (done)
    return (
      <section className="card stack" style={{ maxWidth: 720 }}>
        <h2 className="card__title">Return saved</h2>
        <p data-testid="return-done">{done.text}</p>
        <div className="row">
          {done.creditNoteId && (
            <button
              type="button"
              className="btn"
              onClick={() => openPdf('credit-note', done.creditNoteId!)}
            >
              Print credit note {done.creditNote}
            </button>
          )}
          {done.payInvoiceId ? (
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void navigate(`/sales/invoices/${done.payInvoiceId}/pay`)}
            >
              Take payment
            </button>
          ) : (
            <Link className="btn" to={`/sales/invoices/${invoiceId}`}>
              Open invoice #{r.number}
            </Link>
          )}
          <button type="button" className="btn" onClick={onChangeInvoice}>
            Another return
          </button>
        </div>
      </section>
    );

  return (
    <div className="stack-lg">
      <section className="card stack">
        <div className="row">
          <h2 className="card__title" style={{ flex: 1, margin: 0 }}>
            1. Choose items · #{r.number} · {r.customer.name}
          </h2>
          <button type="button" className="btn" onClick={onChangeInvoice}>
            Other invoice
          </button>
        </div>
        {r.status === 'CANCELLED' && (
          <p className="alert alert--danger">This invoice is cancelled: nothing can be returned.</p>
        )}
        {r.financeSale && (
          <p className="alert alert--danger" data-testid="finance-no-returns">
            Finance sale — no returns. Only the Owner (with PIN) can allow a return, and the money
            goes to store credit only.
          </p>
        )}
        {!!r.services?.length && (
          <p className="alert alert--warn" data-testid="services-not-returnable">
            Services cannot be returned and are not refunded:{' '}
            {r.services.map((s) => `${s.description} (${formatMoney(s.amount)})`).join(', ')}.
          </p>
        )}
        {anyNotDelivered && (
          <p className="alert alert--warn" data-testid="not-delivered-note">
            Pieces that are not delivered or picked up yet cannot be returned here. To take them off
            the order, open the invoice and use “Cancel order”.
          </p>
        )}
        <table className="table">
          <thead>
            <tr>
              <th>Item</th>
              <th>Delivered on</th>
              <th>Return window</th>
              <th className="num">Can return</th>
              <th className="num">Return qty</th>
              <th>Condition</th>
              <th>Back to</th>
            </tr>
          </thead>
          <tbody>
            {r.pieces.map((pc) => {
              const pick = picks[pc.componentId];
              return (
                <tr key={pc.componentId}>
                  <td>
                    <span className="strong">{pc.description}</span>
                    <span className="cell-sub">
                      {pc.colour} · {pc.code}
                      {pc.returnedQty > 0 ? ` · ${pc.returnedQty} returned before` : ''}
                      {pc.notDelivered > 0 ? ` · ${pc.notDelivered} not delivered yet` : ''}
                    </span>
                  </td>
                  <td>{pc.deliveredOn ?? '—'}</td>
                  <td>
                    {pc.lastReturnDay ? (
                      pc.windowPassed ? (
                        <span className="pill pill--danger">
                          Closed {pc.lastReturnDay.slice(5)}
                        </span>
                      ) : (
                        <span className="pill pill--ok">
                          Open until {pc.lastReturnDay.slice(5)}
                        </span>
                      )
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="num">{pc.returnable}</td>
                  <td className="num">
                    <input
                      className="input qty-input"
                      inputMode="numeric"
                      aria-label={`Return qty ${pc.description}`}
                      disabled={pc.returnable === 0 || r.status === 'CANCELLED'}
                      value={pick?.quantity ?? '0'}
                      onChange={(e) => {
                        const v = e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
                        setPick(pc.componentId, {
                          quantity: String(Math.min(Number(v || '0'), pc.returnable)),
                        });
                      }}
                    />
                  </td>
                  <td>
                    <select
                      className="input"
                      aria-label={`Condition ${pc.description}`}
                      disabled={!pick || pick.quantity === '0'}
                      value={pick?.condition ?? 'SELLABLE'}
                      onChange={(e) =>
                        setPick(pc.componentId, { condition: e.target.value as Condition })
                      }
                    >
                      <option value="SELLABLE">Good — back to stock</option>
                      <option value="DAMAGED">Damaged — to damaged stock</option>
                    </select>
                  </td>
                  <td>
                    <select
                      className="input"
                      aria-label={`Back to ${pc.description}`}
                      disabled={!pick || pick.quantity === '0'}
                      value={pick?.locationId || showroom}
                      onChange={(e) => setPick(pc.componentId, { locationId: e.target.value })}
                    >
                      {locations.data?.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="card stack">
        <h2 className="card__title">2. Reason</h2>
        <div className="choice-group" role="group" aria-label="Reason">
          {REASONS.map((x) => (
            <button
              key={x}
              type="button"
              className="choice"
              aria-pressed={reason === x}
              onClick={() => setReason(x)}
            >
              {x}
            </button>
          ))}
        </div>
        <div className="field">
          <label htmlFor="return-note">Note (optional)</label>
          <input
            id="return-note"
            className="input"
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        {money(r.deliveryCharge).greaterThan(0) && !r.deliveryAlreadyRefunded && (
          <label className="checkbox">
            <input
              type="checkbox"
              checked={refundDelivery}
              onChange={(e) => setRefundDelivery(e.target.checked)}
            />
            Refund the delivery charge too ({formatMoney(r.deliveryCharge)} + GST)
          </label>
        )}
      </section>

      <section className="card stack">
        <h2 className="card__title">3. How to give the money back</h2>
        <div className="choice-group" role="group" aria-label="Refund or exchange">
          <button
            type="button"
            className="choice"
            aria-pressed={mode === 'REFUND'}
            onClick={() => setMode('REFUND')}
          >
            Refund or store credit
          </button>
          <button
            type="button"
            className="choice"
            aria-pressed={mode === 'EXCHANGE'}
            onClick={() => setMode('EXCHANGE')}
          >
            Exchange for another item
            <span className="muted small block">Price difference is calculated automatically</span>
          </button>
        </div>
        {mode === 'EXCHANGE' && (
          <ExchangePicker
            lines={newLines}
            onChange={setNewLines}
            problems={priced.data?.problems ?? []}
          />
        )}
        {(mode === 'REFUND' ? back.greaterThan(0) : diff?.isNegative()) && (
          <>
            <span className="label strong">
              {mode === 'REFUND' ? 'Money back by' : 'The difference goes back by'}
            </span>
            <div className="choice-group" role="group" aria-label="Refund method">
              {methods.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  className="choice"
                  aria-pressed={method === m.value}
                  disabled={mode === 'REFUND' && m.disabled}
                  onClick={() => setMethod(m.value)}
                >
                  {m.label}
                  <span className="muted small block">{m.note}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="card stack" style={{ maxWidth: 720 }}>
        <h2 className="card__title">Summary</h2>
        {!p ? (
          <p className="muted">Choose the pieces and quantities to return.</p>
        ) : (
          <div>
            <div className="sum-row">
              <span>
                Item value{money(p.deliveryRefund).greaterThan(0) ? ' (incl. delivery)' : ''}
              </span>
              <span>{formatMoney(p.subtotal)}</span>
            </div>
            <div className="sum-row">
              <span>GST reversed</span>
              <span>{formatMoney(p.taxTotal)}</span>
            </div>
            <div className="sum-row sum-row--total">
              <span>Credit total</span>
              <span data-testid="return-total">{formatMoney(p.total)}</span>
            </div>
            {mode === 'REFUND' ? (
              <>
                {money(p.toBalance).greaterThan(0) && (
                  <div className="sum-row">
                    <span>Off what the customer still owes</span>
                    <span>{formatMoney(p.toBalance)}</span>
                  </div>
                )}
                <div className="sum-row strong">
                  <span>
                    {method === 'STORE_CREDIT'
                      ? 'To store credit'
                      : `Give back (${METHOD_LABEL[method]})`}
                  </span>
                  <span data-testid="return-back">
                    {formatMoney(method === 'CASH' ? p.cashRefund : p.refund)}
                  </span>
                </div>
              </>
            ) : (
              diff && (
                <>
                  <div className="sum-row">
                    <span>New item total</span>
                    <span>{formatMoney(newTotal ?? '0')}</span>
                  </div>
                  <div className="sum-row strong">
                    <span>{diff.isNegative() ? 'Customer gets back' : 'Customer pays'}</span>
                    <span data-testid="exchange-diff">{formatMoney(diff.abs().toFixed(2))}</span>
                  </div>
                </>
              )
            )}
            {!p.creditNoteNeeded && (
              <p className="muted small">
                These pieces were free: the stock comes back, no credit note.
              </p>
            )}
          </div>
        )}
        <p className="muted small" style={{ margin: 0 }}>
          A credit note is created and linked to the invoice. The original invoice is never changed.
        </p>
        {late && (
          <div className="stack">
            <p className="alert alert--warn" data-testid="window-passed">
              The return window ({r.returnWindowDays} days from delivery or pickup) has passed. Only
              the Owner can allow this return, with a reason.
            </p>
            <div className="field">
              <label htmlFor="return-override">Owner’s reason</label>
              <input
                id="return-override"
                className="input"
                maxLength={300}
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
              />
            </div>
          </div>
        )}
        <div className="form-grid">
          <div className="field">
            <label htmlFor="return-approver">
              {r.financeSale ? 'Approved by (Owner only)' : 'Approved by (Manager / Owner)'}
            </label>
            <select
              id="return-approver"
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
            <label htmlFor="return-pin">PIN</label>
            <input
              id="return-pin"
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
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy || items.length === 0}
            onClick={() => void submit()}
          >
            {busy
              ? 'Saving…'
              : mode === 'EXCHANGE'
                ? diff && diff.greaterThan(0)
                  ? `Complete exchange (customer pays ${formatMoney(diff.toFixed(2))})`
                  : 'Complete exchange'
                : 'Complete return & print credit note'}
          </button>
        </div>
        {me.permissions.includes('SALE_CREATE') ? null : (
          <p className="muted small">
            You can see returns; a sale permission is needed to exchange.
          </p>
        )}
      </section>
    </div>
  );
}

/** The items the customer takes instead (Exchange.dc.html "Customer is taking instead"). */
function ExchangePicker({
  lines,
  onChange,
  problems,
}: {
  lines: (CartLine & { name: string })[];
  onChange: (lines: (CartLine & { name: string })[]) => void;
  problems: string[];
}) {
  const catalog = useCatalog();
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const found = q
    ? (catalog.data ?? [])
        .filter((t) =>
          `${t.name} ${t.variant} ${t.kind === 'ITEM' ? t.code : t.pieces.map((x) => x.code).join(' ')}`
            .toLowerCase()
            .includes(q),
        )
        .slice(0, 8)
    : [];
  const fulfilment = (i: number, f: Fulfilment) =>
    onChange(lines.map((l, k) => (k === i ? { ...l, fulfilment: f } : l)));
  return (
    <div className="stack">
      <label className="label strong" htmlFor="exchange-search">
        Customer is taking instead — search new product
      </label>
      <input
        id="exchange-search"
        className="input"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {found.length > 0 && (
        <ul className="pick-list">
          {found.map((t) => (
            <li key={t.key}>
              <button
                type="button"
                className="btn btn--sm"
                disabled={t.available < 1}
                onClick={() => {
                  setSearch('');
                  onChange([
                    ...lines,
                    t.kind === 'ITEM'
                      ? {
                          kind: 'ITEM',
                          skuId: t.skuId,
                          quantity: 1,
                          discount: null,
                          fulfilment: 'PICKUP',
                          name: `${t.name} · ${t.variant} · ${t.code}`,
                        }
                      : {
                          kind: 'SET',
                          variantId: t.variantId,
                          removedSetItemIds: [],
                          setItemQuantities: [],
                          quantity: 1,
                          discount: null,
                          fulfilment: 'PICKUP',
                          name: `${t.name} · ${t.variant}`,
                        },
                  ]);
                }}
              >
                Add
              </button>{' '}
              {t.name} · {t.kind === 'ITEM' ? `${t.variant} · ${t.code}` : `Set · ${t.variant}`} ·{' '}
              {formatMoney(t.price)} {t.available < 1 ? '(out of stock)' : ''}
            </li>
          ))}
        </ul>
      )}
      {lines.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>New item</th>
              <th>Customer takes it by</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>{l.name}</td>
                <td>
                  <select
                    className="input"
                    aria-label={`Fulfilment ${l.name}`}
                    value={l.fulfilment}
                    onChange={(e) => fulfilment(i, e.target.value as Fulfilment)}
                  >
                    <option value="PICKUP">Pickup</option>
                    <option value="DELIVERY">Delivery</option>
                  </select>
                </td>
                <td className="num">
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => onChange(lines.filter((_, k) => k !== i))}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {problems.length > 0 && <p className="alert alert--danger">{problems.join(' ')}</p>}
    </div>
  );
}
