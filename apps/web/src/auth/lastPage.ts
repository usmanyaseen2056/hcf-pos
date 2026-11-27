import type { Me } from '../api/session';
import { pageAllowed } from '../menu';

/**
 * The page a signed-in person was last on, in this browser tab only (sessionStorage).
 * Owner rule (Phase 03 bug 1): after every sign-in a person starts on their Dashboard. Only when
 * their session ended by itself (04:00, password reset, screen left signed in) and the SAME person
 * signs in again are they taken back to their page — and only if they may still open it.
 * "Sign out" forgets it.
 */
const KEY = 'hcf.lastPage';

interface Saved {
  userId: string;
  path: string;
}

export function rememberPage(userId: string, path: string): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ userId, path } satisfies Saved));
  } catch {
    // Private mode or storage full: then everyone simply starts on the Dashboard.
  }
}

export function forgetPage(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // nothing to forget
  }
}

function saved(): Saved | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null;
    return typeof value?.userId === 'string' && typeof value.path === 'string'
      ? { userId: value.userId, path: value.path }
      : null;
  } catch {
    return null;
  }
}

/** Where to go right after `me` signed in: their saved page, or their Dashboard. */
export function pageAfterSignIn(me: Pick<Me, 'user' | 'permissions'>): string {
  const last = saved();
  if (!last || last.userId !== me.user.id) return '/';
  const pathname = last.path.split(/[?#]/)[0] ?? '/';
  return last.path.startsWith('/') && pageAllowed(pathname, me.permissions) ? last.path : '/';
}
