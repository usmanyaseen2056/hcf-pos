import { INVOICE_NOTE_EXAMPLE, INVOICE_NOTE_MAX } from '@hcf/core';

/**
 * "Note on invoice" (client 2026-12-20): one optional line for this bill, printed bold above the
 * footer of the invoice's last page. Empty = nothing printed. It cannot change once the invoice is
 * issued.
 */
export function InvoiceNoteField({
  id,
  testId,
  value,
  onChange,
  disabled = false,
  autoFocus = false,
  counter = false,
}: {
  id: string;
  testId: string;
  value: string;
  onChange: (note: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  /** "42 / 150" under the box. */
  counter?: boolean;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>Note on invoice (optional)</label>
      <input
        id={id}
        className="input"
        data-testid={testId}
        maxLength={INVOICE_NOTE_MAX}
        placeholder={`e.g. ${INVOICE_NOTE_EXAMPLE}`}
        disabled={disabled}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[\r\n]+/g, ' '))}
      />
      {counter && (
        <span className="muted small" data-testid={`${testId}-count`}>
          {value.length} / {INVOICE_NOTE_MAX}
        </span>
      )}
    </div>
  );
}
