import { dayColumn } from '@hcf/core';
import { useState } from 'react';
import { Dialog } from '../components/Dialog';
import { amountText, moneyProblem } from '../numbers';
import { DeliveryPeopleOptions } from './DeliveryPeopleOptions';
import {
  TIME_SLOTS,
  slotOf,
  slotTimes,
  timeWindowProblem,
  type SlotValue,
} from './DeliveryWhenFields';

type DeliveryPerson = {
  id: string;
  name: string;
  kind: 'IN_HOUSE' | 'COMPANY';
  phone: string | null;
  address: string | null;
};

/** What the sale's delivery pop-up edits; saved into the cart only with "Save delivery". */
export interface DeliveryDraft {
  /** "0" or an amount before GST, as typed. */
  charge: string;
  date: string;
  windowStart: string;
  windowEnd: string;
  deliveryPersonId: string;
}

/** "Wed, Dec 23" for a date column ("2026-12-23"). */
/** "Jan 5" (for the small "Due" button). */
export const monthDay = (date: string) =>
  dayColumn(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export const shortDay = (date: string) =>
  dayColumn(date).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** "Morning 9–12", "14:00–16:00", or '' for any time. */
export function windowLabel(from: string, to: string) {
  const slot = slotOf(from, to);
  if (slot === 'any') return 'Any time';
  if (slot !== 'custom') return TIME_SLOTS.find((s) => s.value === slot)!.label;
  return from || to ? `${from || '…'}–${to || '…'}` : 'Any time';
}

/**
 * The sale's delivery in one pop-up (docs: approved POS cart design, 2026-12-22): charge, date,
 * who delivers (+ Add delivery company) and the time window as buttons. The times count only with
 * a date (owner, 2026-12-09), so the time buttons wait for the date.
 */
export function DeliveryDialog({
  initial,
  draft,
  onDraft,
  people,
  canPickDriver,
  canAddCompany,
  onAddCompany,
  onClose,
  onSave,
}: {
  initial: DeliveryDraft;
  /** The draft lives in the page, so "+ Add delivery company" can choose the new company. */
  draft: DeliveryDraft;
  onDraft: (d: DeliveryDraft) => void;
  people: DeliveryPerson[];
  canPickDriver: boolean;
  canAddCompany: boolean;
  onAddCompany: () => void;
  onClose: () => void;
  onSave: (d: DeliveryDraft) => void;
}) {
  // "Custom" stays open while its boxes are still empty (empty times alone read as "Any time").
  const [custom, setCustom] = useState(
    () => !!initial.date && slotOf(initial.windowStart, initial.windowEnd) === 'custom',
  );
  const [tried, setTried] = useState(false);
  const d = draft;
  const set = (patch: Partial<DeliveryDraft>) => onDraft({ ...d, ...patch });
  const slot: SlotValue = custom ? 'custom' : slotOf(d.windowStart, d.windowEnd);
  const chargeProblem = moneyProblem(d.charge);
  const timeProblem = d.date && custom ? timeWindowProblem(d.windowStart, d.windowEnd) : null;
  const person = people.find((p) => p.id === d.deliveryPersonId);
  const choose = (v: SlotValue) => {
    setCustom(v === 'custom');
    const t = slotTimes(v);
    set({ windowStart: t.from, windowEnd: t.to });
  };
  const save = () => {
    setTried(true);
    if (chargeProblem || timeProblem) return;
    // The times count only with a date.
    onSave(d.date ? d : { ...d, windowStart: '', windowEnd: '' });
  };
  return (
    <Dialog title="Delivery details" onClose={onClose}>
      <div className="delivery-dialog">
        <div className="delivery-dialog__grid">
          <div className="field">
            <label htmlFor="delivery-charge">Delivery charge ($, before GST)</label>
            <input
              id="delivery-charge"
              className="input"
              inputMode="decimal"
              aria-invalid={!!chargeProblem}
              value={d.charge === '0' ? '' : d.charge}
              placeholder="0.00"
              onChange={(e) =>
                set({
                  charge: amountText(e.target.value) === '' ? '0' : amountText(e.target.value),
                })
              }
            />
            {chargeProblem && <span className="field__error">{chargeProblem}</span>}
          </div>
          <div className="field">
            <label htmlFor="delivery-date">Delivery date</label>
            <input
              id="delivery-date"
              className="input"
              type="date"
              value={d.date}
              onChange={(e) => set({ date: e.target.value })}
            />
          </div>
        </div>

        {canPickDriver && (
          <div className="delivered-by" role="group" aria-label="Delivered by">
            <div className="delivered-by__head">
              <strong>Delivered by</strong>
              <span className="muted small">optional</span>
            </div>
            <div className="delivery-dialog__by">
              <select
                id="delivery-company"
                aria-label="Delivery company"
                className="input"
                value={d.deliveryPersonId}
                onChange={(e) => set({ deliveryPersonId: e.target.value })}
              >
                <option value="">Not chosen yet</option>
                <DeliveryPeopleOptions people={people} />
              </select>
              {canAddCompany && (
                <button type="button" className="btn" onClick={onAddCompany}>
                  + Add delivery company
                </button>
              )}
            </div>
            {person && (person.phone || person.address) && (
              <div className="small" data-testid="delivered-by-details">
                {person.phone && <span className="block">☎ {person.phone}</span>}
                {person.address && <span className="block">{person.address}</span>}
              </div>
            )}
            {!canAddCompany && (
              <span className="muted small">To add a new company, ask a Manager or the Owner.</span>
            )}
          </div>
        )}

        <div className="field">
          <span className="label" id="delivery-window-label">
            Time {d.date ? '' : <span className="muted small">(pick a date first)</span>}
          </span>
          <div className="choice-group" role="group" aria-label="Time window">
            {[
              ...TIME_SLOTS.map((s) => [s.value, s.label] as const),
              ['custom', 'Custom'] as const,
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`btn${d.date && slot === value ? ' btn--dark' : ''}`}
                aria-pressed={!!d.date && slot === value}
                disabled={!d.date}
                onClick={() => choose(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {d.date && custom && (
          <div className="delivery-when__custom" role="group" aria-label="Custom time window">
            <div className="field">
              <label htmlFor="delivery-from">From</label>
              <input
                id="delivery-from"
                className="input"
                type="time"
                step={900}
                aria-invalid={!!timeProblem}
                value={d.windowStart}
                onChange={(e) => set({ windowStart: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="delivery-to">To</label>
              <input
                id="delivery-to"
                className="input"
                type="time"
                step={900}
                aria-invalid={!!timeProblem}
                value={d.windowEnd}
                onChange={(e) => set({ windowEnd: e.target.value })}
              />
            </div>
            {timeProblem && (
              <p className="field__error delivery-when__error" role="alert">
                {timeProblem}
              </p>
            )}
          </div>
        )}
        <p className="muted small" style={{ margin: 0 }}>
          GST is added to the delivery charge. The date and driver can be changed later from the
          invoice.
        </p>
        {tried && (chargeProblem || timeProblem) && (
          <p className="alert alert--danger small" style={{ margin: 0 }}>
            Fix the box marked in red first.
          </p>
        )}
      </div>
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn--primary" onClick={save}>
          Save delivery
        </button>
      </div>
    </Dialog>
  );
}
