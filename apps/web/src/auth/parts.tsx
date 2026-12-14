/** The shared look of the sign-in, lock and first-run screens. */
import type { ReactNode } from 'react';
import { Logo } from '../layout/Logo';

export function Brand({ subtitle }: { subtitle: string }) {
  return (
    <div className="auth-brand">
      <Logo className="auth-brand__logo" fallback="HCF" />
      <div>
        <p className="auth-brand__name">Home Comfort Furniture</p>
        <p className="muted auth-brand__sub">{subtitle}</p>
      </div>
    </div>
  );
}

export function AuthPage({ children, dark = false }: { children: ReactNode; dark?: boolean }) {
  return (
    <div className={`auth-page${dark ? ' auth-page--dark' : ''}`}>
      <div className="auth-column">{children}</div>
    </div>
  );
}

export function Field(props: {
  id: string;
  label: string;
  type?: string;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
  autoComplete?: string;
}) {
  return (
    <div className="field">
      <label htmlFor={props.id}>{props.label}</label>
      <input
        id={props.id}
        className="input"
        type={props.type ?? 'text'}
        value={props.value}
        autoFocus={props.autoFocus}
        autoComplete={props.autoComplete}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </div>
  );
}

export const Alert = ({ children }: { children: ReactNode }) => (
  <p className="alert alert--danger" role="alert">
    {children}
  </p>
);
