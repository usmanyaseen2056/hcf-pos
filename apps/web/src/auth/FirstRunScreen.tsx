/**
 * First-time setup on a fresh install: the Owner, the shop details printed on every document, the
 * logo and the first invoice number. Saved together, so the shop can sell straight away.
 */
import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api/client';
import { Alert, AuthPage, Brand, Field } from './parts';
import { saveWorkstation, type WorkstationChoice } from './workstation';

const MAX_LOGO_BYTES = 2 * 1024 * 1024;

export interface FirstRunValues {
  fullName: string;
  username: string;
  password: string;
  workstationName: string;
  businessName: string;
  gstNumber: string;
  addressLine: string;
  city: string;
  province: string;
  postalCode: string;
  phone: string;
  email: string;
  website: string;
  startingInvoiceNumber: string;
}

const REQUIRED: [keyof FirstRunValues, string][] = [
  ['fullName', 'Owner full name'],
  ['username', 'Sign-in name'],
  ['workstationName', 'Computer name'],
  ['businessName', 'Business name'],
  ['gstNumber', 'GST registration number'],
  ['addressLine', 'Address'],
  ['city', 'City'],
  ['province', 'Province'],
  ['postalCode', 'Postal code'],
];

/** What still has to be filled in or corrected, or null when it can be saved. */
export function firstRunProblem(v: FirstRunValues): string | null {
  const missing = REQUIRED.filter(([k]) => !v[k].trim()).map(([, label]) => label);
  if (missing.length) return `Please fill in: ${missing.join(', ')}.`;
  if (v.password.length < 8) return 'The password needs at least 8 characters.';
  if (v.province.trim().length !== 2) return 'Province: two letters, e.g. AB.';
  if (!/^[1-9]\d{0,8}$/.test(v.startingInvoiceNumber.trim()))
    return 'First invoice number: a whole number, 1 or more.';
  return null;
}

export function FirstRunScreen({ nextInvoiceNumber }: { nextInvoiceNumber: number }) {
  const [v, setV] = useState<FirstRunValues>({
    fullName: '',
    username: '',
    password: '',
    workstationName: 'PC-1',
    businessName: 'Home Comfort Furniture',
    gstNumber: '',
    addressLine: '',
    city: 'Calgary',
    province: 'AB',
    postalCode: '',
    phone: '',
    email: '',
    website: '',
    startingInvoiceNumber: String(nextInvoiceNumber),
  });
  const [logo, setLogo] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [finished, setFinished] = useState('');

  const field = (key: keyof FirstRunValues, label: string, extra: object = {}) => (
    <Field
      id={`setup-${key}`}
      label={label}
      value={v[key]}
      onChange={(value) => setV((old) => ({ ...old, [key]: value }))}
      {...extra}
    />
  );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problem =
      firstRunProblem(v) ??
      (logo && logo.size > MAX_LOGO_BYTES ? 'The logo must be 2 MB or smaller.' : null);
    setError(problem ?? '');
    if (problem) return;
    setSaving(true);
    try {
      await api('/setup/owner', {
        method: 'POST',
        body: {
          fullName: v.fullName,
          username: v.username,
          password: v.password,
          workstationName: v.workstationName,
          business: {
            businessName: v.businessName,
            gstNumber: v.gstNumber,
            addressLine: v.addressLine,
            city: v.city,
            province: v.province,
            postalCode: v.postalCode,
            phone: v.phone,
            email: v.email,
            website: v.website,
          },
          startingInvoiceNumber: Number(v.startingInvoiceNumber),
        },
      });
    } catch (e) {
      setError(errorMessage(e));
      setSaving(false);
      return;
    }
    // Saved. Sign the Owner in on this computer and add the logo (only the Owner may upload it).
    try {
      const pcs = await api<WorkstationChoice[]>('/workstations');
      const pc = pcs.find((x) => x.name === v.workstationName.trim());
      if (pc) saveWorkstation(pc);
      await api('/auth/sign-in', {
        method: 'POST',
        body: {
          username: v.username.trim().toLowerCase(),
          password: v.password,
          workstationId: pc?.id ?? null,
        },
      });
      if (logo) {
        const data = new FormData();
        data.append('logo', logo);
        await api('/settings/logo', { method: 'POST', body: data });
      }
      window.location.reload();
    } catch (e) {
      setFinished(
        `The shop is set up, but the last step did not finish: ${errorMessage(e)} ${
          logo ? 'Add the logo later in Settings → Business.' : ''
        }`,
      );
    }
  };

  if (finished)
    return (
      <AuthPage>
        <Brand subtitle="First-time setup" />
        <section className="card card--auth stack">
          <Alert>{finished}</Alert>
          <button
            type="button"
            className="btn btn--primary btn--main"
            onClick={() => window.location.reload()}
          >
            Continue
          </button>
        </section>
      </AuthPage>
    );

  return (
    <AuthPage>
      <Brand subtitle="First-time setup" />
      <form className="stack" onSubmit={(event) => void submit(event)}>
        <section className="card card--auth stack">
          <h2 className="card__title">1. The Owner</h2>
          <p className="muted">
            This is a one-time setup for the real shop. No demo users or data are created.
          </p>
          {field('fullName', 'Owner full name', { autoFocus: true })}
          {field('username', 'Sign-in name')}
          {field('password', 'Password (at least 8 characters)', {
            type: 'password',
            autoComplete: 'new-password',
          })}
          {field('workstationName', 'Computer name')}
        </section>
        <section className="card card--auth stack">
          <h2 className="card__title">2. Shop details (printed on every document)</h2>
          {field('businessName', 'Business name')}
          {field('gstNumber', 'GST registration number')}
          {field('addressLine', 'Address')}
          {field('city', 'City')}
          {field('province', 'Province')}
          {field('postalCode', 'Postal code')}
          {field('phone', 'Phone (optional)')}
          {field('email', 'Email (optional)', { type: 'email' })}
          {field('website', 'Website (optional)')}
          <div className="field">
            <label htmlFor="setup-logo">Logo (optional; PNG or JPG, up to 2 MB)</label>
            <input
              id="setup-logo"
              type="file"
              accept=".png,.jpg,.jpeg,image/png,image/jpeg"
              onChange={(e) => setLogo(e.target.files?.[0] ?? null)}
            />
          </div>
        </section>
        <section className="card card--auth stack">
          <h2 className="card__title">3. First invoice number</h2>
          {field('startingInvoiceNumber', 'The first invoice gets this number')}
          <p className="muted small">
            Check it now: it cannot be changed here once the setup is finished.
          </p>
          {error && <Alert>{error}</Alert>}
          <button type="submit" className="btn btn--primary btn--main" disabled={saving}>
            {saving ? 'Saving…' : 'Finish setup'}
          </button>
        </section>
      </form>
    </AuthPage>
  );
}
