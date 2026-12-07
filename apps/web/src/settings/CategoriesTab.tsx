import { useState } from 'react';
import { api } from '../api/client';
import { useCategories, type Category } from '../inventory/api';
import { LoadState, Status, useSave } from './common';
import { ExpenseCategoriesCard } from './ExpenseCategoriesCard';

interface Field {
  name: string;
  type: 'TEXT' | 'NUMBER' | 'SELECT';
  unit: string;
  options: string;
  isRequired: boolean;
}
interface Draft {
  name: string;
  isActive: boolean;
  usesDimensions: boolean;
  /** Sizes, separated by commas (when W × D × H is off). */
  sizes: string;
  fields: Field[];
}

const TYPE_LABEL = { TEXT: 'Text', NUMBER: 'Number', SELECT: 'Pick-list' } as const;
const toDraft = (c?: Category): Draft => ({
  name: c?.name ?? '',
  isActive: c?.isActive ?? true,
  usesDimensions: c?.usesDimensions ?? true,
  sizes: c?.sizeOptions.join(', ') ?? '',
  fields:
    c?.attributes.map((a) => ({
      name: a.name,
      type: a.type,
      unit: a.unit ?? '',
      options: a.options.join(', '),
      isRequired: a.isRequired,
    })) ?? [],
});
const toBody = (d: Draft) => ({
  name: d.name.trim(),
  isActive: d.isActive,
  usesDimensions: d.usesDimensions,
  sizeOptions: d.usesDimensions
    ? []
    : d.sizes
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
  attributes: d.fields
    .filter((f) => f.name.trim())
    .map((f) => ({
      name: f.name.trim(),
      type: f.type,
      unit: f.unit.trim() || null,
      options:
        f.type === 'SELECT'
          ? f.options
              .split(',')
              .map((o) => o.trim())
              .filter(Boolean)
          : [],
      isRequired: f.isRequired,
    })),
});

/** Settings → Categories: categories and the details each one asks for (SRS 3.1). */
export function CategoriesTab() {
  const categories = useCategories();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="stack-lg">
      <section className="card">
        <h2 className="card__title">Categories</h2>
        {!categories.data ? (
          <LoadState query={categories} />
        ) : (
          <table className="table" aria-label="Categories">
            <thead>
              <tr>
                <th>Category</th>
                <th>Details asked for</th>
                <th className="num">Products</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {categories.data.map((c) => (
                <tr key={c.id}>
                  <td className="strong">{c.name}</td>
                  <td className="small">
                    {c.attributes.map((a) => `${a.name}${a.isRequired ? ' *' : ''}`).join(', ') ||
                      '—'}
                    <span className="muted block">
                      {c.usesDimensions
                        ? 'Pieces: W × D × H'
                        : `Sizes: ${c.sizeOptions.join(', ')}`}
                    </span>
                  </td>
                  <td className="num">{c.products}</td>
                  <td>
                    {c.isActive ? (
                      <span className="pill pill--ok">Active</span>
                    ) : (
                      <span className="pill pill--muted">Inactive</span>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn--small"
                      onClick={() => setOpen(open === c.id ? null : c.id)}
                    >
                      {open === c.id ? 'Close' : 'Edit'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {open && categories.data?.find((c) => c.id === open) && (
        <CategoryForm key={open} category={categories.data.find((c) => c.id === open)} />
      )}
      <CategoryForm key="new" />
      <ExpenseCategoriesCard />
    </div>
  );
}

function CategoryForm({ category }: { category?: Category | undefined }) {
  const [d, setD] = useState<Draft>(() => toDraft(category));
  const save = useSave(
    (body: ReturnType<typeof toBody>) =>
      api(category ? `/settings/categories/${category.id}` : '/settings/categories', {
        method: category ? 'PUT' : 'POST',
        body,
      }),
    [['categories']],
  );
  const setField = (i: number, patch: Partial<Field>) =>
    setD({ ...d, fields: d.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  const title = category ? `Edit ${category.name}` : 'Add category';
  return (
    <section className="card stack" aria-label={title}>
      <h2 className="card__title">{title}</h2>
      <div className="form-grid">
        <div className="field">
          <label htmlFor={`cat-name-${category?.id ?? 'new'}`}>Name</label>
          <input
            id={`cat-name-${category?.id ?? 'new'}`}
            className="input"
            value={d.name}
            onChange={(e) => setD({ ...d, name: e.target.value })}
          />
        </div>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={d.isActive}
            onChange={(e) => setD({ ...d, isActive: e.target.checked })}
          />
          Active (can be chosen for products)
        </label>
      </div>
      <p className="strong">Size of each piece</p>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={d.usesDimensions}
          onChange={(e) => setD({ ...d, usesDimensions: e.target.checked })}
        />
        Uses W × D × H (width, depth and height in inches)
      </label>
      {!d.usesDimensions && (
        <div className="field">
          <label htmlFor="cat-sizes">Sizes to choose from (separated by commas)</label>
          <input
            id="cat-sizes"
            className="input"
            placeholder="Single, Double, Queen, King/Master"
            value={d.sizes}
            onChange={(e) => setD({ ...d, sizes: e.target.value })}
          />
          <span className="muted small">
            Shown instead of W × D × H, and printed on invoices and delivery notes.
          </span>
        </div>
      )}
      <p className="strong">Details asked for on each product</p>
      {d.fields.map((f, i) => (
        <div className="row" key={i}>
          <input
            aria-label={`Detail ${i + 1} name`}
            className="input"
            placeholder="e.g. Shape"
            value={f.name}
            onChange={(e) => setField(i, { name: e.target.value })}
          />
          <select
            aria-label={`Detail ${i + 1} type`}
            className="input"
            value={f.type}
            onChange={(e) => setField(i, { type: e.target.value as Field['type'] })}
          >
            {Object.entries(TYPE_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          {f.type === 'SELECT' ? (
            <input
              aria-label={`Detail ${i + 1} choices`}
              className="input"
              placeholder="Choices, separated by commas"
              value={f.options}
              onChange={(e) => setField(i, { options: e.target.value })}
            />
          ) : (
            <input
              aria-label={`Detail ${i + 1} unit`}
              className="input"
              placeholder="Unit (e.g. in)"
              value={f.unit}
              onChange={(e) => setField(i, { unit: e.target.value })}
            />
          )}
          <label className="checkbox small">
            <input
              type="checkbox"
              aria-label={`Detail ${i + 1} required`}
              checked={f.isRequired}
              onChange={(e) => setField(i, { isRequired: e.target.checked })}
            />
            Required
          </label>
          <button
            type="button"
            className="btn btn--small btn--danger"
            onClick={() => setD({ ...d, fields: d.fields.filter((_, j) => j !== i) })}
          >
            Remove
          </button>
        </div>
      ))}
      <div>
        <button
          type="button"
          className="btn btn--small"
          onClick={() =>
            setD({
              ...d,
              fields: [
                ...d.fields,
                { name: '', type: 'TEXT', unit: '', options: '', isRequired: false },
              ],
            })
          }
        >
          Add detail
        </button>
      </div>
      <Status mutation={save} />
      <div className="row">
        <button
          type="button"
          className="btn btn--primary"
          disabled={save.isPending || !d.name.trim()}
          onClick={() =>
            save.mutate(toBody(d), {
              onSuccess: () => {
                if (!category) setD(toDraft());
              },
            })
          }
        >
          {category ? 'Save category' : 'Add category'}
        </button>
      </div>
      <p className="muted small">
        Categories are never deleted: make one inactive to hide it. Products keep their details.
      </p>
    </section>
  );
}
