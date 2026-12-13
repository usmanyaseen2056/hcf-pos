import { money } from '@hcf/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api/client';
import { Dialog } from '../components/Dialog';
import { amountText, moneyProblem } from '../numbers';
import { LoadState } from '../settings/common';
import type { CartLine } from './api';

export type ServiceLine = Extract<CartLine, { kind: 'SERVICE' }>;

interface ServiceOption {
  id: string;
  name: string;
  defaultPrice: string;
  isTaxable: boolean;
  /** Only "Price adjustment": money can also be taken off. */
  allowNegative: boolean;
}

/** "-75.00" → taken off, "75.00"; "75.00" → added, "75.00". */
export const splitAmount = (price: string) => ({
  off: price.startsWith('-'),
  amount: price.replace(/^-/, ''),
});

/**
 * "+ Add service" (client 2026-12-13): Assembly, Price adjustment … with its own price and an
 * optional note. A service has no stock and no cost (calculations §20).
 */
export function ServiceDialog({
  line,
  onClose,
  onSave,
}: {
  /** The service line being edited; none when adding. */
  line?: ServiceLine;
  onClose: () => void;
  onSave: (chosen: Pick<ServiceLine, 'serviceId' | 'price' | 'note'>) => void;
}) {
  const services = useQuery({
    queryKey: ['sales', 'services'],
    queryFn: () => api<ServiceOption[]>('/sales/services'),
  });
  const before = line ? splitAmount(line.price) : null;
  const [serviceId, setServiceId] = useState(line?.serviceId ?? '');
  const [amount, setAmount] = useState(before?.amount ?? '');
  const [off, setOff] = useState(before?.off ?? false);
  const [note, setNote] = useState(line?.note ?? '');
  const chosen = services.data?.find((s) => s.id === serviceId);
  const problem = moneyProblem(amount);
  const empty = !amount.trim();
  // A price adjustment of $0 does nothing; another service may be free.
  const zero = !problem && !empty && !!chosen?.allowNegative && money(amount).isZero();
  const choose = (id: string) => {
    setServiceId(id);
    const s = services.data?.find((x) => x.id === id);
    setAmount(s && !s.allowNegative ? s.defaultPrice : '');
    setOff(false);
  };
  return (
    <Dialog title={line ? 'Change service' : 'Add service'} onClose={onClose}>
      {!services.data ? (
        <LoadState query={services} />
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!chosen || empty || problem || zero) return;
            onSave({
              serviceId,
              price: `${chosen.allowNegative && off ? '-' : ''}${amount.trim()}`,
              note: note.trim() || null,
            });
          }}
        >
          <div className="field">
            <label htmlFor="service-id">Service</label>
            <select
              id="service-id"
              className="input"
              value={serviceId}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">Choose…</option>
              {services.data.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.isTaxable ? '' : ' (no GST)'}
                </option>
              ))}
            </select>
          </div>
          {chosen?.allowNegative && (
            <div className="choice-group" role="group" aria-label="Add or take off">
              <button
                type="button"
                className="choice"
                aria-pressed={!off}
                onClick={() => setOff(false)}
              >
                Add to the price
              </button>
              <button
                type="button"
                className="choice"
                aria-pressed={off}
                onClick={() => setOff(true)}
              >
                Take off the price
              </button>
            </div>
          )}
          <div className="field">
            <label htmlFor="service-price">
              {chosen?.allowNegative ? 'Amount (before GST)' : 'Price (before GST)'}
            </label>
            <input
              id="service-price"
              className="input"
              inputMode="decimal"
              placeholder="0.00"
              aria-invalid={!!problem}
              value={amount}
              onChange={(e) => setAmount(amountText(e.target.value))}
            />
            {problem && <span className="field__error">{problem}</span>}
          </div>
          <div className="field">
            <label htmlFor="service-note">Note (optional, printed)</label>
            <input
              id="service-note"
              className="input"
              maxLength={200}
              placeholder="e.g. Sofa price difference"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          {chosen?.allowNegative && off && (
            <p className="muted small" style={{ margin: 0 }}>
              Taking money off needs a Manager or Owner (PIN), and the total cannot go below $0.
            </p>
          )}
          <div className="dialog__actions">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn--primary"
              disabled={!chosen || empty || !!problem || zero}
            >
              {line ? 'Save' : 'Add to sale'}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
