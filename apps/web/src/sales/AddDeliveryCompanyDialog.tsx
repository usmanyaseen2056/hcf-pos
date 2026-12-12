/**
 * "+ Add delivery company" on the sale screen (owner request A, docs/screens/DeliveredBy.dc.html):
 * saved like Settings → Delivery people (kind Company, permission SETTINGS_MANAGE, Activity log),
 * then chosen on the sale. Driver pay and the rest stay in Settings → Delivery people.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '../api/client';
import { Dialog } from '../components/Dialog';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AddDeliveryCompanyDialog({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: (id: string) => void;
}) {
  const [form, setForm] = useState({ name: '', phone: '', email: '', address: '', notes: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const save = async () => {
    setError(null);
    if (!form.name.trim()) return setError('Write the company name.');
    if (form.email.trim() && !EMAIL.test(form.email.trim()))
      return setError('Write a valid email address, or leave it empty.');
    setBusy(true);
    try {
      const r = await api<{ id: string }>('/settings/delivery-people', {
        method: 'POST',
        body: {
          name: form.name.trim(),
          phone: form.phone.trim() || null,
          kind: 'COMPANY',
          email: form.email.trim() || null,
          address: form.address.trim() || null,
          notes: form.notes.trim() || null,
          defaultPay: null,
          isActive: true,
        },
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['deliveries', 'people'] }),
        qc.invalidateQueries({ queryKey: ['settings', 'delivery-people'] }),
      ]);
      onAdded(r.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Add delivery company" onClose={onClose}>
      <div className="field">
        <label htmlFor="company-name">Company name *</label>
        <input
          id="company-name"
          className="input"
          maxLength={80}
          value={form.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="company-phone">Phone</label>
          <input
            id="company-phone"
            className="input"
            inputMode="tel"
            maxLength={40}
            value={form.phone}
            onChange={(e) => set({ phone: e.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="company-email">Email</label>
          <input
            id="company-email"
            className="input"
            type="email"
            maxLength={120}
            value={form.email}
            onChange={(e) => set({ email: e.target.value })}
          />
        </div>
      </div>
      <div className="field">
        <label htmlFor="company-address">Address</label>
        <input
          id="company-address"
          className="input"
          maxLength={200}
          value={form.address}
          onChange={(e) => set({ address: e.target.value })}
        />
      </div>
      <div className="field">
        <label htmlFor="company-notes">Notes</label>
        <textarea
          id="company-notes"
          className="input"
          rows={2}
          maxLength={500}
          value={form.notes}
          onChange={(e) => set({ notes: e.target.value })}
        />
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Driver pay per delivery and other settings stay in Settings → Delivery people.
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
          Add company
        </button>
      </div>
    </Dialog>
  );
}
