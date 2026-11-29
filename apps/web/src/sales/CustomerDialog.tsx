import { normalizePostalCode } from '@hcf/core';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api/client';
import { Dialog } from '../components/Dialog';
import { customerTypeLabel, useCustomers, type CustomerSummary } from './api';

/** Address suggestions while typing (only when the shop set it up and the internet works). */
export function useAddressSuggestions(text: string) {
  const [list, setList] = useState<
    { line1: string; city: string; province: string; postalCode: string }[]
  >([]);
  const [attribution, setAttribution] = useState<string | null>(null);
  useEffect(() => {
    if (text.trim().length < 4) return;
    const timer = setTimeout(() => {
      api<{ enabled: boolean; suggestions: typeof list; attribution?: string }>(
        `/addresses/suggest?q=${encodeURIComponent(text)}`,
        { background: true },
      )
        .then((r) => {
          setList(r.enabled ? r.suggestions : []);
          setAttribution(r.attribution ?? null);
        })
        .catch(() => setList([]));
    }, 350);
    return () => clearTimeout(timer);
  }, [text]);
  return { suggestions: text.trim().length < 4 ? [] : list, attribution };
}

export interface NewCustomerFields {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  type: CustomerSummary['type'];
  line1: string;
  city: string;
  province: string;
  postalCode: string;
}

const blank: NewCustomerFields = {
  firstName: '',
  lastName: '',
  phone: '',
  email: '',
  type: 'REGULAR',
  line1: '',
  city: 'Calgary',
  province: 'AB',
  postalCode: '',
};

/**
 * Choose the customer of a sale: search, or add a new one (QuickCustomer mock-up) with the
 * "already exists" warning on the same phone or email.
 */
