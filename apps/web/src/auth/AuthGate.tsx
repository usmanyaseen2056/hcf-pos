import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, type ReactNode } from 'react';
import { isOutage } from '../api/client';
import { serverState, SERVER_STATE_LABEL, useHealth, type ServerState } from '../api/health';
import { useMe, type Me } from '../api/session';
import { ChangePasswordScreen, LockScreen, ServerDownScreen, SignInScreen } from './screens';

/** The screen locks after 10 minutes without use (the API enforces it too). */
export const IDLE_LOCK_MS = 10 * 60 * 1000;

/** Lock this screen after 10 minutes with no mouse, touch or keyboard use. */
function useIdleLock(me: Me | null | undefined) {
  const qc = useQueryClient();
  const last = useRef(0); // set when the effect starts
  useEffect(() => {
    if (!me || me.locked) return;
    last.current = Date.now();
    const bump = () => {
      last.current = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const timer = window.setInterval(() => {
      if (Date.now() - last.current > IDLE_LOCK_MS) {
        qc.setQueryData<Me | null>(['me'], (old) => (old ? { ...old, locked: true } : old));
      }
    }, 15_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump));
      window.clearInterval(timer);
    };
  }, [me, qc]);
}

/**
 * When the shop server or the database comes back (owner bug 4: "pnpm db:up"), re-read every
 * screen's data, so nothing stays empty or shows an old error — no reload needed.
 */
function useRecoverWhenBack(state: ServerState) {
  const qc = useQueryClient();
  const previous = useRef<ServerState>(state);
  useEffect(() => {
    const was = previous.current;
    previous.current = state;
    if (state === 'connected' && (was === 'database-down' || was === 'unreachable')) {
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'health' });
    }
  }, [state, qc]);
}

/**
 * Decides what this computer shows: "Cannot reach the shop server", the sign-in screen, the lock
 * screen, the change-password screen — or the app.
 */
export function AuthGate({ children }: { children: (me: Me) => ReactNode }) {
  const health = useHealth();
  const me = useMe();
  const state = serverState(health);
  useIdleLock(me.data);
  useRecoverWhenBack(state);

  if (health.isError) {
    return (
      <ServerDownScreen
        retrying={health.isFetching}
        onRetry={() => {
          void health.refetch();
          void me.refetch();
        }}
      />
    );
  }
  if (me.isPending) return <p className="muted center loading">Loading…</p>;
  // The database being away is not a sign-out: keep the person's screen (the pill says why).
  const signedIn = me.data && (!me.isError || isOutage(me.error)) ? me.data : null;
  if (!signedIn) {
    return (
      <SignInScreen
        notice={
          state === 'database-down' || isOutage(me.error)
            ? `${SERVER_STATE_LABEL['database-down']}. Sign-in works again by itself when it is back.`
            : undefined
        }
      />
    );
  }
  if (signedIn.locked) return <LockScreen me={signedIn} />;
  if (signedIn.mustChangePassword) return <ChangePasswordScreen me={signedIn} />;
  return <>{children(signedIn)}</>;
}
