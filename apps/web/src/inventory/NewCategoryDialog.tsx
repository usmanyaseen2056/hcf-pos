/**
 * "+ Add new category" from the product form (client request 1): a small dialog that creates the
 * category and chooses it, without leaving the form. Extra fields (Shape, Material…) are added
 * later in Settings → Categories.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '../api/client';
import { Dialog } from '../components/Dialog';

export function NewCategoryDialog({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const [bySize, setBySize] = useState(false);
  const [sizes, setSizes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const save = async () => {
    setError(null);
    if (!name.trim()) return setError('Write the category name.');
    setBusy(true);
    try {
      const r = await api<{ id: string }>('/categories', {
        method: 'POST',
        body: {
          name: name.trim(),
          usesDimensions: !bySize,
          sizeOptions: bySize
            ? sizes
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean)
            : [],
        },
      });
      await qc.invalidateQueries({ queryKey: ['categories'] });
      onAdded(r.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Add new category" onClose={onClose}>
      <div className="field">
        <label htmlFor="new-category-name">Category name</label>
        <input
          id="new-category-name"
          className="input"
          autoFocus
          placeholder="e.g. Recliners"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void save()}
        />
      </div>
      <div className="choice-group" role="group" aria-label="How pieces are measured">
        <button
          type="button"
          className="choice"
          aria-pressed={!bySize}
          onClick={() => setBySize(false)}
        >
          Width × depth × height
        </button>
        <button
          type="button"
          className="choice"
          aria-pressed={bySize}
          onClick={() => setBySize(true)}
        >
          By size name (e.g. beds)
        </button>
      </div>
      {bySize && (
        <div className="field">
          <label htmlFor="new-category-sizes">Sizes, separated by commas</label>
          <input
            id="new-category-sizes"
            className="input"
            placeholder="Single, Double, Queen, King/Master"
            value={sizes}
            onChange={(e) => setSizes(e.target.value)}
          />
        </div>
      )}
      <p className="muted small" style={{ margin: 0 }}>
        Extra fields for this category (e.g. Shape, Material) can be added later in Settings →
        Categories.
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
          onClick={() => void save()}
        >
          Add category
        </button>
      </div>
    </Dialog>
  );
}
