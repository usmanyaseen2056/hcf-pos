import {
  allocateSupplierPayment,
  formatMoney,
  money,
  percentOf,
  purchaseTotals,
  type MoneyInput,
} from '@hcf/core';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import { Dialog } from '../components/Dialog';
import { ListTable } from '../components/ListTable';
import { amountText, wholeNumber } from '../numbers';
import { usePublicSettings } from '../api/session';
import { LoadState } from '../settings/common';
import { formatLogTime, shopToday } from '../time';
import {
  BILL_STATUS,
  useGstPct,
  useLedger,
  usePaymentsTo,
  useSupplierFiles,
  useSuppliers,
  type Ledger,
  type ReceiptToBill,
  type Returnable,
  type SupplierRow,
} from './api';
import { PurchasingTabs, useRefreshPurchasing } from './PurchasingPages';

const MONEY = /^\d{1,8}(\.\d{1,2})?$/;
/** Today in the shop's time zone (from Settings), for date fields. */
function useToday() {
  return shopToday(new Date(), usePublicSettings().data?.timeZone);
}
const owes = (balance: string) =>
  money(balance).isNegative()
    ? `${formatMoney(money(balance).negated())} credit`
    : formatMoney(balance);

/** Suppliers (docs/screens/Suppliers.dc.html): balances, bills, payments and returns. */
export function SuppliersPage() {
  const [search, setSearch] = useState('');
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState<SupplierRow | 'new' | null>(null);
  const list = useSuppliers(search.trim());
  const selected = params.get('id');
  const t = list.data?.totals;
  const row = list.data?.suppliers.find((s) => s.id === selected) ?? null;
  return (
    <div className="stack-lg">
      <PurchasingTabs />
      <div className="row no-print">
        <input
          className="input"
          type="search"
          aria-label="Search supplier"
          placeholder="Search supplier"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="button" className="btn btn--primary" onClick={() => setEditing('new')}>
          Add supplier
        </button>
      </div>
      <div className="stats">
        <section className="card stat">
          <p className="muted stat__label">We owe</p>
          <p className="stat__value" data-testid="we-owe">
            {t ? formatMoney(t.weOwe) : '…'}
          </p>
          <p className="muted small stat__note">
            {t ? `${t.unpaidBills} unpaid bill${t.unpaidBills === 1 ? '' : 's'}` : ''}
          </p>
        </section>
        <section className="card stat">
          <p className="muted stat__label">Paid this month</p>
          <p className="stat__value">{t ? formatMoney(t.paidThisMonth) : '…'}</p>
        </section>
        <section className="card stat">
          <p className="muted stat__label">Open POs</p>
          <p className="stat__value">{t ? t.openOrders : '…'}</p>
        </section>
      </div>
      <div className="two-col two-col--list-first">
        <section className="card card--list">
          {!list.data ? (
            <LoadState query={list} />
          ) : (
            <ListTable
              label="Suppliers"
              count={list.data.suppliers.length}
              noun="supplier"
              head={
                <tr>
                  <th>Company</th>
                  <th className="num">Balance</th>
                </tr>
              }
            >
              {list.data.suppliers.map((s) => (
                <tr key={s.id} aria-selected={s.id === selected}>
                  <td>
                    <button
                      type="button"
                      className="link-button"
                      data-testid={`supplier-${s.name}`}
                      onClick={() => setParams({ id: s.id })}
                    >
                      {s.name}
                    </button>
                    <span className="cell-sub">
                      {[s.contactName, s.notes, s.isActive ? null : 'Inactive']
                        .filter(Boolean)
                        .join(' · ') || ' '}
                    </span>
                  </td>
                  <td className="num">{owes(s.balance)}</td>
                </tr>
              ))}
            </ListTable>
          )}
        </section>
        <div>
          {selected ? (
            <SupplierLedger
              key={selected}
              id={selected}
              row={row}
              billFor={params.get('bill')}
              onEdit={() => row && setEditing(row)}
            />
          ) : (
            <section className="card">
              <p className="muted">Choose a supplier to see their ledger, bills and returns.</p>
            </section>
          )}
        </div>
      </div>
      {editing && (
        <SupplierDialog
          supplier={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(id) => {
            setEditing(null);
            setParams({ id });
          }}
        />
      )}
    </div>
  );
}

type SupplierTab = 'ledger' | 'bills' | 'payments' | 'files';

