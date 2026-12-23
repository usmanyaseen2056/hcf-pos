import { addDays } from '@hcf/core';
import { useState } from 'react';

/** The choices of "Payment due" (reviewer 2026-12-12): 0 days = "On receipt" (the invoice date). */
export const DUE_DAYS = [0, 15, 30];
export const dueLabel = (days: number) => (days === 0 ? 'On receipt' : `${days} days`);

/**
 * "Payment due": On receipt / 15 / 30 days / pick a date. `value` is a date ("2026-12-27"), or ''
 * for the default (`defaultDays` after today), which the server then works out itself.
 */
export function PaymentDueField({
  id,
  testId,
  label,
  today,
  defaultDays,
  value,
  onChange,
  disabled = false,
  autoFocus = false,
}: {
  id: string;
  testId: string;
  label: string;
  today: string;
  defaultDays: number;
  value: string;
  onChange: (date: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const options = [...new Set([...DUE_DAYS, defaultDays])].sort((a, b) => a - b);
  const current = value || addDays(today, defaultDays);
  const days = options.find((n) => addDays(today, n) === current);
  // An empty value is the default again (e.g. after "Clear"), so the date box closes.
  const showDate = value !== '' && (picking || days === undefined);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <select
          id={id}
          className="input"
          data-testid={testId}
          disabled={disabled}
          autoFocus={autoFocus}
          value={showDate ? 'DATE' : String(days)}
          onChange={(e) => {
            if (e.target.value === 'DATE') {
              setPicking(true);
              onChange(current);
              return;
            }
            const n = Number(e.target.value);
            setPicking(false);
            onChange(n === defaultDays ? '' : addDays(today, n));
          }}
        >
          {options.map((n) => (
            <option key={n} value={n}>
              {dueLabel(n)}
            </option>
          ))}
          <option value="DATE">Pick a date…</option>
        </select>
        {showDate && (
          <input
            type="date"
            className="input"
            aria-label="Payment due date"
            data-testid={`${testId}-date`}
            disabled={disabled}
            min={today}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
        )}
      </div>
    </div>
  );
}
