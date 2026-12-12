import { formatMoney, normalizePostalCode } from '@hcf/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import { usePublicSettings, type Me } from '../api/session';
import { ListTable } from '../components/ListTable';
import { LoadState } from '../settings/common';
import { formatLogTime } from '../time';
import {
  SALE_LISTS,
  customerTypeLabel,
  useCustomer,
  useCustomers,
  type Address,
  type CustomerProfile,
} from './api';
import { NewCustomerForm, useAddressSuggestions } from './CustomerDialog';
import { amountText } from '../numbers';

/** Customers (docs/screens/Customers.dc.html): search, add and view customer accounts. */
export function CustomersPage({ me }: { me: Me }) {
  const [search, setSearch] = useState('');
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const selected = params.get('id');
  const list = useCustomers(search.trim());
  const canEdit = me.permissions.includes('CUSTOMER_MANAGE');
  return (
    <div className="stack-lg">
      <div className="row">
        <input
          className="input"
          type="search"
          aria-label="Search by name, phone or email"
          placeholder="Search by name, phone or email"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {canEdit && (
          <button type="button" className="btn btn--primary" onClick={() => setAdding(true)}>
            Add customer
          </button>
        )}
      </div>
      <div className="two-col">
        <section className="card card--list">
          {!list.data ? (
            <LoadState query={list} />
          ) : (
            <ListTable
              label="Customers"
              count={list.data.length}
              noun="customer"
              head={
                <tr>
                  <th>Name</th>
                  <th>Phone</th>
                  <th>Type</th>
                </tr>
              }
            >
              {list.data.map((c) => (
                <tr key={c.id} aria-selected={c.id === selected}>
                  <td>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => setParams({ id: c.id })}
                    >
                      {c.name}
                    </button>
                    {c.email && <span className="muted small block">{c.email}</span>}
                  </td>
                  <td className="nowrap">{c.phone ?? '—'}</td>
                  <td>{customerTypeLabel(c.type)}</td>
                </tr>
              ))}
            </ListTable>
          )}
        </section>
        <div>
          {adding ? (
            <section className="card stack">
              <h2 className="card__title">Add customer</h2>
              <NewCustomerForm
                onCancel={() => setAdding(false)}
                onSaved={(c) => {
                  setAdding(false);
                  setParams({ id: c.id });
                }}
              />
            </section>
          ) : selected ? (
            <Profile key={selected} id={selected} canEdit={canEdit} />
          ) : (
            <section className="card">
              <p className="muted">Choose a customer to see their details, balance and history.</p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function Profile({ id, canEdit }: { id: string; canEdit: boolean }) {
  const q = useCustomer(id);
  if (!q.data)
    return (
      <section className="card">
        <LoadState query={q} />
      </section>
    );
  return <ProfileForm c={q.data} canEdit={canEdit} />;
}

function ProfileForm({ c, canEdit }: { c: CustomerProfile; canEdit: boolean }) {
  const [f, setF] = useState({
    firstName: c.firstName,
    lastName: c.lastName ?? '',
    phone: c.phone ?? '',
    email: c.email ?? '',
    type: c.type,
    creditLimit: c.creditLimit ?? '',
    marketingConsent: c.marketingConsent,
    notes: c.notes ?? '',
  });
  const [addresses, setAddresses] = useState<Address[]>(c.addresses.length ? c.addresses : []);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const timeZone = usePublicSettings().data?.timeZone;
  const qc = useQueryClient();
  const first = addresses[0];
  const { suggestions, attribution } = useAddressSuggestions(first?.id ? '' : (first?.line1 ?? ''));
  const setAddress = (k: number, patch: Partial<Address>) =>
    setAddresses(addresses.map((a, j) => (j === k ? { ...a, ...patch } : a)));
  const save = async () => {
    setMsg(null);
    for (const a of addresses)
      if (a.line1.trim() && !normalizePostalCode(a.postalCode))
        return setMsg({ ok: false, text: `Postal code "${a.postalCode}" must look like A1A 1A1.` });
    try {
      await api(`/customers/${c.id}`, {
        method: 'PUT',
        body: {
          ...f,
          lastName: f.lastName || null,
          phone: f.phone || null,
          email: f.email || null,
          creditLimit: f.type === 'CREDIT' && f.creditLimit ? f.creditLimit : null,
          notes: f.notes || null,
          isActive: true,
          addresses: addresses
            .filter((a) => a.line1.trim())
            .map(({ text: _t, ...a }) => ({ ...a, line2: a.line2 || null })),
        },
      });
      await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
      setMsg({ ok: true, text: 'Saved.' });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    }
  };
  return (
    <section className="card stack" aria-label="Customer profile">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h2 className="card__title" style={{ margin: 0 }}>
            {c.name}
          </h2>
          <span className="muted small">
            Customer since {formatLogTime(new Date(c.since), timeZone).slice(0, 10)}
          </span>
        </div>
        <Link className="btn btn--primary btn--small" to={`/pos?customer=${c.id}`}>
          New sale for this customer
        </Link>
      </div>
      <div className="stats">
        <div className="card">
          <p className="stat__label muted">Balance owed</p>
          <p className="stat__value" data-testid="customer-balance">
            {formatMoney(c.balanceOwed)}
          </p>
          <p className="stat__note muted small">
            {c.openInvoices} open invoice{c.openInvoices === 1 ? '' : 's'}
          </p>
        </div>
        <div className="card">
          <p className="stat__label muted">Store credit</p>
          <p className="stat__value" data-testid="customer-credit">
            {formatMoney(c.storeCredit)}
          </p>
          <StoreCreditHistory customerId={c.id} timeZone={timeZone ?? 'America/Edmonton'} />
        </div>
        <div className="card">
          <p className="stat__label muted">Total purchases</p>
          <p className="stat__value">{formatMoney(c.totalPurchases)}</p>
        </div>
      </div>
      <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0 }} className="stack">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="cu-first">First name</label>
            <input
              id="cu-first"
              className="input"
              value={f.firstName}
              onChange={(e) => setF({ ...f, firstName: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="cu-last">Last name</label>
            <input
              id="cu-last"
              className="input"
              value={f.lastName}
              onChange={(e) => setF({ ...f, lastName: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="cu-phone">Phone</label>
            <input
              id="cu-phone"
              className="input"
              value={f.phone}
              onChange={(e) => setF({ ...f, phone: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="cu-email">Email</label>
            <input
              id="cu-email"
              className="input"
              type="email"
              value={f.email}
              onChange={(e) => setF({ ...f, email: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="cu-type">Customer type</label>
            <select
              id="cu-type"
              className="input"
              value={f.type}
              onChange={(e) => setF({ ...f, type: e.target.value as typeof f.type })}
            >
              <option value="REGULAR">Regular</option>
              {/* Walk-in is kept only on old records (client 2026-12-11). */}
              {f.type === 'WALK_IN' && <option value="WALK_IN">Walk-in (old)</option>}
              <option value="CREDIT">Credit</option>
            </select>
          </div>
          {f.type === 'CREDIT' && (
            <div className="field">
              <label htmlFor="cu-limit">Credit limit</label>
              <input
                id="cu-limit"
                className="input"
                inputMode="decimal"
                value={f.creditLimit}
                onChange={(e) => setF({ ...f, creditLimit: amountText(e.target.value) })}
              />
            </div>
          )}
        </div>
        {addresses.map((a, k) => (
          <div key={a.id ?? k} className="form-grid">
            <div className="field form-grid__full">
              <label htmlFor={`cu-a${k}`}>
                Address {addresses.length > 1 ? k + 1 : ''} (type to search)
              </label>
              <input
                id={`cu-a${k}`}
                className="input"
                value={a.line1}
                onChange={(e) => setAddress(k, { line1: e.target.value })}
              />
              {k === 0 && suggestions.length > 0 && (
                <div className="stack">
                  {suggestions.map((s) => (
                    <button
                      key={`${s.line1}${s.postalCode}`}
                      type="button"
                      className="choice small"
                      onClick={() => setAddress(0, { ...s })}
                    >
                      {s.line1}, {s.city}, {s.province} {s.postalCode}
                    </button>
                  ))}
                  {attribution && (
                    <span className="muted small">Address suggestions {attribution}.</span>
                  )}
                </div>
              )}
            </div>
            <div className="field">
              <label htmlFor={`cu-c${k}`}>City</label>
              <input
                id={`cu-c${k}`}
                className="input"
                value={a.city}
                onChange={(e) => setAddress(k, { city: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`cu-p${k}`}>Postal code</label>
              <input
                id={`cu-p${k}`}
                className="input"
                value={a.postalCode}
                onChange={(e) => setAddress(k, { postalCode: e.target.value.toUpperCase() })}
              />
            </div>
          </div>
        ))}
        <div>
          <button
            type="button"
            className="btn btn--small"
            onClick={() =>
              setAddresses([
                ...addresses,
                {
                  label: 'Home',
                  line1: '',
                  line2: null,
                  city: 'Calgary',
                  province: 'AB',
                  postalCode: '',
                  isDefault: addresses.length === 0,
                },
              ])
            }
          >
            Add address
          </button>
        </div>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={f.marketingConsent}
            onChange={(e) => setF({ ...f, marketingConsent: e.target.checked })}
          />
          Customer agrees to receive offers by email
        </label>
        {canEdit && (
          <div>
            <button type="button" className="btn btn--primary" onClick={() => void save()}>
              Save changes
            </button>
          </div>
        )}
      </fieldset>
      {msg && (
        <p
          className={`alert ${msg.ok ? 'alert--ok' : 'alert--danger'}`}
          role={msg.ok ? 'status' : 'alert'}
        >
          {msg.text}
        </p>
      )}
      <h3 className="subhead">History</h3>
      <table className="table" aria-label="Customer history">
        <thead>
          <tr>
            <th>Date</th>
            <th>Document</th>
            <th className="num">Amount</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {c.history.length === 0 && (
            <tr>
              <td colSpan={4} className="muted">
                Nothing yet.
              </td>
            </tr>
          )}
          {c.history.map((h) => (
            <tr key={`${h.kind}${h.id}`}>
              <td className="nowrap">{formatLogTime(new Date(h.at), timeZone).slice(0, 10)}</td>
              <td>
                {h.kind === 'INVOICE' ? (
                  <Link to={`/sales/invoices/${h.id}`}>{h.label}</Link>
                ) : h.kind === 'QUOTATION' ? (
                  <Link to={`/sales/quotations/${h.id}`}>{h.label}</Link>
                ) : h.kind === 'ESTIMATE' ? (
                  <Link to={`/sales/estimates/${h.id}`}>{h.label}</Link>
                ) : (
                  h.label
                )}
              </td>
              <td className="num">{formatMoney(h.amount)}</td>
              <td>{h.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const CREDIT_SOURCE: Record<string, string> = {
  CREDIT_NOTE: 'Return',
  OVERPAYMENT: 'Overpayment',
  USED_IN_PAYMENT: 'Used in a payment',
  ADJUSTMENT: 'Paid out / adjustment',
};

/** Every change to the customer's store credit (Phase 07): returns add, payments use it. */
function StoreCreditHistory({ customerId, timeZone }: { customerId: string; timeZone: string }) {
  const [open, setOpen] = useState(false);
  const rows = useQuery({
    queryKey: ['customer', customerId, 'store-credit'],
    queryFn: () =>
      api<{ id: string; at: string; amount: string; source: string; note: string | null }[]>(
        `/customers/${customerId}/store-credit`,
      ),
    enabled: open,
  });
  return (
    <div className="stack">
      <button type="button" className="btn btn--sm" onClick={() => setOpen(!open)}>
        {open ? 'Hide history' : 'History'}
      </button>
      {open &&
        (rows.data?.length === 0 ? (
          <p className="muted small">No store credit yet.</p>
        ) : (
          <table className="table small" data-testid="store-credit-history">
            <tbody>
              {rows.data?.map((r) => (
                <tr key={r.id}>
                  <td>{formatLogTime(new Date(r.at), timeZone).slice(0, 10)}</td>
                  <td>
                    {CREDIT_SOURCE[r.source] ?? r.source}
                    {r.note ? <span className="cell-sub">{r.note}</span> : null}
                  </td>
                  <td className="num">{formatMoney(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
    </div>
  );
}
