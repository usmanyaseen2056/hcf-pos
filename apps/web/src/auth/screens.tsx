import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api, errorMessage } from '../api/client';
import { useChangePassword, useSignIn, useSignOut, useUnlock, type Me } from '../api/session';
import { Logo } from '../layout/Logo';
import { savedWorkstation, saveWorkstation, type WorkstationChoice } from './workstation';

interface UserTile {
  id: string;
  username: string;
  fullName: string;
  initials: string;
  role: string;
}

function Brand({ subtitle }: { subtitle: string }) {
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

function AuthPage({ children, dark = false }: { children: ReactNode; dark?: boolean }) {
  return (
    <div className={`auth-page${dark ? ' auth-page--dark' : ''}`}>
      <div className="auth-column">{children}</div>
    </div>
  );
}

function Field(props: {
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

const Alert = ({ children }: { children: ReactNode }) => (
  <p className="alert alert--danger" role="alert">
    {children}
  </p>
);

/** "Who is signing in?" — user tiles, then the password (docs/screens/Main.dc.html). */
export function SignInScreen({ notice }: { notice?: string | undefined }) {
  const [workstation, setWorkstation] = useState<WorkstationChoice | null>(savedWorkstation);
  const [choosingPc, setChoosingPc] = useState(false);
  const [selected, setSelected] = useState<UserTile | null>(null);
  const [password, setPassword] = useState('');
  const [setupName, setSetupName] = useState('');
  const [setupUsername, setSetupUsername] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupPc, setSetupPc] = useState('PC-1');
  const [setupError, setSetupError] = useState('');
  const [setupSaving, setSetupSaving] = useState(false);
  const signIn = useSignIn();
  const setupStatus = useQuery({
    queryKey: ['setup', 'status'],
    queryFn: () => api<{ needsSetup: boolean }>('/setup/status', { background: true }),
  });
  const users = useQuery({
    queryKey: ['auth', 'users'],
    queryFn: () => api<UserTile[]>('/auth/users', { background: true }),
    // Users added or made inactive on another PC appear here without a reload.
    refetchInterval: 15_000,
  });
  const workstations = useQuery({
    queryKey: ['workstations'],
    queryFn: () => api<WorkstationChoice[]>('/workstations'),
  });

  if (setupStatus.isSuccess && setupStatus.data.needsSetup) {
    const submitSetup = async (event: FormEvent) => {
      event.preventDefault();
      setSetupSaving(true);
      setSetupError('');
      try {
        await api('/setup/owner', {
          method: 'POST',
          body: {
            fullName: setupName,
            username: setupUsername,
            password: setupPassword,
            workstationName: setupPc,
          },
        });
        await setupStatus.refetch();
        await users.refetch();
        window.location.reload();
      } catch (error) {
        setSetupError(errorMessage(error));
      } finally {
        setSetupSaving(false);
      }
    };
    return (
      <AuthPage>
        <Brand subtitle="First-time setup" />
        <section className="card card--auth">
          <form className="stack" onSubmit={(event) => void submitSetup(event)}>
            <h2 className="card__title">Create the first Owner</h2>
            <p className="muted">
              This is a one-time setup for the real shop. No demo users or data are created.
            </p>
            <Field
              id="setup-name"
              label="Owner full name"
              value={setupName}
              onChange={setSetupName}
              autoFocus
            />
            <Field
              id="setup-username"
              label="Sign-in name"
              value={setupUsername}
              onChange={setSetupUsername}
            />
            <Field
              id="setup-password"
              label="Password (at least 8 characters)"
              type="password"
              value={setupPassword}
              onChange={setSetupPassword}
              autoComplete="new-password"
            />
            <Field id="setup-pc" label="Computer name" value={setupPc} onChange={setSetupPc} />
            {setupError && <Alert>{setupError}</Alert>}
            <button
              type="submit"
              className="btn btn--primary btn--main"
              disabled={setupSaving || !setupName || !setupUsername || setupPassword.length < 8}
            >
              {setupSaving ? 'Creating…' : 'Create Owner'}
            </button>
          </form>
        </section>
      </AuthPage>
    );
  }

  // A new computer: wait for the list of PCs, so "Who is signing in?" never flashes up before
  // "Which computer is this?".
  if (!workstation && workstations.isPending) {
    return (
      <AuthPage>
        <Brand subtitle="Point of Sale" />
        <p className="muted center">Loading…</p>
      </AuthPage>
    );
  }
  const needsPc = choosingPc || (!workstation && (workstations.data?.length ?? 0) > 0);
  if (needsPc) {
    return (
      <AuthPage>
        <Brand subtitle="Point of Sale" />
        <section className="card card--auth">
          <h2 className="card__title">Which computer is this?</h2>
          <p className="muted">
            Asked once on each computer. It is shown on screen and in the activity log.
          </p>
          <div className="tiles">
            {workstations.data?.map((pc) => (
              <button
                key={pc.id}
                type="button"
                className="tile"
                onClick={() => {
                  saveWorkstation(pc);
                  setWorkstation(pc);
                  setChoosingPc(false);
                }}
              >
                <span className="tile__name">{pc.name}</span>
              </button>
            ))}
          </div>
        </section>
      </AuthPage>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    signIn.mutate(
      { username: selected.username, password, workstationId: workstation?.id ?? null },
      { onSettled: () => setPassword('') },
    );
  };

  return (
    <AuthPage>
      <Brand subtitle={`Point of Sale${workstation ? ` · ${workstation.name}` : ''}`} />
      {notice && <Alert>{notice}</Alert>}
      <section className="card card--auth">
        <form className="stack" onSubmit={submit}>
          <h2 className="card__title">Who is signing in?</h2>
          <p className="muted">Tap your name, then enter your password.</p>
          <div className="tiles">
            {users.data?.map((u) => (
              <button
                key={u.id}
                type="button"
                className="tile"
                aria-pressed={selected?.id === u.id}
                onClick={() => {
                  setSelected(u);
                  signIn.reset();
                }}
              >
                <span className="avatar avatar--lg" aria-hidden="true">
                  {u.initials}
                </span>
                <span className="tile__name">{u.fullName}</span>
                <span className="muted tile__role">{u.role}</span>
              </button>
            ))}
          </div>
          {selected && (
            <Field
              id="pw"
              label={`Password for ${selected.fullName}`}
              type="password"
              value={password}
              onChange={setPassword}
              autoFocus
              autoComplete="current-password"
            />
          )}
          {signIn.isError && <Alert>{errorMessage(signIn.error)}</Alert>}
          <button
            type="submit"
            className="btn btn--primary btn--main"
            disabled={!selected || !password || signIn.isPending}
          >
            {signIn.isPending ? 'Signing in…' : 'Sign in'}
          </button>
          <p className="muted center small">Forgot password? Ask the Owner to reset it.</p>
        </form>
      </section>
      <p className="muted center small">
        Screen locks automatically after 10 minutes without use.
        {workstations.data && workstations.data.length > 0 && (
          <>
            {' '}
            <button type="button" className="link-button" onClick={() => setChoosingPc(true)}>
              Change computer
            </button>
          </>
        )}
      </p>
    </AuthPage>
  );
}

/** Locked after 10 minutes without use (docs/screens/LockScreen.dc.html). */
export function LockScreen({ me }: { me: Me }) {
  const [password, setPassword] = useState('');
  const unlock = useUnlock();
  const signOut = useSignOut();
  return (
    <AuthPage dark>
      <section className="card card--auth">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            unlock.mutate(password, { onSettled: () => setPassword('') });
          }}
        >
          <div className="center lock-icon" aria-hidden="true">
            <svg
              width="40"
              height="40"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
          </div>
          <h2 className="center auth-title">Screen locked</h2>
          <p className="muted center">
            Locked after 10 minutes without use. {me.user.fullName} is still signed in
            {me.workstation ? ` on ${me.workstation}` : ''}.
          </p>
          <Field
            id="lpw"
            label="Password"
            type="password"
            value={password}
            onChange={setPassword}
            autoFocus
            autoComplete="current-password"
          />
          {unlock.isError && <Alert>{errorMessage(unlock.error)}</Alert>}
          <button
            type="submit"
            className="btn btn--primary btn--main"
            disabled={!password || unlock.isPending}
          >
            Unlock
          </button>
          <p className="center">
            <button type="button" className="link-button" onClick={() => signOut.mutate()}>
              Sign in as someone else
            </button>
          </p>
        </form>
      </section>
    </AuthPage>
  );
}

/** First sign-in with a temporary password (or after the Owner reset it). */
export function ChangePasswordScreen({ me }: { me: Me }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const change = useChangePassword();
  const signOut = useSignOut();
  const mismatch = repeat.length > 0 && next !== repeat;
  return (
    <AuthPage>
      <Brand subtitle={`Welcome, ${me.user.fullName}`} />
      <section className="card card--auth">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!mismatch) change.mutate({ currentPassword: current, newPassword: next });
          }}
        >
          <h2 className="card__title">Choose your own password</h2>
          <p className="muted">At least 8 characters, and different from the temporary password.</p>
          <Field
            id="cur"
            label="Temporary password"
            type="password"
            value={current}
            onChange={setCurrent}
            autoFocus
            autoComplete="current-password"
          />
          <Field
            id="new"
            label="New password"
            type="password"
            value={next}
            onChange={setNext}
            autoComplete="new-password"
          />
          <Field
            id="rep"
            label="New password again"
            type="password"
            value={repeat}
            onChange={setRepeat}
            autoComplete="new-password"
          />
          {mismatch && <Alert>The two new passwords are not the same.</Alert>}
          {change.isError && <Alert>{errorMessage(change.error)}</Alert>}
          <button
            type="submit"
            className="btn btn--primary btn--main"
            disabled={!current || next.length < 8 || mismatch || change.isPending}
          >
            Save new password
          </button>
          <p className="center">
            <button type="button" className="link-button" onClick={() => signOut.mutate()}>
              Sign out
            </button>
          </p>
        </form>
      </section>
    </AuthPage>
  );
}

