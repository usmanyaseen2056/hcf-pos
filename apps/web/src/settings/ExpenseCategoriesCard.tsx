import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '../api/client';
import { LoadState } from './common';

interface ExpenseCategory {
  id: string;
  name: string;
  isSystem: boolean;
  isActive: boolean;
  expenses: number;
}

/** Settings → Categories: expense categories (Owner). Never deleted: turned off instead. */
export function ExpenseCategoriesCard() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['expense-categories', 'all'],
    queryFn: () => api<ExpenseCategory[]>('/expenses/categories/all'),
  });
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function save(id: string | null, body: { name: string; isActive: boolean }) {
    setError(null);
    try {
      await api(id ? `/expenses/categories/${id}` : '/expenses/categories', {
        method: id ? 'PUT' : 'POST',
        body,
      });
      if (!id) setName('');
      setEditing(null);
      await qc.invalidateQueries({ queryKey: ['expense-categories'] });
      await qc.invalidateQueries({ queryKey: ['expenses'] });
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return (
    <section className="card stack">
      <h2 className="card__title">Expense categories</h2>
      {!q.data ? (
        <LoadState query={q} />
      ) : (
        <table className="table" aria-label="Expense categories">
          <thead>
            <tr>
              <th>Category</th>
              <th className="num">Expenses</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {q.data.map((c) => (
              <tr key={c.id} data-testid={`expense-category-${c.name}`}>
                <td className="strong">
                  {editing?.id === c.id ? (
                    <input
                      className="input input--small"
                      aria-label="Category name"
                      value={editing.name}
                      maxLength={60}
                      onChange={(e) => setEditing({ id: c.id, name: e.target.value })}
                    />
                  ) : (
                    c.name
                  )}
                  {c.isSystem && <span className="muted small block">Added by deliveries</span>}
                </td>
                <td className="num">{c.expenses}</td>
                <td>
                  <span className={`pill ${c.isActive ? 'pill--ok' : 'pill--muted'}`}>
                    {c.isActive ? 'Active' : 'Off'}
                  </span>
                </td>
                <td className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                  {!c.isSystem &&
                    (editing?.id === c.id ? (
                      <>
                        <button
                          type="button"
                          className="btn btn--small btn--primary"
                          onClick={() =>
                            void save(c.id, { name: editing.name, isActive: c.isActive })
                          }
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          className="btn btn--small"
                          onClick={() => setEditing(null)}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn--small"
                          onClick={() => setEditing({ id: c.id, name: c.name })}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          className="btn btn--small"
                          onClick={() => void save(c.id, { name: c.name, isActive: !c.isActive })}
                        >
                          {c.isActive ? 'Turn off' : 'Turn on'}
                        </button>
                      </>
                    ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="row">
        <input
          className="input"
          aria-label="New expense category"
          placeholder="New category, e.g. Advertising"
          data-testid="new-expense-category"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          type="button"
          className="btn"
          disabled={name.trim().length < 2}
          onClick={() => void save(null, { name, isActive: true })}
        >
          Add category
        </button>
      </div>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <p className="muted small" style={{ margin: 0 }}>
        Categories are never deleted: turn one off to hide it from new expenses. Old expenses keep
        it.
      </p>
    </section>
  );
}
