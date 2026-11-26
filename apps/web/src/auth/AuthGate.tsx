import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, type ReactNode } from 'react';
import { serverState, SERVER_STATE_LABEL, useHealth } from '../api/health';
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
 * Decides what this computer shows: "Cannot reach the shop server", the sign-in screen, the lock
 * screen, the change-password screen — or the app.
 */
export function AuthGate({ children }: { children: (me: Me) => ReactNode }) {
  const health = useHealth();
  const me = useMe();
  useIdleLock(me.data);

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
  if (me.isError || !me.data) {
    const state = serverState(health);
    return (
      <SignInScreen
        notice={
          state === 'database-down'
            ? `${SERVER_STATE_LABEL[state]}. Sign-in works again when it is back.`
            : undefined
        }
      />
    );
  }
  if (me.data.locked) return <LockScreen me={me.data} />;
  if (me.data.mustChangePassword) return <ChangePasswordScreen me={me.data} />;
  return <>{children(me.data)}</>;
}
