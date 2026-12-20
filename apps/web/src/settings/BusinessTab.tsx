import { zodResolver } from '@hookform/resolvers/zod';
import { DEFAULT_INVOICE_NOTE, DEFAULT_TERMS_TEXT } from '@hcf/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DUE_DAYS, dueLabel } from '../sales/PaymentDueField';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api } from '../api/client';
import { FormField, LoadState, Status, useSave } from './common';
import { uploadErrorMessage } from '../photo';

const optional = z
  .string()
  .trim()
  .max(2000)
  .transform((v) => (v ? v : null));

const schema = z.object({
  businessName: z.string().trim().min(1, 'Required'),
  addressLine: z.string().trim().min(1, 'Required'),
  city: z.string().trim().min(1, 'Required'),
  province: z.string().trim().length(2, 'Two letters, e.g. AB'),
  postalCode: z.string().trim().min(1, 'Required'),
  phone: optional,
  email: optional,
  gstNumber: z.string().trim().min(1, 'Required: it is printed on every invoice'),
  returnPolicyText: z.string().trim().min(1, 'Required'),
  returnWindowDays: z
    .string()
    .trim()
    .regex(/^\d{1,3}$/, 'Whole days, 0 to 365')
    .refine((v) => Number(v) <= 365, 'Whole days, 0 to 365')
    .transform(Number),
  thankYouText: optional,
  invoiceNote: z.string().trim().max(200, 'One line, at most 200 characters'),
  timeZone: z.string().trim().min(1, 'Required'),
  website: optional,
  paymentDueDays: z
    .string()
    .trim()
    .regex(/^\d{1,3}$/, 'Whole days, 0 to 365')
    .refine((v) => Number(v) <= 365, 'Whole days, 0 to 365')
    .transform(Number),
  thermalReceiptEnabled: z.boolean(),
});
type Input = z.input<typeof schema>;
type Output = z.output<typeof schema>;

const TIME_ZONES = [
  'America/Edmonton',
  'America/Vancouver',
  'America/Regina',
  'America/Winnipeg',
  'America/Toronto',
  'America/Halifax',
];

