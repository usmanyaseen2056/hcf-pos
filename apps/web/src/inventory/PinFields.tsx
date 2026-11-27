import { useStockApprovers } from './api';

export interface PinValue {
  approverId: string;
  pin: string;
}

/** "Manager / Owner PIN": who approves, and their PIN. The PIN is sent once and never stored. */
export function PinFields({
  value,
  onChange,
}: {
  value: PinValue;
  onChange: (v: PinValue) => void;
}) {
  const approvers = useStockApprovers();
  return (
    <div className="form-grid">
      <div className="field">
        <label htmlFor="pin-approver">Approved by</label>
        <select
          id="pin-approver"
          className="input"
          value={value.approverId}
          onChange={(e) => onChange({ ...value, approverId: e.target.value })}
        >
          <option value="">Choose…</option>
          {approvers.data?.map((a) => (
            <option key={a.id} value={a.id}>
              {a.fullName} ({a.role})
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="pin-code">Manager / Owner PIN</label>
        <input
          id="pin-code"
          className="input"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={value.pin}
          onChange={(e) => onChange({ ...value, pin: e.target.value.replace(/\D/g, '') })}
        />
      </div>
    </div>
  );
}

export const pinBody = (v: PinValue) => ({
  approverId: v.approverId || null,
  pin: v.pin || null,
});
