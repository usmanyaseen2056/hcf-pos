import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api } from '../api/client';
import { FormField, LoadState, Status, useSave } from './common';

interface Company {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  isActive: boolean;
}

const companySchema = z.object({
  name: z.string().trim().min(1, 'Write the company name').max(80),
  phone: z.string().trim().max(30),
  notes: z.string().trim().max(300),
  isActive: z.boolean(),
});
type CompanyForm = z.infer<typeof companySchema>;

const KEY = ['settings', 'finance-companies'];

function CompanyFormRow({ company, onDone }: { company?: Company; onDone: () => void }) {
  const form = useForm<CompanyForm>({
    resolver: zodResolver(companySchema),
    defaultValues: {
      name: company?.name ?? '',
      phone: company?.phone ?? '',
      notes: company?.notes ?? '',
      isActive: company?.isActive ?? true,
    },
  });
  const save = useSave(
    (input: CompanyForm) =>
      api(company ? `/settings/finance-companies/${company.id}` : '/settings/finance-companies', {
        method: company ? 'PUT' : 'POST',
        body: input,
      }),
    [KEY, ['finance-companies']],
  );
  const id = company?.id ?? 'new';
  return (
    <form
      className="form-grid"
      onSubmit={(event) =>
        void form.handleSubmit((v) => save.mutate(v, { onSuccess: onDone }))(event)
      }
    >
      <FormField label="Company name" htmlFor={`fc-name-${id}`} error={form.formState.errors.name}>
        <input id={`fc-name-${id}`} className="input" {...form.register('name')} />
      </FormField>
      <FormField label="Phone" htmlFor={`fc-phone-${id}`}>
        <input id={`fc-phone-${id}`} className="input" {...form.register('phone')} />
      </FormField>
      <FormField label="Notes" htmlFor={`fc-notes-${id}`}>
        <input
          id={`fc-notes-${id}`}
          className="input"
          placeholder="e.g. Pays the shop within 5 business days"
          {...form.register('notes')}
        />
      </FormField>
      <label className="checkbox form-grid__full">
        <input type="checkbox" {...form.register('isActive')} /> Active (shown when taking a
        payment)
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
 * Settings → Finance companies (client 2026-12-11): the companies a customer can finance a sale
 * with. Never deleted — set inactive instead (old payments keep their company).
 */
export function FinanceCompaniesTab() {
  const companies = useQuery({
    queryKey: KEY,
    queryFn: () => api<Company[]>('/settings/finance-companies'),
  });
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div className="stack-lg">
      <section className="card">
        <h2 className="card__title">Finance companies</h2>
        <p className="muted small">
          A sale paid by finance counts as paid; the shop collects the money from the company (Sales
          &amp; Invoices → Finance to collect). Sales with a finance payment cannot be returned —
          only the Owner can allow store credit.
        </p>
        {!companies.data ? (
          <LoadState query={companies} />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Phone</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {companies.data.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted">
                    No finance companies yet.
                  </td>
                </tr>
              )}
              {companies.data.map((c) =>
                editing === c.id ? (
                  <tr key={c.id}>
                    <td colSpan={4}>
                      <CompanyFormRow company={c} onDone={() => setEditing(null)} />
                    </td>
                  </tr>
                ) : (
                  <tr key={c.id}>
                    <td>
                      <span className="strong">{c.name}</span>
                      {c.notes && <span className="cell-sub">{c.notes}</span>}
                    </td>
                    <td>{c.phone ?? '—'}</td>
                    <td>
                      <span className={`pill ${c.isActive ? 'pill--ok' : 'pill--muted'}`}>
                        {c.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn--small"
                        onClick={() => setEditing(c.id)}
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
            <h2 className="card__title">Add finance company</h2>
            <CompanyFormRow onDone={() => setEditing(null)} />
          </>
        ) : (
          <button type="button" className="btn btn--primary" onClick={() => setEditing('new')}>
            + Add finance company
          </button>
        )}
      </section>
    </div>
  );
}