export function CustomerDialog({
  onClose,
  onChosen,
}: {
  onClose: () => void;
  onChosen: (c: CustomerSummary) => void;
}) {
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const list = useCustomers(search.trim());
  return (
    <Dialog title={adding ? 'Add new customer' : 'Choose the customer'} onClose={onClose} wide>
      {adding ? (
        <NewCustomerForm onCancel={() => setAdding(false)} onSaved={onChosen} />
      ) : (
        <>
          <div className="row">
            <input
              className="input"
              type="search"
              aria-label="Search customers"
              placeholder="Search by name, phone or email"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button type="button" className="btn btn--primary" onClick={() => setAdding(true)}>
              Add new customer
            </button>
          </div>
          <div className="stack" style={{ maxHeight: 360, overflowY: 'auto' }}>
            {list.data?.length === 0 && <p className="muted">No customer found.</p>}
            {list.data?.map((c) => (
              <button key={c.id} type="button" className="choice" onClick={() => onChosen(c)}>
                <span className="strong">{c.name}</span>{' '}
                <span className="muted small">
                  {[c.phone, c.email, customerTypeLabel(c.type)].filter(Boolean).join(' · ')}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </Dialog>
  );
}

export function NewCustomerForm({
  onCancel,
  onSaved,
}: {
  onCancel: () => void;
  onSaved: (c: CustomerSummary) => void;
}) {
  const [f, setF] = useState<NewCustomerFields>(blank);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dupes, setDupes] = useState<CustomerSummary[]>([]);
  const qc = useQueryClient();
  const { suggestions, attribution } = useAddressSuggestions(f.line1);
  const set = (patch: Partial<NewCustomerFields>) => setF((x) => ({ ...x, ...patch }));

  // The duplicate warning, while the phone or email is typed.
  useEffect(() => {
    const phone = f.phone.replace(/\D/g, '');
    if (phone.length < 7 && !f.email.includes('@')) return;
    const timer = setTimeout(() => {
      const q = new URLSearchParams({
        ...(phone.length >= 7 ? { phone: f.phone } : {}),
        ...(f.email.includes('@') ? { email: f.email } : {}),
      });
      api<CustomerSummary[]>(`/customers/duplicates?${q.toString()}`)
        .then(setDupes)
        .catch(() => setDupes([]));
    }, 300);
    return () => clearTimeout(timer);
  }, [f.phone, f.email]);
  const shownDupes = f.phone.replace(/\D/g, '').length >= 7 || f.email.includes('@') ? dupes : [];

  const save = async () => {
    setError(null);
    if (!f.firstName.trim()) return setError('Write the first name.');
    const hasAddress = f.line1.trim() !== '';
    if (hasAddress && !normalizePostalCode(f.postalCode))
      return setError('The postal code must look like A1A 1A1 (e.g. T2X 0A1).');
    setSaving(true);
    try {
      const saved = await api<{ id: string }>('/customers', {
        method: 'POST',
        body: {
          firstName: f.firstName,
          lastName: f.lastName || null,
          phone: f.phone || null,
          email: f.email || null,
          type: f.type,
          addresses: hasAddress
            ? [
                {
                  label: 'Home',
                  line1: f.line1,
                  city: f.city,
                  province: f.province,
                  postalCode: f.postalCode,
                  isDefault: true,
                },
              ]
            : [],
        },
      });
      await qc.invalidateQueries({ queryKey: ['customers'] });
      const [chosen] = await api<CustomerSummary[]>(
        `/customers?search=${encodeURIComponent(`${f.firstName} ${f.lastName}`.trim())}`,
      );
      onSaved(chosen?.id === saved.id ? chosen : { ...(chosen as CustomerSummary), id: saved.id });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="stack">
      <div className="form-grid">
        <div className="field">
          <label htmlFor="nc-first">First name</label>
          <input
            id="nc-first"
            className="input"
            value={f.firstName}
            onChange={(e) => set({ firstName: e.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="nc-last">Last name</label>
          <input
            id="nc-last"
            className="input"
            value={f.lastName}
            onChange={(e) => set({ lastName: e.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="nc-phone">Phone</label>
          <input
            id="nc-phone"
            className="input"
            inputMode="tel"
            value={f.phone}
            onChange={(e) => set({ phone: e.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="nc-email">Email (optional)</label>
          <input
            id="nc-email"
            className="input"
            type="email"
            value={f.email}
            onChange={(e) => set({ email: e.target.value })}
          />
        </div>
        <div className="field form-grid__full">
          <label htmlFor="nc-address">Address — start typing</label>
          <input
            id="nc-address"
            className="input"
            value={f.line1}
            onChange={(e) => set({ line1: e.target.value })}
          />
          {suggestions.length > 0 && (
            <div className="stack">
              {suggestions.map((s) => (
                <button
                  key={`${s.line1}${s.postalCode}`}
                  type="button"
                  className="choice small"
                  onClick={() =>
                    set({
                      line1: s.line1,
                      city: s.city || f.city,
                      province: s.province || f.province,
                      postalCode: s.postalCode,
                    })
                  }
                >
                  {s.line1}, {s.city}, {s.province} {s.postalCode}
                </button>
              ))}
              {attribution && (
                <span className="muted small">
                  Address suggestions {attribution}. You can always type the address by hand.
                </span>
              )}
            </div>
          )}
        </div>
        <div className="field">
          <label htmlFor="nc-city">City</label>
          <input
            id="nc-city"
            className="input"
            value={f.city}
            onChange={(e) => set({ city: e.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="nc-postal">Postal code</label>
          <input
            id="nc-postal"
            className="input"
            placeholder="A1A 1A1"
            value={f.postalCode}
            onChange={(e) => set({ postalCode: e.target.value.toUpperCase() })}
          />
        </div>
        <div className="field">
          <span className="label">Customer type</span>
          <div className="choice-group" role="group" aria-label="Customer type">
            {(['REGULAR', 'WALK_IN', 'CREDIT'] as const).map((t) => (
              <button
                key={t}
                type="button"
                className="choice"
                aria-pressed={f.type === t}
                onClick={() => set({ type: t })}
              >
                {customerTypeLabel(t)}
              </button>
            ))}
          </div>
        </div>
      </div>
      {shownDupes.length > 0 && (
        <p className="alert alert--danger" role="status">
          A customer with this phone number or email already exists:{' '}
          {shownDupes.map((d) => (
            <button key={d.id} type="button" className="link-button" onClick={() => onSaved(d)}>
              {d.name} — use existing
            </button>
          ))}
        </p>
      )}
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={saving}
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : 'Save & use for this sale'}
        </button>
      </div>
    </div>
  );
}