function SupplierLedger({
  id,
  row,
  billFor,
  onEdit,
}: {
  id: string;
  row: SupplierRow | null;
  billFor: string | null;
  onEdit: () => void;
}) {
  const q = useLedger(id);
  const files = useSupplierFiles(id);
  const [dialog, setDialog] = useState<'pay' | 'bill' | 'return' | 'file' | null>(
    billFor ? 'bill' : null,
  );
  const [tab, setTab] = useState<SupplierTab>('ledger');
  const [newFileId, setNewFileId] = useState<string | null>(null);
  const refresh = useRefreshPurchasing();
  const [error, setError] = useState<string | null>(null);
  if (!q.data)
    return (
      <section className="card">
        <LoadState query={q} />
      </section>
    );
  const l = q.data;
  const voidBill = async (b: Ledger['bills'][number]) => {
    const reason = window.prompt(`Why is bill ${b.supplierBillNo} void? (e.g. "Typed twice")`);
    if (!reason) return;
    setError(null);
    try {
      await api(`/purchasing/bills/${b.id}/void`, { method: 'POST', body: { reason } });
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <section className="card stack" aria-label={`Supplier ledger ${l.supplier.name}`}>
      <div className="row">
        <div style={{ flex: 1 }}>
          <h2 className="card__title" style={{ margin: 0 }}>
            Supplier ledger · {l.supplier.name}
          </h2>
          {row?.contactName && (
            <span className="muted small" data-testid="supplier-contact">
              Contact: {[row.contactName, row.phone].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>
        <button type="button" className="btn btn--small" onClick={onEdit} disabled={!row}>
          Edit details
        </button>
        <button
          type="button"
          className="btn btn--small"
          data-testid="supplier-add-file"
          onClick={() => setDialog('file')}
        >
          Add file
        </button>
      </div>
      <div className="row">
        <button
          type="button"
          className="btn btn--primary"
          data-testid="supplier-pay"
          onClick={() => setDialog('pay')}
        >
          Record payment
        </button>
        <button
          type="button"
          className="btn"
          data-testid="supplier-bill"
          onClick={() => setDialog('bill')}
        >
          Enter bill
        </button>
        <button
          type="button"
          className="btn"
          data-testid="supplier-return"
          onClick={() => setDialog('return')}
        >
          Return items
        </button>
        <Link className="btn" to={`/purchases/orders/new?supplier=${l.supplier.id}`}>
          New purchase order
        </Link>
      </div>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <p className="strong" style={{ margin: 0 }}>
        {money(l.balance).isNegative() ? 'The supplier owes us (credit)' : 'We owe'}{' '}
        <span data-testid="supplier-balance">{formatMoney(money(l.balance).abs())}</span>
      </p>
      <nav className="tabs" role="tablist" aria-label="Supplier sections">
        {(
          [
            ['ledger', 'Ledger'],
            ['bills', 'Bills'],
            ['payments', 'Payments'],
            ['files', `Files (${(files.data ?? []).filter((f) => f.isActive).length})`],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            className="tabs__tab tabs__button"
            aria-selected={tab === value}
            aria-current={tab === value ? 'page' : undefined}
            onClick={() => setTab(value)}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === 'ledger' && (
        <>
          <table className="table" aria-label="Ledger">
            <thead>
              <tr>
                <th>Date</th>
                <th>Document</th>
                <th className="num">Bill</th>
                <th className="num">Paid</th>
                <th className="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              {l.entries.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    No bills, payments or returns yet.
                  </td>
                </tr>
              )}
              {l.entries.map((e) => (
                <tr key={`${e.kind}-${e.id}`} className={e.void ? 'muted' : undefined}>
                  <td className="nowrap">{e.date}</td>
                  <td>{e.document}</td>
                  <td className="num">{e.bill ? formatMoney(e.bill) : ''}</td>
                  <td className="num">
                    {e.paid
                      ? e.kind === 'RETURN'
                        ? `−${formatMoney(e.paid)} credit`
                        : formatMoney(e.paid)
                      : ''}
                  </td>
                  <td className="num">{owes(e.balance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="strong">
                <td colSpan={4}>
                  {money(l.balance).isNegative() ? 'The supplier owes us (credit)' : 'We owe'}
                </td>
                <td className="num">{formatMoney(money(l.balance).abs())}</td>
              </tr>
            </tfoot>
          </table>
          {money(l.unusedCredit).greaterThan(0) && (
            <p className="muted small" style={{ margin: 0 }}>
              {formatMoney(l.unusedCredit)} supplier credit is not on a bill yet: it is used by the
              next bill you enter.
            </p>
          )}
        </>
      )}
      {tab === 'bills' &&
        (l.bills.length === 0 ? (
          <p className="muted">No bills yet.</p>
        ) : (
          <table className="table" aria-label="Bills">
            <thead>
              <tr>
                <th>Bill</th>
                <th>Date</th>
                <th className="num">Total</th>
                <th className="num">Paid</th>
                <th className="num">Credit</th>
                <th className="num">Open</th>
                <th>Status</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {l.bills.map((b) => (
                <tr key={b.id}>
                  <td>
                    <span className="strong">{b.supplierBillNo}</span>
                    {b.po && <span className="cell-sub">{b.po}</span>}
                  </td>
                  <td className="nowrap">
                    {b.billDate}
                    {b.dueDate && <span className="cell-sub">Due {b.dueDate}</span>}
                  </td>
                  <td className="num">
                    {formatMoney(b.total)}
                    <span className="cell-sub">GST {formatMoney(b.taxTotal)}</span>
                  </td>
                  <td className="num">{formatMoney(b.paid)}</td>
                  <td className="num">{formatMoney(b.credited)}</td>
                  <td className="num">{formatMoney(b.open)}</td>
                  <td>
                    <span
                      className={`pill ${BILL_STATUS[b.status].pill}`}
                      data-testid={`bill-status-${b.supplierBillNo}`}
                    >
                      {BILL_STATUS[b.status].label}
                    </span>
                  </td>
                  <td>
                    {b.status === 'OPEN' && b.paid === '0.00' && b.credited === '0.00' && (
                      <button
                        type="button"
                        className="btn btn--small"
                        onClick={() => void voidBill(b)}
                      >
                        Void
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      {tab === 'payments' && <SupplierPayments supplierId={l.supplier.id} />}
      {tab === 'files' && (
        <SupplierFiles
          supplierId={l.supplier.id}
          highlight={newFileId}
          onAdd={() => setDialog('file')}
        />
      )}
      {dialog === 'file' && (
        <AddFileDialog
          supplierId={l.supplier.id}
          supplierName={l.supplier.name}
          onClose={() => setDialog(null)}
          onSaved={(fileId) => {
            setDialog(null);
            setNewFileId(fileId);
            setTab('files');
          }}
        />
      )}
      {dialog === 'pay' && <PaymentDialog ledger={l} onClose={() => setDialog(null)} />}
      {dialog === 'bill' && (
        <BillDialog ledger={l} receiptId={billFor} onClose={() => setDialog(null)} />
      )}
      {dialog === 'return' && <ReturnDialog ledger={l} onClose={() => setDialog(null)} />}
    </section>
  );
}

/** Every payment to this supplier (client request 5): date, amount, method, reference, by whom. */
function SupplierPayments({ supplierId }: { supplierId: string }) {
  const q = usePaymentsTo(supplierId);
  return (
    <section className="stack" aria-label="Payments">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3 className="card__title" style={{ margin: 0 }}>
          Payments
        </h3>
        {q.data && (
          <span className="strong" data-testid="supplier-total-paid">
            Total paid {formatMoney(q.data.totalPaid)}
          </span>
        )}
      </div>
      {!q.data ? (
        <LoadState query={q} />
      ) : q.data.payments.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>
          No payments to this supplier yet.
        </p>
      ) : (
        <table className="table" aria-label="Payments to this supplier">
          <thead>
            <tr>
              <th>Date</th>
              <th className="num">Amount</th>
              <th>Method</th>
              <th>Reference</th>
              <th>For bills</th>
              <th>Recorded by</th>
            </tr>
          </thead>
          <tbody>
            {q.data.payments.map((p) => (
              <tr key={p.id}>
                <td className="nowrap">{p.date}</td>
                <td className="num">{formatMoney(p.amount)}</td>
                <td>{p.method}</td>
                <td>{p.reference ?? '—'}</td>
                <td>{p.bills.join(', ') || '—'}</td>
                <td>{p.by}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="strong">
              <td>Total paid</td>
              <td className="num">{formatMoney(q.data.totalPaid)}</td>
              <td colSpan={4} />
            </tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}

/** "1.4 MB" / "820 KB". */
const fileSize = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const FILE_ACCEPT =
  '.pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

/**
 * Files kept on the supplier (client request 6): their list of goods, price lists… Opened or
 * downloaded any time; deactivated, never deleted.
 */
function SupplierFiles({
  supplierId,
  highlight,
  onAdd,
}: {
  supplierId: string;
  /** The file just added: shown first and marked "New" (client 2026-12-12). */
  highlight: string | null;
  onAdd: () => void;
}) {
  const q = useSupplierFiles(supplierId);
  const { data: settings } = usePublicSettings();
  const timeZone = settings?.timeZone;
  const refresh = useRefreshPurchasing();
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setActive = async (id: string, isActive: boolean) => {
    setError(null);
    try {
      await api(`/purchasing/supplier-files/${id}/active`, { method: 'POST', body: { isActive } });
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const rows = (q.data ?? []).filter((f) => showAll || f.isActive);
  const hidden = (q.data ?? []).filter((f) => !f.isActive).length;
  const when = (iso: string) => formatLogTime(new Date(iso), timeZone).slice(0, 16);
  return (
    <section className="stack" aria-label="Files">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3 className="card__title" style={{ margin: 0 }}>
          Files
        </h3>
        <div className="row">
          {hidden > 0 && (
            <label className="checkbox small">
              <input
                type="checkbox"
                checked={showAll}
                onChange={(e) => setShowAll(e.target.checked)}
              />
              Show deactivated ({hidden})
            </label>
          )}
          <button type="button" className="btn btn--primary btn--small" onClick={onAdd}>
            Add file
          </button>
        </div>
      </div>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      {!q.data ? (
        <LoadState query={q} />
      ) : rows.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>
          No files yet.
        </p>
      ) : (
        <table className="table" aria-label="Supplier files">
          <thead>
            <tr>
              <th>File</th>
              <th>Added</th>
              <th className="num">Size</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {rows.map((f) => (
              <tr
                key={f.id}
                className={
                  [f.isActive ? '' : 'muted', f.id === highlight ? 'row--new' : '']
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                data-testid={f.id === highlight ? 'supplier-file-new' : undefined}
              >
                <td>
                  <a
                    href={`/api/purchasing/supplier-files/${f.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {f.fileName}
                  </a>
                  {f.id === highlight && <span className="pill pill--ok">New</span>}
                  <span className="cell-sub">
                    {[
                      f.note,
                      f.isActive
                        ? null
                        : `Deactivated ${f.deactivatedAt ? when(f.deactivatedAt) : ''} by ${f.deactivatedBy ?? ''}`,
                    ]
                      .filter(Boolean)
                      .join(' · ') || ' '}
                  </span>
                </td>
                <td className="nowrap">
                  {when(f.uploadedAt)}
                  <span className="cell-sub">{f.uploadedBy}</span>
                </td>
                <td className="num">{fileSize(f.sizeBytes)}</td>
                <td className="nowrap">
                  <a
                    className="btn btn--small"
                    href={`/api/purchasing/supplier-files/${f.id}?download=1`}
                    download={f.fileName}
                  >
                    Download
                  </a>{' '}
                  <button
                    type="button"
                    className="btn btn--small"
                    onClick={() => void setActive(f.id, !f.isActive)}
                  >
                    {f.isActive ? 'Deactivate' : 'Show again'}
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

/** "Add file" on the supplier (header or Files tab): a note, then choose the file — it uploads. */
function AddFileDialog({
  supplierId,
  supplierName,
  onClose,
  onSaved,
}: {
  supplierId: string;
  supplierName: string;
  onClose: () => void;
  onSaved: (fileId: string) => void;
}) {
  const refresh = useRefreshPurchasing();
  const input = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upload = async (file: File) => {
    setError(null);
    if (file.size > 20 * 1024 * 1024)
      return setError('This file is too large. Please choose one under 20 MB.');
    setBusy(true);
    try {
      const body = new FormData();
      body.append('file', file);
      if (note.trim()) body.append('note', note.trim());
      const r = await api<{ id: string }>(`/purchasing/suppliers/${supplierId}/files`, {
        method: 'POST',
        body,
      });
      await refresh();
      onSaved(r.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <Dialog title={`Add file · ${supplierName}`} onClose={onClose}>
      <div className="field">
        <label htmlFor="supplier-file-note">Note (optional)</label>
        <input
          id="supplier-file-note"
          className="input"
          placeholder="e.g. Price list 2027"
          maxLength={300}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <input
        ref={input}
        type="file"
        accept={FILE_ACCEPT}
        aria-label="Choose a file to add"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
        }}
      />
      <p className="muted small" style={{ margin: 0 }}>
        PDF, Word, Excel or a JPG/PNG picture, up to 20 MB. Kept on the main PC and in every backup.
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
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          {busy ? 'Saving…' : 'Choose file…'}
        </button>
      </div>
    </Dialog>
  );
}

function Problem({ text }: { text: string | null }) {
  return text ? (
    <p className="alert alert--danger" role="alert">
      {text}
    </p>
  ) : null;
}

function SupplierDialog({
  supplier,
  onClose,
  onSaved,
}: {
  supplier: SupplierRow | null;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const [f, setF] = useState({
    name: supplier?.name ?? '',
    contactName: supplier?.contactName ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    address: supplier?.address ?? '',
    gstNumber: supplier?.gstNumber ?? '',
    notes: supplier?.notes ?? '',
    isActive: supplier?.isActive ?? true,
  });
  const [error, setError] = useState<string | null>(null);
  const refresh = useRefreshPurchasing();
  const save = async () => {
    setError(null);
    try {
      const r = supplier
        ? await api<{ id: string }>(`/purchasing/suppliers/${supplier.id}`, {
            method: 'PUT',
            body: f,
          })
        : await api<{ id: string }>('/purchasing/suppliers', { method: 'POST', body: f });
      await refresh();
      onSaved(r.id);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const field = (key: keyof typeof f, label: string, type = 'text') => (
    <div className="field">
      <label htmlFor={`sup-${key}`}>{label}</label>
      <input
        id={`sup-${key}`}
        className="input"
        type={type}
        value={f[key] as string}
        onChange={(e) => setF({ ...f, [key]: e.target.value })}
      />
    </div>
  );
  return (
    <Dialog title={supplier ? `Edit ${supplier.name}` : 'Add supplier'} onClose={onClose} wide>
      <div className="form-grid">
        {field('name', 'Company name')}
        {field('contactName', 'Contact person (optional)')}
        {field('phone', 'Phone (optional)', 'tel')}
        {field('email', 'Email for purchase orders (optional)', 'email')}
        {field('address', 'Address (optional)')}
        {field('gstNumber', 'GST number (optional)')}
        <div className="field form-grid__full">
          <label htmlFor="sup-notes">What they supply / notes (optional)</label>
          <input
            id="sup-notes"
            className="input"
            value={f.notes}
            onChange={(e) => setF({ ...f, notes: e.target.value })}
          />
        </div>
      </div>
      {supplier && (
        <label className="checkbox">
          <input
            type="checkbox"
            checked={f.isActive}
            onChange={(e) => setF({ ...f, isActive: e.target.checked })}
          />
          Active (inactive suppliers cannot get new purchase orders)
        </label>
      )}
      <Problem text={error} />
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn--primary" onClick={() => void save()}>
          Save
        </button>
      </div>
    </Dialog>
  );
}

function BillDialog({
  ledger,
  receiptId,
  onClose,
}: {
  ledger: Ledger;
  receiptId: string | null;
  onClose: () => void;
}) {
  const toBill = useQuery({
    queryKey: ['purchasing', 'receipts-to-bill', ledger.supplier.id],
    queryFn: () =>
      api<ReceiptToBill[]>(`/purchasing/suppliers/${ledger.supplier.id}/receipts-to-bill`),
  });
  if (!toBill.data)
    return (
      <Dialog title={`Enter bill · ${ledger.supplier.name}`} onClose={onClose}>
        <LoadState query={toBill} />
      </Dialog>
    );
  return (
    <BillForm ledger={ledger} receipts={toBill.data} receiptId={receiptId} onClose={onClose} />
  );
}

function BillForm({
  ledger,
  receipts,
  receiptId,
  onClose,
}: {
  ledger: Ledger;
  receipts: ReceiptToBill[];
  receiptId: string | null;
  onClose: () => void;
}) {
  const gst = useGstPct();
  const refresh = useRefreshPurchasing();
  const today = useToday();
  // Pre-filled from the delivery this bill is for (the one asked for, or the only one).
  const pick =
    receipts.find((x) => x.id === receiptId) ?? (receipts.length === 1 ? receipts[0] : undefined);
  const [f, setF] = useState({
    goodsReceiptId: pick?.id ?? '',
    supplierBillNo: '',
    billDate: today,
    dueDate: '',
    subtotal: pick?.subtotal ?? '',
    taxTotal: pick?.taxTotal ?? '',
  });
  const [gstTouched, setGstTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const gstPct = gst.data?.gstPct ?? '5';
  const setSubtotal = (v: string) =>
    setF({
      ...f,
      subtotal: v,
      taxTotal: !gstTouched && MONEY.test(v) ? percentOf(v, gstPct).toFixed(2) : f.taxTotal,
    });
  const total =
    MONEY.test(f.subtotal) && MONEY.test(f.taxTotal) ? money(f.subtotal).plus(f.taxTotal) : null;
  const save = async () => {
    setError(null);
    try {
      const r = await api<{ total: string; creditApplied: string }>('/purchasing/bills', {
        method: 'POST',
        body: {
          supplierId: ledger.supplier.id,
          supplierBillNo: f.supplierBillNo,
          goodsReceiptId: f.goodsReceiptId || null,
          billDate: f.billDate,
          dueDate: f.dueDate || null,
          subtotal: f.subtotal,
          taxTotal: f.taxTotal,
        },
      });
      await refresh();
      setDone(
        `Bill ${f.supplierBillNo} saved: ${formatMoney(r.total)}.${
          money(r.creditApplied).greaterThan(0)
            ? ` ${formatMoney(r.creditApplied)} supplier credit was used on it.`
            : ''
        }`,
      );
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Dialog title={`Enter bill · ${ledger.supplier.name}`} onClose={onClose} wide>
      {done ? (
        <p className="alert alert--ok" role="status" data-testid="bill-done">
          {done}
        </p>
      ) : (
        <>
          <div className="form-grid">
            <div className="field form-grid__full">
              <label htmlFor="bill-gr">For goods received (optional)</label>
              <select
                id="bill-gr"
                className="input"
                value={f.goodsReceiptId}
                onChange={(e) => {
                  const r = receipts.find((x) => x.id === e.target.value);
                  setF({
                    ...f,
                    goodsReceiptId: e.target.value,
                    ...(r ? { subtotal: r.subtotal, taxTotal: r.taxTotal } : {}),
                  });
                }}
              >
                <option value="">— not for one delivery</option>
                {receipts.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                    {r.po ? ` (${r.po})` : ''} · {r.date} · {formatMoney(r.total)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="bill-no">Supplier's bill number</label>
              <input
                id="bill-no"
                data-testid="bill-no"
                className="input"
                value={f.supplierBillNo}
                onChange={(e) => setF({ ...f, supplierBillNo: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="bill-date">Bill date</label>
              <input
                id="bill-date"
                className="input"
                type="date"
                value={f.billDate}
                onChange={(e) => setF({ ...f, billDate: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="bill-due">Due date (optional)</label>
              <input
                id="bill-due"
                className="input"
                type="date"
                value={f.dueDate}
                onChange={(e) => setF({ ...f, dueDate: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="bill-subtotal">Amount before GST</label>
              <input
                id="bill-subtotal"
                data-testid="bill-subtotal"
                className="input"
                inputMode="decimal"
                value={f.subtotal}
                onChange={(e) => setSubtotal(amountText(e.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="bill-gst">GST paid (as on the bill)</label>
              <input
                id="bill-gst"
                data-testid="bill-gst"
                className="input"
                inputMode="decimal"
                value={f.taxTotal}
                onChange={(e) => {
                  setGstTouched(true);
                  setF({ ...f, taxTotal: amountText(e.target.value) });
                }}
              />
            </div>
          </div>
          <div className="sum-row sum-row--total">
            <span>Bill total</span>
            <span data-testid="bill-total">{total ? formatMoney(total) : '—'}</span>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            GST is filled in at {gstPct.replace(/\.?0+$/, '')}%; change it if the supplier's bill
            shows a different amount. GST paid is used for the GST report.
          </p>
        </>
      )}
      <Problem text={error} />
      <div className="dialog__actions">
        <button type="button" className="btn" data-testid="bill-close" onClick={onClose}>
          {done ? 'Close' : 'Cancel'}
        </button>
        {!done && (
          <button
            data-testid="bill-save"
            type="button"
            className="btn btn--primary"
            onClick={() => void save()}
          >
            Save bill
          </button>
        )}
      </div>
    </Dialog>
  );
}

const METHODS = [
  ['ETRANSFER', 'e-Transfer'],
  ['CARD', 'Card'],
  ['CASH', 'Cash'],
  ['CHEQUE', 'Cheque'],
] as const;

function PaymentDialog({ ledger, onClose }: { ledger: Ledger; onClose: () => void }) {
  const refresh = useRefreshPurchasing();
  const bills = [...ledger.openBills].sort((a, b) => a.billDate.localeCompare(b.billDate));
  const [ticked, setTicked] = useState<string[]>(bills.map((b) => b.id));
  const [method, setMethod] = useState<(typeof METHODS)[number][0]>('ETRANSFER');
  const [amount, setAmount] = useState('');
  const today = useToday();
  const [paidAt, setPaidAt] = useState(today);
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const chosen = bills.filter((b) => ticked.includes(b.id));
  const owed = chosen.reduce((t, b) => t.plus(b.open), money('0'));
  let parts: string[] | null = null;
  let problem: string | null = null;
  if (MONEY.test(amount) && money(amount).greaterThan(0) && chosen.length) {
    try {
      parts = allocateSupplierPayment(
        amount,
        chosen.map((b) => b.open as MoneyInput),
      ).map((p) => p.toFixed(2));
    } catch (e) {
      problem = errorMessage(e);
    }
  }
  const save = async () => {
    setError(null);
    try {
      await api('/purchasing/payments', {
        method: 'POST',
        body: {
          supplierId: ledger.supplier.id,
          paidAt,
          method,
          amount,
          reference: reference.trim() || null,
          billIds: chosen.map((b) => b.id),
        },
      });
      await refresh();
      setDone(`Payment of ${formatMoney(amount)} saved.`);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Dialog title={`Record payment · ${ledger.supplier.name}`} onClose={onClose} wide>
      {done ? (
        <p className="alert alert--ok" role="status" data-testid="payment-done">
          {done}
        </p>
      ) : bills.length === 0 ? (
        <p className="muted">There is no unpaid bill. Enter the supplier's bill first.</p>
      ) : (
        <>
          <table className="table" aria-label="Unpaid bills">
            <thead>
              <tr>
                <th>Pay</th>
                <th>Bill</th>
                <th>Date</th>
                <th className="num">Open</th>
                <th className="num">This payment</th>
              </tr>
            </thead>
            <tbody>
              {bills.map((b) => {
                const k = chosen.findIndex((x) => x.id === b.id);
                return (
                  <tr key={b.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Pay bill ${b.supplierBillNo}`}
                        checked={ticked.includes(b.id)}
                        onChange={(e) =>
                          setTicked(
                            e.target.checked ? [...ticked, b.id] : ticked.filter((x) => x !== b.id),
                          )
                        }
                      />
                    </td>
                    <td className="strong">{b.supplierBillNo}</td>
                    <td>{b.billDate}</td>
                    <td className="num">{formatMoney(b.open)}</td>
                    <td className="num">{parts && k >= 0 ? formatMoney(parts[k]!) : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="choice-group" role="group" aria-label="Paid with">
            {METHODS.map(([value, label]) => (
              <button
                key={value}
                type="button"
                className="choice"
                data-testid={`pay-method-${value}`}
                aria-pressed={method === value}
                onClick={() => setMethod(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="sp-amount">Amount paid</label>
              <input
                id="sp-amount"
                data-testid="pay-amount"
                className="input"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(amountText(e.target.value))}
              />
              <span className="muted small">Owed on the ticked bills: {formatMoney(owed)}</span>
            </div>
            <div className="field">
              <label htmlFor="sp-date">Date paid</label>
              <input
                id="sp-date"
                className="input"
                type="date"
                value={paidAt}
                onChange={(e) => setPaidAt(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="sp-ref">Reference / cheque number (optional)</label>
              <input
                id="sp-ref"
                className="input"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </div>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            The payment is shared over the ticked bills, oldest first. It cannot be more than what
            is owed on them.
          </p>
          <Problem text={problem} />
        </>
      )}
      <Problem text={error} />
      <div className="dialog__actions">
        <button type="button" className="btn" data-testid="pay-close" onClick={onClose}>
          {done ? 'Close' : 'Cancel'}
        </button>
        {!done && bills.length > 0 && (
          <button
            data-testid="pay-save"
            type="button"
            className="btn btn--primary"
            disabled={!parts}
            onClick={() => void save()}
          >
            Save payment
          </button>
        )}
      </div>
    </Dialog>
  );
}

function ReturnDialog({ ledger, onClose }: { ledger: Ledger; onClose: () => void }) {
  const refresh = useRefreshPurchasing();
  const gst = useGstPct();
  const returnable = useQuery({
    queryKey: ['purchasing', 'returnable', ledger.supplier.id],
    queryFn: () => api<Returnable[]>(`/purchasing/suppliers/${ledger.supplier.id}/returnable`),
  });
  const stock = returnable.data ?? null;
  const [qty, setQty] = useState<Record<string, string>>({});
  const [cost, setCost] = useState<Record<string, string>>({});
  const [billId, setBillId] = useState(
    [...ledger.openBills].sort((a, b) => a.billDate.localeCompare(b.billDate))[0]?.id ?? '',
  );
  const [taxTotal, setTaxTotal] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const key = (r: Returnable) => `${r.skuId}|${r.locationId}|${r.condition}`;
  const lines = (stock ?? [])
    .map((r) => ({ r, q: Number(qty[key(r)] || 0), c: cost[key(r)] ?? r.unitCost }))
    .filter((x) => x.q > 0);
  const valid = lines.length > 0 && lines.every((x) => MONEY.test(x.c));
  const t = valid
    ? purchaseTotals(
        lines.map((x) => ({ quantity: x.q, unitCost: x.c })),
        gst.data?.gstPct ?? '5',
      )
    : null;
  const gstShown = taxTotal ?? t?.gst.toFixed(2) ?? '';
  const credit = t && MONEY.test(gstShown) ? t.subtotal.plus(gstShown) : null;
  const save = async () => {
    setError(null);
    try {
      const r = await api<{
        label: string;
        credit: string;
        applied: { bill: string; amount: string }[];
        left: string;
      }>('/purchasing/returns', {
        method: 'POST',
        body: {
          supplierId: ledger.supplier.id,
          billId: billId || null,
          taxTotal: taxTotal ?? null,
          note: note.trim() || null,
          lines: lines.map((x) => ({
            skuId: x.r.skuId,
            locationId: x.r.locationId,
            condition: x.r.condition,
            quantity: x.q,
            unitCost: x.c,
          })),
        },
      });
      await refresh();
      setDone(
        `${r.label} saved: credit ${formatMoney(r.credit)}${
          r.applied.length
            ? ` on bill ${r.applied.map((a) => `${a.bill} (${formatMoney(a.amount)})`).join(', ')}`
            : ''
        }.${money(r.left).greaterThan(0) ? ` ${formatMoney(r.left)} is kept as supplier credit for the next bill.` : ''}`,
      );
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Dialog title={`Return items to ${ledger.supplier.name}`} onClose={onClose} wide>
      {done ? (
        <p className="alert alert--ok" role="status" data-testid="return-done">
          {done}
        </p>
      ) : (
        <>
          {!stock && <LoadState query={returnable} />}
          {stock && stock.length === 0 && (
            <p className="muted">Nothing of this supplier is in stock.</p>
          )}
          {stock && stock.length > 0 && (
            <table className="table" aria-label="Items to return">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Where</th>
                  <th className="num">In stock</th>
                  <th className="num">Return</th>
                  <th className="num">Cost each</th>
                </tr>
              </thead>
              <tbody>
                {stock.map((r) => (
                  <tr key={key(r)}>
                    <td>
                      <span className="strong">{r.item}</span>
                      <span className="cell-sub">
                        {r.variant} · {r.code}
                      </span>
                    </td>
                    <td>
                      {r.location}{' '}
                      {r.condition === 'DAMAGED' && (
                        <span className="pill pill--danger">Damaged</span>
                      )}
                    </td>
                    <td className="num">{r.quantity}</td>
                    <td className="num">
                      <input
                        className="input qty-input"
                        inputMode="numeric"
                        aria-label={`Return ${r.code} ${r.location} ${r.condition === 'DAMAGED' ? 'damaged' : 'good'}`}
                        data-testid={`return-qty-${r.code}-${r.location}-${r.condition}`}
                        value={qty[key(r)] ?? ''}
                        onChange={(e) => setQty({ ...qty, [key(r)]: wholeNumber(e.target.value) })}
                      />
                    </td>
                    <td className="num">
                      <input
                        className="input qty-input"
                        style={{ width: 110 }}
                        inputMode="decimal"
                        aria-label={`Cost ${r.code} ${r.location}`}
                        value={cost[key(r)] ?? r.unitCost}
                        onChange={(e) => setCost({ ...cost, [key(r)]: amountText(e.target.value) })}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="form-grid">
            <div className="field">
              <label htmlFor="sr-bill">Use the credit on bill</label>
              <select
                id="sr-bill"
                className="input"
                value={billId}
                onChange={(e) => setBillId(e.target.value)}
              >
                <option value="">— keep as supplier credit</option>
                {ledger.openBills.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.supplierBillNo} · {b.billDate} · open {formatMoney(b.open)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="sr-gst">GST on the credit</label>
              <input
                id="sr-gst"
                className="input"
                inputMode="decimal"
                value={gstShown}
                onChange={(e) => setTaxTotal(amountText(e.target.value))}
              />
            </div>
            <div className="field form-grid__full">
              <label htmlFor="sr-note">Why (optional)</label>
              <input
                id="sr-note"
                className="input"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>
          <div className="sum-row">
            <span>Amount (cost)</span>
            <span>{t ? formatMoney(t.subtotal) : '—'}</span>
          </div>
          <div className="sum-row sum-row--total">
            <span>Supplier credit (incl. GST)</span>
            <span data-testid="return-credit">{credit ? formatMoney(credit) : '—'}</span>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            The items leave stock now. The credit lowers what you owe: first on the chosen bill,
            then on other unpaid bills; anything left is used by the next bill.
          </p>
        </>
      )}
      <Problem text={error} />
      <div className="dialog__actions">
        <button type="button" className="btn" data-testid="return-close" onClick={onClose}>
          {done ? 'Close' : 'Cancel'}
        </button>
        {!done && (
          <button
            data-testid="return-save"
            type="button"
            className="btn btn--primary"
            disabled={!credit}
            onClick={() => void save()}
          >
            Return items
          </button>
        )}
      </div>
    </Dialog>
  );
}
