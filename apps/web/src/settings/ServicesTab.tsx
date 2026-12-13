import { zodResolver } from '@hookform/resolvers/zod';
import { formatMoney } from '@hcf/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api } from '../api/client';
import { FormField, LoadState, Status, useSave } from './common';

interface Service {
  id: string;
  name: string;
  defaultPrice: string;
  isTaxable: boolean;
  allowNegative: boolean;
  isActive: boolean;
}

const serviceSchema = z.object({
  name: z.string().trim().min(1, 'Write the service name').max(80),
  defaultPrice: z
    .string()
    .trim()
    .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Use an amount like 75 or 75.00'),
  isTaxable: z.boolean(),
  isActive: z.boolean(),
});
type ServiceForm = z.infer<typeof serviceSchema>;

const KEY = ['settings', 'services'];

function ServiceFormRow({ service, onDone }: { service?: Service; onDone: () => void }) {
  const form = useForm<ServiceForm>({
    resolver: zodResolver(serviceSchema),
    defaultValues: {
      name: service?.name ?? '',
      defaultPrice: service?.defaultPrice ?? '',
      isTaxable: service?.isTaxable ?? true,
      isActive: service?.isActive ?? true,
    },
  });
  const save = useSave(
    (input: ServiceForm) =>
      api(service ? `/settings/services/${service.id}` : '/settings/services', {
        method: service ? 'PUT' : 'POST',
        body: input,
      }),
    [KEY, ['sales']],
  );
  const id = service?.id ?? 'new';
  return (
    <form
      className="form-grid"
      onSubmit={(event) =>
        void form.handleSubmit((v) => save.mutate(v, { onSuccess: onDone }))(event)
      }
    >
      <FormField label="Service name" htmlFor={`sv-name-${id}`} error={form.formState.errors.name}>
        <input id={`sv-name-${id}`} className="input" {...form.register('name')} />
      </FormField>
      <FormField
        label="Default price (before GST)"
        htmlFor={`sv-price-${id}`}
        error={form.formState.errors.defaultPrice}
      >
        <input
          id={`sv-price-${id}`}
          className="input"
          inputMode="decimal"
          placeholder="0.00"
          {...form.register('defaultPrice')}
        />
      </FormField>
      <label className="checkbox form-grid__full">
        <input type="checkbox" {...form.register('isTaxable')} /> Taxable (GST is charged)
      </label>
      <label className="checkbox form-grid__full">
        <input type="checkbox" {...form.register('isActive')} /> Active (offered on the sale screen)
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

/**
 * Settings → Services (client 2026-12-13): what "+ Add service" offers on the sale screen. Never
 * deleted — set inactive instead (old invoices keep their service).
 */
export function ServicesTab() {
  const services = useQuery({ queryKey: KEY, queryFn: () => api<Service[]>('/settings/services') });
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div className="stack-lg">
      <section className="card">
        <h2 className="card__title">Services</h2>
        <p className="muted small">
          Sold with “+ Add service” on the sale screen: no stock and no cost. The price is only the
          starting price; staff can change it on each sale. A service cannot be returned.
        </p>
        {!services.data ? (
          <LoadState query={services} />
        ) : (
          <table className="table" aria-label="Services">
            <thead>
              <tr>
                <th>Name</th>
                <th className="num">Default price</th>
                <th>GST</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {services.data.map((s) =>
                editing === s.id ? (
                  <tr key={s.id}>
                    <td colSpan={5}>
                      <ServiceFormRow service={s} onDone={() => setEditing(null)} />
                    </td>
                  </tr>
                ) : (
                  <tr key={s.id}>
                    <td>
                      <span className="strong">{s.name}</span>
                      {s.allowNegative && (
                        <span className="cell-sub">
                          Can also take money off the price (Manager or Owner PIN)
                        </span>
                      )}
                    </td>
                    <td className="num">{formatMoney(s.defaultPrice)}</td>
                    <td>{s.isTaxable ? 'Taxable' : 'No GST'}</td>
                    <td>
                      <span className={`pill ${s.isActive ? 'pill--ok' : 'pill--muted'}`}>
                        {s.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn--small"
                        onClick={() => setEditing(s.id)}
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        )}
      </section>
      <section className="card">
        {editing === 'new' ? (
          <>
            <h2 className="card__title">Add service</h2>
            <ServiceFormRow onDone={() => setEditing(null)} />
          </>
        ) : (
          <button type="button" className="btn btn--primary" onClick={() => setEditing('new')}>
            + Add service
          </button>
        )}
      </section>
    </div>
  );
}
