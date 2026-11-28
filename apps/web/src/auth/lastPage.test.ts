import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, isOutage, ServerUnreachableError } from '../api/client';
import type { PermissionCode } from '../api/session';
import { pageAllowed } from '../menu';
import { forgetPage, pageAfterSignIn, rememberPage } from './lastPage';

/** sessionStorage for the tests (they run in Node, not a browser). */
class MemoryStorage {
  private items = new Map<string, string>();
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}

const owner = { user: { id: 'owner-1' }, permissions: ['SETTINGS_MANAGE', 'SEE_COST_PROFIT'] };
const bilal = { user: { id: 'bilal-1' }, permissions: ['SALE_CREATE'] };
const who = (p: { user: { id: string }; permissions: string[] }) =>
  ({
    user: { ...p.user, fullName: '', initials: '', role: '' },
    permissions: p.permissions as PermissionCode[],
  }) as Parameters<typeof pageAfterSignIn>[0];

describe('the page after sign-in (owner bug 1)', () => {
  beforeEach(() => {
    (globalThis as { sessionStorage?: unknown }).sessionStorage = new MemoryStorage();
  });

  it('starts on the Dashboard when nothing is saved', () => {
    expect(pageAfterSignIn(who(owner))).toBe('/');
  });
  it("never opens the previous person's page", () => {
    rememberPage('owner-1', '/settings/users');
    expect(pageAfterSignIn(who(bilal))).toBe('/');
  });
  it('returns the same person to their page (with its search)', () => {
    rememberPage('owner-1', '/settings/activity?page=2');
    expect(pageAfterSignIn(who(owner))).toBe('/settings/activity?page=2');
  });
  it('does not restore a page the same person may no longer open', () => {
    rememberPage('bilal-1', '/settings/users');
    expect(pageAfterSignIn(who(bilal))).toBe('/');
  });
  it('sign-out forgets the page', () => {
    rememberPage('owner-1', '/settings/tax');
    forgetPage();
    expect(pageAfterSignIn(who(owner))).toBe('/');
  });
  it('ignores a damaged saved value', () => {
    sessionStorage.setItem('hcf.lastPage', '{not json');
    expect(pageAfterSignIn(who(owner))).toBe('/');
    sessionStorage.setItem(
      'hcf.lastPage',
      JSON.stringify({ userId: 'owner-1', path: 'https://x' }),
    );
    expect(pageAfterSignIn(who(owner))).toBe('/');
  });
});

describe('pageAllowed', () => {
  it('uses the same permissions as the menu, plus the Owner dashboard', () => {
    expect(pageAllowed('/', [])).toBe(true);
    expect(pageAllowed('/settings/tax', ['SETTINGS_MANAGE'])).toBe(true);
    expect(pageAllowed('/settings/tax', ['SALE_CREATE'])).toBe(false);
    expect(pageAllowed('/owner', ['SEE_COST_PROFIT'])).toBe(true);
    expect(pageAllowed('/owner', ['SETTINGS_MANAGE'])).toBe(false);
    expect(pageAllowed('/no-such-page', ['SETTINGS_MANAGE'])).toBe(false);
  });

  it('inventory: everyone sees the list; adding, importing and changing stock need their permission', () => {
    expect(pageAllowed('/inventory', ['SALE_CREATE'])).toBe(true);
    expect(pageAllowed('/inventory/skus/abc', ['SALE_CREATE'])).toBe(true);
    expect(pageAllowed('/inventory/import', ['SALE_CREATE'])).toBe(false);
    expect(pageAllowed('/inventory/import', ['PRODUCTS_MANAGE'])).toBe(true);
    expect(pageAllowed('/inventory/new/set', ['STOCK_MANAGE'])).toBe(false);
    expect(pageAllowed('/inventory/adjust', ['PRODUCTS_MANAGE'])).toBe(false);
    expect(pageAllowed('/inventory/count', ['STOCK_MANAGE'])).toBe(true);
    expect(pageAllowed('/reports/stock', ['REPORTS_OWN'])).toBe(false);
    expect(pageAllowed('/reports/stock', ['REPORTS_ALL'])).toBe(true);
  });

  it('the Re-stock list needs STOCK_MANAGE (Owner, or a Manager who was given it)', () => {
    expect(pageAllowed('/inventory/restock', ['STOCK_MANAGE'])).toBe(true);
    expect(pageAllowed('/inventory/restock', ['SEE_COST_PROFIT', 'SALE_CREATE'])).toBe(false);
    expect(pageAllowed('/inventory/restock', ['SALE_CREATE', 'REPORTS_OWN'])).toBe(false);
  });
});

describe('isOutage (owner bug 4)', () => {
  it('is true only for "server or database away", never for a sign-out or a refusal', () => {
    expect(isOutage(new ServerUnreachableError())).toBe(true);
    expect(isOutage(new ApiError(503, 'DATABASE_UNAVAILABLE', 'x'))).toBe(true);
    expect(isOutage(new ApiError(401, 'NOT_SIGNED_IN', 'x'))).toBe(false);
    expect(isOutage(new ApiError(403, 'FORBIDDEN', 'x'))).toBe(false);
    expect(isOutage(new Error('x'))).toBe(false);
  });
});