/** The API does not answer (docs/screens/ServerDown.dc.html). */
export function ServerDownScreen({
  onRetry,
  retrying,
}: {
  onRetry: () => void;
  retrying: boolean;
}) {
  const pc = savedWorkstation()?.name;
  return (
    <AuthPage>
      <section className="card card--auth" role="alert">
        <div className="stack">
          <h2 className="card__title">Cannot reach the shop server</h2>
          <p className="muted">
            This computer{pc ? ` (${pc})` : ''} cannot connect to the main shop computer. Nothing
            you entered is lost.
          </p>
          <p className="strong">Please check:</p>
          <ul className="checklist">
            <li>The main shop computer (the front-counter PC) is switched on.</li>
            <li>The network cable or Wi-Fi is connected on both computers.</li>
            <li>The router / switch has its lights on.</li>
          </ul>
          <button
            type="button"
            className="btn btn--primary btn--main"
            onClick={onRetry}
            disabled={retrying}
          >
            {retrying ? 'Trying…' : 'Try again'}
          </button>
          <p className="muted small">Still not working? Call support: [SUPPORT PHONE]</p>
        </div>
      </section>
    </AuthPage>
  );
}

export function AccessRefusedPage() {
  return (
    <section className="card" role="alert">
      <h2 className="card__title">Access refused</h2>
      <p className="muted" style={{ margin: 0 }}>
        You do not have permission to open this page. Ask the Owner if you need it.
      </p>
    </section>
  );
}