export function BusinessTab() {
  const business = useQuery({
    queryKey: ['settings', 'business'],
    queryFn: () =>
      api<
        (Record<keyof Input, string | null> & { hasLogo: boolean; hasPrintLogo: boolean }) | null
      >('/settings/business'),
  });
  const counters = useQuery({
    queryKey: ['settings', 'counters'],
    queryFn: () => api<{ key: string; next: string }[]>('/settings/counters'),
  });
  const form = useForm<Input, unknown, Output>({ resolver: zodResolver(schema) });
  useEffect(() => {
    if (business.data) {
      const d = business.data;
      form.reset(
        Object.fromEntries(
          Object.entries(d).map(([k, v]) => [
            k,
            typeof v === 'number' ? String(v) : typeof v === 'boolean' ? v : (v ?? ''),
          ]),
        ),
      );
    } else if (business.isSuccess) {
      form.reset({
        province: 'AB',
        timeZone: 'America/Edmonton',
        city: 'Calgary',
        returnPolicyText: DEFAULT_TERMS_TEXT,
        invoiceNote: DEFAULT_INVOICE_NOTE,
        returnWindowDays: '14',
        paymentDueDays: '0',
        thermalReceiptEnabled: false,
      });
    }
  }, [business.data, business.isSuccess, form]);
  const save = useSave(
    (input: Output) => api('/settings/business', { method: 'PUT', body: input }),
    [['settings']],
  );
  const e = form.formState.errors;
  const reg = form.register;

  if (!business.isSuccess) {
    return (
      <section className="card">
        <h2 className="card__title">Business details (printed on every document)</h2>
        <LoadState query={business} />
      </section>
    );
  }

  return (
    <div className="stack-lg">
      <section className="card">
        <h2 className="card__title">Business details (printed on every document)</h2>
        <form
          className="form-grid"
          onSubmit={(event) => void form.handleSubmit((v) => save.mutate(v))(event)}
        >
          <FormField label="Business name" htmlFor="b-name" error={e.businessName}>
            <input id="b-name" className="input" {...reg('businessName')} />
          </FormField>
          <FormField label="GST registration number" htmlFor="b-gst" error={e.gstNumber}>
            <input id="b-gst" className="input" {...reg('gstNumber')} />
          </FormField>
          <FormField label="Address" htmlFor="b-address" error={e.addressLine}>
            <input id="b-address" className="input" {...reg('addressLine')} />
          </FormField>
          <FormField label="City" htmlFor="b-city" error={e.city}>
            <input id="b-city" className="input" {...reg('city')} />
          </FormField>
          <FormField label="Province" htmlFor="b-prov" error={e.province}>
            <input id="b-prov" className="input" {...reg('province')} />
          </FormField>
          <FormField label="Postal code" htmlFor="b-postal" error={e.postalCode}>
            <input id="b-postal" className="input" {...reg('postalCode')} />
          </FormField>
          <FormField label="Phone" htmlFor="b-phone" error={e.phone}>
            <input id="b-phone" className="input" {...reg('phone')} />
          </FormField>
          <FormField label="Email" htmlFor="b-email" error={e.email}>
            <input id="b-email" className="input" type="email" {...reg('email')} />
          </FormField>
          <FormField label="Website" htmlFor="b-website" error={e.website}>
            <input
              id="b-website"
              className="input"
              placeholder="www.homecomfortfurniture.ca"
              {...reg('website')}
            />
          </FormField>
          <FormField
            label="Time zone (all times are shown in it)"
            htmlFor="b-tz"
            error={e.timeZone}
          >
            <select id="b-tz" className="input" {...reg('timeZone')}>
              {TIME_ZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </FormField>
          <FormField
            label="Terms & conditions (printed small at the end of invoices and estimates)"
            htmlFor="b-policy"
            error={e.returnPolicyText}
          >
            <textarea
              id="b-policy"
              className="input textarea"
              rows={12}
              {...reg('returnPolicyText')}
            />
          </FormField>
          <FormField
            label="Return window (days after delivery or pickup)"
            htmlFor="b-return-days"
            error={e.returnWindowDays}
          >
            <input
              id="b-return-days"
              className="input"
              inputMode="numeric"
              {...reg('returnWindowDays')}
            />
          </FormField>
          <FormField
            label="Payment due on new invoices"
            htmlFor="b-due-days"
            error={e.paymentDueDays}
          >
            <select id="b-due-days" className="input" {...reg('paymentDueDays')}>
              {[...new Set([...DUE_DAYS, Number(business.data?.paymentDueDays ?? 0)])]
                .sort((a, b) => a - b)
                .map((n) => (
                  <option key={n} value={n}>
                    {dueLabel(n)}
                  </option>
                ))}
            </select>
          </FormField>
          <FormField label="Thank-you message" htmlFor="b-thanks" error={e.thankYouText}>
            <input id="b-thanks" className="input" {...reg('thankYouText')} />
          </FormField>
          <FormField
            label="Invoice note (printed under the totals; leave empty for none)"
            htmlFor="b-invoice-note"
            error={e.invoiceNote}
          >
            <input id="b-invoice-note" className="input" maxLength={200} {...reg('invoiceNote')} />
          </FormField>
          <label className="form-grid__full checkbox">
            <input type="checkbox" {...reg('thermalReceiptEnabled')} /> Show the 80 mm receipt
            printer option (only if the shop has a receipt printer)
          </label>
          <div className="form-grid__full stack">
            <Status mutation={save} />
            <button type="submit" className="btn btn--primary" disabled={save.isPending}>
              Save settings
            </button>
          </div>
        </form>
      </section>

      <LogoCard kind="screen" has={!!business.data?.hasLogo} canUpload={!!business.data} />
      <LogoCard kind="print" has={!!business.data?.hasPrintLogo} canUpload={!!business.data} />

      <section className="card">
        <h2 className="card__title">Document numbers</h2>
        <dl className="facts">
          {counters.data?.map((c) => (
            <div key={c.key} className="facts__row">
              <dt>Next {c.key.toLowerCase().replace(/_/g, ' ')}</dt>
              <dd>{c.next}</dd>
            </div>
          ))}
        </dl>
        <p className="muted small">
          Invoices are numbered one after another (184, 185, 186…). A number is never reused or
          skipped, even if an invoice is cancelled.
        </p>
      </section>

      <section className="card">
        <h2 className="card__title">Printing</h2>
        <p className="muted" style={{ margin: 0 }}>
          Invoices and receipts print on US Letter. The printer is chosen in the browser’s print
          window.
        </p>
      </section>
    </div>
  );
}

const LOGO = {
  screen: {
    title: 'Logo',
    note: 'Shown on the sign-in screen and the menu.',
    upload: '/settings/logo',
    src: '/api/assets/logo',
    label: 'Upload logo (PNG, JPG or SVG, up to 2 MB)',
    accept: '.png,.jpg,.jpeg,.svg,image/png,image/jpeg,image/svg+xml',
  },
  print: {
    title: 'Logo for printing',
    note: 'Printed on invoices, receipts and reports. If empty, the logo above is used.',
    upload: '/settings/print-logo',
    src: '/api/assets/print-logo',
    label: 'Upload logo for printing (PNG or JPG, up to 2 MB)',
    accept: '.png,.jpg,.jpeg,image/png,image/jpeg',
  },
} as const;

function LogoCard({
  kind,
  has: hasLogo,
  canUpload,
}: {
  kind: 'screen' | 'print';
  has: boolean;
  canUpload: boolean;
}) {
  const logo = LOGO[kind];
  const qc = useQueryClient();
  const [version, setVersion] = useState(() => Date.now());
  const upload = useSave(
    (file: File) => {
      const data = new FormData();
      data.append('logo', file);
      return api(logo.upload, { method: 'POST', body: data });
    },
    [['settings']],
  );
  return (
    <section className="card" aria-label={logo.title}>
      <h2 className="card__title">{logo.title}</h2>
      <p className="muted small">{logo.note}</p>
      {hasLogo ? (
        <img
          className="logo-preview"
          src={`${logo.src}?v=${version}`}
          alt={`Current ${logo.title.toLowerCase()}`}
        />
      ) : (
        <p className="muted">No logo yet.</p>
      )}
      <div className="field">
        <label htmlFor={`logo-file-${kind}`}>{logo.label}</label>
        <input
          id={`logo-file-${kind}`}
          type="file"
          accept={logo.accept}
          disabled={!canUpload || upload.isPending}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file)
              upload.mutate(file, {
                onSuccess: () => {
                  setVersion(Date.now());
                  void qc.invalidateQueries({ queryKey: ['settings'] });
                },
              });
            e.target.value = '';
          }}
        />
        {!canUpload && <span className="muted small">Save the business details first.</span>}
      </div>
      {upload.isError ? (
        <p className="alert alert--danger" role="alert">
          {uploadErrorMessage(upload.error, 'logo', 2)}
        </p>
      ) : (
        <Status mutation={upload} />
      )}
    </section>
  );
}
