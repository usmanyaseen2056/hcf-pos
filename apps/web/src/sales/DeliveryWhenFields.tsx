import { useState } from 'react';

/**
 * When the delivery happens, in one compact row: Date | Time window (owner, 2026-12-09).
 * The time window is a quick slot or "Custom…" (From and To). Stored as before: windowStart /
 * windowEnd "HH:mm", or empty for "Any time". Used on the sale screen and in "Schedule delivery".
 */

export const TIME_SLOTS = [
  { value: 'any', label: 'Any time', from: '', to: '' },
  { value: 'morning', label: 'Morning 9–12', from: '09:00', to: '12:00' },
  { value: 'afternoon', label: 'Afternoon 12–4', from: '12:00', to: '16:00' },
  { value: 'evening', label: 'Evening 4–8', from: '16:00', to: '20:00' },
] as const;

export type SlotValue = (typeof TIME_SLOTS)[number]['value'] | 'custom';

/** The times a quick slot stands for ("custom" starts empty until the times are chosen). */
export function slotTimes(slot: SlotValue): { from: string; to: string } {
  const s = TIME_SLOTS.find((x) => x.value === slot);
  return s ? { from: s.from, to: s.to } : { from: '', to: '' };
}

/** Which slot two saved times are: a quick slot when they match one exactly, otherwise custom. */
export function slotOf(from: string, to: string): SlotValue {
  return TIME_SLOTS.find((x) => x.from === from && x.to === to)?.value ?? 'custom';
}

/** "To" must be later than "From" when both are given (times are "HH:mm", so text order works). */
export function timeWindowProblem(from: string, to: string): string | null {
  return from && to && to <= from ? 'The "To" time must be later than the "From" time.' : null;
}

export function DeliveryWhenFields({
  idPrefix,
  dateLabel,
  date,
  onDate,
  from,
  to,
  onTimes,
  showTimes = true,
}: {
  idPrefix: string;
  dateLabel: string;
  date: string;
  onDate: (v: string) => void;
  from: string;
  to: string;
  onTimes: (from: string, to: string) => void;
  /** False for a pickup: only the date. */
  showTimes?: boolean;
}) {
  // "Custom…" stays open while its boxes are still empty (empty times alone read as "Any time").
  const [custom, setCustom] = useState(() => slotOf(from, to) === 'custom');
  const slot: SlotValue = custom ? 'custom' : slotOf(from, to);
  const problem = date && custom ? timeWindowProblem(from, to) : null;
  const ids = {
    date: `${idPrefix}-date`,
    slot: `${idPrefix}-window`,
    from: `${idPrefix}-from`,
    to: `${idPrefix}-to`,
    error: `${idPrefix}-window-error`,
  };
  const choose = (v: SlotValue) => {
    setCustom(v === 'custom');
    const t = slotTimes(v);
    onTimes(t.from, t.to);
  };
  return (
    <div className="delivery-when form-grid__full">
      <div className="field">
        <label htmlFor={ids.date}>{dateLabel}</label>
        <input
          id={ids.date}
          className="input"
          type="date"
          value={date}
          onChange={(e) => onDate(e.target.value)}
        />
      </div>
      {showTimes && (
        <div className="field">
          <label htmlFor={ids.slot}>Time window</label>
          <select
            id={ids.slot}
            className="input"
            disabled={!date}
            value={date ? slot : 'none'}
            onChange={(e) => choose(e.target.value as SlotValue)}
          >
            {!date && <option value="none">Pick a date first</option>}
            {TIME_SLOTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
            <option value="custom">Custom…</option>
          </select>
        </div>
      )}
      {showTimes && date && custom && (
        <div className="delivery-when__custom" role="group" aria-label="Custom time window">
          <div className="field">
            <label htmlFor={ids.from}>From</label>
            <input
              id={ids.from}
              className="input"
              type="time"
              step={900}
              aria-invalid={!!problem}
              aria-describedby={problem ? ids.error : undefined}
              value={from}
              onChange={(e) => onTimes(e.target.value, to)}
            />
          </div>
          <div className="field">
            <label htmlFor={ids.to}>To</label>
            <input
              id={ids.to}
              className="input"
              type="time"
              step={900}
              aria-invalid={!!problem}
              aria-describedby={problem ? ids.error : undefined}
              value={to}
              onChange={(e) => onTimes(from, e.target.value)}
            />
          </div>
          {problem && (
            <span id={ids.error} className="field__error small delivery-when__error" role="alert">
              {problem}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
