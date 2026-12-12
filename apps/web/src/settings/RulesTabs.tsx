import { zodResolver } from '@hookform/resolvers/zod';
import { formatMoney } from '@hcf/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api } from '../api/client';
import { usePublicSettings } from '../api/session';
import { shopToday } from '../time';
import { FormField, LoadState, Status, useSave } from './common';

// ── Tax ──────────────────────────────────────────────────────────────────

interface Rate {
  id: string;
  code: string;
  ratePct: string;
  effectiveFrom: string;
  effectiveTo: string | null;
}

const rateSchema = z.object({
  ratePct: z.string().regex(/^\d{1,2}(\.\d{1,4})?$/, 'A number like 5 or 5.5'),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
});
type RateInput = z.infer<typeof rateSchema>;

const pct = (v: string) => `${Number(v)}%`;

export function TaxTab() {
  const rates = useQuery({
    queryKey: ['settings', 'tax-rates'],
    queryFn: () => api<Rate[]>('/settings/tax-rates'),
  });
  const timeZone = usePublicSettings().data?.timeZone;
  const form = useForm<RateInput>({ resolver: zodResolver(rateSchema) });
  const add = useSave(
    (input: RateInput) => api('/settings/tax-rates', { method: 'POST', body: input }),
    [['settings', 'tax-rates']],
  );
  return (
    <div className="stack-lg">
      <section className="card">
        <h2 className="card__title">GST rates</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Tax</th>
              <th className="num">Rate</th>
              <th>From</th>
              <th>Until</th>
            </tr>
          </thead>
          <tbody>
            {rates.data?.map((r) => (
              <tr key={r.id}>
                <td>{r.code}</td>
                <td className="num">{pct(r.ratePct)}</td>
                <td>{r.effectiveFrom}</td>
                <td>{r.effectiveTo ?? 'now'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">
          Applies to products and delivery charges. Old invoices always keep the rate they were
          issued with.
        </p>
      </section>
      <section className="card">
        <h2 className="card__title">Add new rate with start date</h2>
        <form
          className="form-grid"
          onSubmit={(event) =>
            void form.handleSubmit((v) => add.mutate(v, { onSuccess: () => form.reset() }))(event)
          }
        >
          <FormField
            label="New GST rate (%)"
            htmlFor="t-rate"
            error={form.formState.errors.ratePct}
          >
            <input
              id="t-rate"
              className="input"
              inputMode="decimal"
              {...form.register('ratePct')}
            />
          </FormField>
          <FormField label="Starts on" htmlFor="t-from" error={form.formState.errors.effectiveFrom}>
            <input
              id="t-from"
              className="input"
              type="date"
              min={shopToday(new Date(), timeZone)}
              {...form.register('effectiveFrom')}
            />
          </FormField>
          <div className="form-grid__full stack">
            <Status mutation={add} />
            <button type="submit" className="btn btn--primary" disabled={add.isPending}>
              Add rate
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

// ── Discounts & profit ───────────────────────────────────────────────────

const discountSchema = z.object({
  minProfitPct: z
    .string()
    .regex(/^\d{1,3}(\.\d{1,2})?$/, 'A number like 15')
    .refine((v) => Number(v) <= 100, 'At most 100'),
  belowFloorAction: z.enum(['REQUIRE_PIN', 'BLOCK']),
  belowFloorApprover: z.enum(['OWNER_ONLY', 'MANAGER_OR_OWNER']),
});
type DiscountInput = z.infer<typeof discountSchema>;

export function DiscountsTab() {
  const current = useQuery({
    queryKey: ['settings', 'discounts'],
    queryFn: () => api<DiscountInput>('/settings/discounts'),
  });
  const form = useForm<DiscountInput>({ resolver: zodResolver(discountSchema) });
  useEffect(() => {
    if (current.data)
      form.reset({ ...current.data, minProfitPct: String(Number(current.data.minProfitPct)) });
  }, [current.data, form]);
  const save = useSave(
    (input: DiscountInput) => api('/settings/discounts', { method: 'PUT', body: input }),
    [['settings', 'discounts']],
  );
  if (!current.isSuccess) {
    return (
      <section className="card">
        <h2 className="card__title">Profit protection</h2>
        <LoadState query={current} />
      </section>
    );
  }
  return (
    <section className="card">
      <h2 className="card__title">Profit protection</h2>
      <form
        className="form-grid"
        onSubmit={(event) => void form.handleSubmit((v) => save.mutate(v))(event)}
      >
        <FormField
          label="Minimum profit on any sale (%)"
          htmlFor="d-min"
          error={form.formState.errors.minProfitPct}
        >
          <input
            id="d-min"
            className="input"
            inputMode="decimal"
            {...form.register('minProfitPct')}
          />
        </FormField>
        <FormField label="If a discount goes below this" htmlFor="d-action">
          <select id="d-action" className="input" {...form.register('belowFloorAction')}>
            <option value="REQUIRE_PIN">Ask Manager/Owner PIN</option>
            <option value="BLOCK">Block the sale</option>
          </select>
        </FormField>
        <FormField label="Who can approve a price below the minimum profit" htmlFor="d-approver">
          <select
            id="d-approver"
            className="input"
            data-testid="d-approver"
            {...form.register('belowFloorApprover')}
          >
            <option value="OWNER_ONLY">Owner only</option>
            <option value="MANAGER_OR_OWNER">Manager or Owner</option>
          </select>
        </FormField>
        <div className="form-grid__full stack">
          <p className="muted small">Each person's own discount limit is set on the Users tab.</p>
          <Status mutation={save} />
          <button type="submit" className="btn btn--primary" disabled={save.isPending}>
            Save
          </button>
        </div>
      </form>
    </section>
  );
}

// ── Delivery people ──────────────────────────────────────────────────────

interface Person {
  id: string;
  name: string;
  phone: string | null;
  kind: 'IN_HOUSE' | 'COMPANY';
  email: string | null;
  address: string | null;
  notes: string | null;
  defaultPay: string | null;
  isActive: boolean;
}

const optional = z
  .string()
  .trim()
  .transform((v) => (v ? v : null));

const personSchema = z.object({
  name: z.string().trim().min(1, 'Required'),
  phone: z
    .string()
    .trim()
    .transform((v) => (v ? v : null)),
  kind: z.enum(['IN_HOUSE', 'COMPANY']),
  email: z
    .string()
    .trim()
    .refine((v) => v === '' || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), 'Write a valid email address')
    .transform((v) => (v ? v : null)),
  address: optional,
  notes: optional,
  defaultPay: z
    .string()
    .trim()
    .refine((v) => v === '' || /^\d{1,7}(\.\d{1,2})?$/.test(v), 'An amount like 60 or 60.00')
    .transform((v) => (v ? v : null)),
  isActive: z.boolean(),
});
type PersonInput = z.input<typeof personSchema>;
type PersonOutput = z.output<typeof personSchema>;

function PersonForm({ person, onDone }: { person?: Person; onDone: () => void }) {
  const form = useForm<PersonInput, unknown, PersonOutput>({
    resolver: zodResolver(personSchema),
    defaultValues: {
      name: person?.name ?? '',
      phone: person?.phone ?? '',
      kind: person?.kind ?? 'IN_HOUSE',
      email: person?.email ?? '',
      address: person?.address ?? '',
      notes: person?.notes ?? '',
      defaultPay: person?.defaultPay ?? '',
      isActive: person?.isActive ?? true,
    },
  });
  const save = useSave(
    (input: PersonOutput) =>
      api(person ? `/settings/delivery-people/${person.id}` : '/settings/delivery-people', {
        method: person ? 'PUT' : 'POST',
        body: input,
      }),
    [['settings', 'delivery-people']],
  );
  const id = person?.id ?? 'new';
  return (
    <form
      className="form-grid"
      onSubmit={(event) =>
        void form.handleSubmit((v) => save.mutate(v, { onSuccess: onDone }))(event)
      }
    >
      <FormField label="Name" htmlFor={`p-name-${id}`} error={form.formState.errors.name}>
        <input id={`p-name-${id}`} className="input" {...form.register('name')} />
      </FormField>
      <FormField label="Phone" htmlFor={`p-phone-${id}`}>
        <input id={`p-phone-${id}`} className="input" {...form.register('phone')} />
      </FormField>
      <FormField label="Type" htmlFor={`p-kind-${id}`}>
        <select id={`p-kind-${id}`} className="input" {...form.register('kind')}>
          <option value="IN_HOUSE">In-house</option>
          <option value="COMPANY">Delivery company</option>
        </select>
      </FormField>
      <FormField label="Email" htmlFor={`p-email-${id}`} error={form.formState.errors.email}>
        <input id={`p-email-${id}`} className="input" type="email" {...form.register('email')} />
      </FormField>
      <FormField label="Address" htmlFor={`p-address-${id}`}>
        <input id={`p-address-${id}`} className="input" {...form.register('address')} />
      </FormField>
      <FormField label="Notes" htmlFor={`p-notes-${id}`}>
        <input
          id={`p-notes-${id}`}
          className="input"
          placeholder="e.g. Books 2 days ahead; truck with lift gate"
          {...form.register('notes')}
        />
      </FormField>
      <FormField
        label="Usual pay per delivery ($)"
        htmlFor={`p-pay-${id}`}
        error={form.formState.errors.defaultPay}
      >
        <input
          id={`p-pay-${id}`}
          className="input"
          inputMode="decimal"
          {...form.register('defaultPay')}
        />
      </FormField>
      <label className="checkbox form-grid__full">
        <input type="checkbox" {...form.register('isActive')} /> Active (shown when assigning
        deliveries)
      </label>
      <div className="form-grid__full stack">
        <Status mutation={save} />
        <div className="row">
          <button type="submit" className="btn btn--primary" disabled={save.isPending}>
            Save
          </button>
          <button type="button" className="btn" onClick={onDone}>
            Cancel
          </button>
        </div>
      </div>
    </form>
  );
}

export function DeliveryPeopleTab() {
  const people = useQuery({
    queryKey: ['settings', 'delivery-people'],
    queryFn: () => api<Person[]>('/settings/delivery-people'),
  });
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div className="stack-lg">
      <section className="card">
        <h2 className="card__title">Delivery people</h2>
        <p className="muted small">
          Not system users. Each delivery records who delivered it and what they were paid.
        </p>
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Phone</th>
              <th>Type</th>
              <th className="num">Usual pay</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {people.data?.map((p) =>
              editing === p.id ? (
                <tr key={p.id}>
                  <td colSpan={6}>
                    <PersonForm person={p} onDone={() => setEditing(null)} />
                  </td>
                </tr>
              ) : (
                <tr key={p.id}>
                  <td>
                    <span className="strong">{p.name}</span>
                    {(p.email || p.address || p.notes) && (
                      <span className="cell-sub">
                        {[p.email, p.address, p.notes].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </td>
                  <td>{p.phone ?? '—'}</td>
                  <td>{p.kind === 'IN_HOUSE' ? 'In-house' : 'Delivery company'}</td>
                  <td className="num">{p.defaultPay ? formatMoney(p.defaultPay) : '—'}</td>
                  <td>
                    <span className={`pill ${p.isActive ? 'pill--ok' : 'pill--muted'}`}>
                      {p.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn--small"
                      onClick={() => setEditing(p.id)}
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </section>
      <section className="card">
        <h2 className="card__title">Add delivery person</h2>
        {editing === 'new' ? (
          <PersonForm onDone={() => setEditing(null)} />
        ) : (
          <button type="button" className="btn btn--primary" onClick={() => setEditing('new')}>
            Add delivery person
          </button>
        )}
      </section>
    </div>
  );
}
