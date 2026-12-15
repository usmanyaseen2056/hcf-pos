import { shopDateTime } from '@hcf/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { serverState, SERVER_STATE_LABEL, type HealthReport } from './api/health';
import type { Me, PermissionCode } from './api/session';
import { AppRoutes } from './App';
import { allowed, MENU, menuItemFor } from './menu';
import { describeDetails } from './settings/ActivityTab';
import { formatLongDate, greeting } from './time';

const ALL: PermissionCode[] = [
  'SALE_CREATE',
  'CUSTOMER_MANAGE',
  'SET_PIECE_REMOVE',
  'DISCOUNT_WITHIN_LIMIT',
  'APPROVE_DISCOUNT',
  'RETURNS',
  'SEE_COST_PROFIT',
  'EXPENSE_ADD',
  'DELIVERY_MANAGE',
  'STOCK_MANAGE',
  'PURCHASING',
  'SETTINGS_MANAGE',
  'REPORTS_ALL',
  'REPORTS_OWN',
];
const CASHIER: PermissionCode[] = [
  'SALE_CREATE',
  'CUSTOMER_MANAGE',
  'SET_PIECE_REMOVE',
  'DISCOUNT_WITHIN_LIMIT',
  'DELIVERY_MANAGE',
  'REPORTS_OWN',
];

const me = (role: string, permissions: PermissionCode[]): Me => ({
  user: { id: 'u1', fullName: role === 'Owner' ? 'Owner' : 'Ayesha K.', initials: 'AK', role },
  workstation: 'PC-2',
  permissions,
  locked: false,
  mustChangePassword: false,
  allPermissions: Object.fromEntries(ALL.map((c) => [c, c])) as Me['allPermissions'],
});

/** Rendered HTML, without React's invisible text-join markers. */
function renderAt(path: string, who: Me): string {
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes me={who} />
      </MemoryRouter>
    </QueryClientProvider>,
  ).replaceAll('<!-- -->', '');
}

const EXPECTED_MENU = [
  'Dashboard',
  // Owner, 2026-12-01: Customers and POS swapped.
  'Customers',
  'Sales & Invoices',
  'POS (New Sale)',
  'Inventory',
  'Purchases',
  'Suppliers',
  'Deliveries',
  'Returns',
  'Expenses',
  'Tasks',
  'Reports',
  'Settings',
];
const html = (label: string) => label.replace('&', '&amp;');

describe('main menu', () => {
  it('has all 13 items in the mock-up order (Customers and POS swapped by the owner)', () => {
    expect(MENU.map((item) => item.label)).toEqual(EXPECTED_MENU);
  });

  it('finds the menu item for sub-pages (Settings → Tax)', () => {
    expect(menuItemFor('/settings/tax')?.label).toBe('Settings');
    expect(menuItemFor('/')?.label).toBe('Dashboard');
  });
});

describe('what each person sees', () => {
  it('the Owner sees every menu item, including Settings', () => {
    const page = renderAt('/', me('Owner', ALL));
    for (const label of EXPECTED_MENU) expect(page).toContain(html(label));
    expect(page).toContain('Owner dashboard');
  });

  it('a cashier does not see Settings, Purchases or Expenses; sees Returns (starts them, PIN approves)', () => {
    const page = renderAt('/', me('Cashier', CASHIER));
    expect(page).toContain('POS (New Sale)');
    expect(page).toContain('<span>Returns</span>');
    for (const hidden of ['Settings', 'Purchases', 'Suppliers', 'Expenses', 'Owner dashboard']) {
      expect(page).not.toContain(`<span>${hidden}</span>`);
    }
    expect(MENU.filter((item) => allowed(item, CASHIER)).map((i) => i.label)).not.toContain(
      'Settings',
    );
  });

  it('typing the Settings address as a cashier shows "Access refused"', () => {
    expect(renderAt('/settings/users', me('Cashier', CASHIER))).toContain('Access refused');
    expect(renderAt('/owner', me('Cashier', CASHIER))).toContain('Access refused');
    expect(renderAt('/settings/users', me('Owner', ALL))).not.toContain('Access refused');
  });

  it('shows who is signed in and on which PC', () => {
    const page = renderAt('/', me('Cashier', CASHIER));
    expect(page).toContain('Ayesha K.');
    expect(page).toContain('Cashier · PC-2');
  });
});

describe('server status pill', () => {
  const report = (database: HealthReport['database']): HealthReport => ({
    status: database === 'connected' ? 'ok' : 'degraded',
    database,
    version: '0.0.0',
    time: '2026-11-26T18:00:00Z',
  });

  it('says "Shop server not reachable" only when the API itself does not answer', () => {
    expect(SERVER_STATE_LABEL[serverState({ isError: true, isPending: false })]).toBe(
      'Shop server not reachable',
    );
  });

  it('says "Database not connected" when the API answers but the database is down', () => {
    const state = serverState({ isError: false, isPending: false, data: report('disconnected') });
    expect(SERVER_STATE_LABEL[state]).toBe('Database not connected');
  });

  it('says "Shop server connected" when everything works', () => {
    expect(
      SERVER_STATE_LABEL[
        serverState({ isError: false, isPending: false, data: report('connected') })
      ],
    ).toBe('Shop server connected');
  });
});

describe('times use the time zone from settings', () => {
  it('Calgary: UTC 03:00 is still the previous day', () => {
    expect(formatLongDate(new Date('2026-11-23T03:00:00Z'), 'America/Edmonton')).toBe(
      'Sunday, November 22, 2026',
    );
  });

  it('Toronto is two hours ahead of Calgary in the log format', () => {
    const at = new Date('2026-11-23T03:00:00Z');
    expect(shopDateTime(at, 'America/Toronto')).toBe('2026-11-22 22:00');
  });

  it('greets by the shop clock', () => {
    expect(greeting(new Date('2026-11-23T15:00:00Z'), 'America/Edmonton')).toBe('Good morning');
  });
});

describe('activity log details', () => {
  it('reads like the mock-up and never needs raw JSON', () => {
    expect(describeDetails({ reason: 'wrong password', attempt: 1, of: 5 })).toBe(
      'wrong password · attempt 1 of 5',
    );
    expect(
      describeDetails({
        section: 'Discounts & profit',
        changes: { minProfitPct: ['15.00', '18.00'] },
      }),
    ).toBe('Discounts & profit · minProfitPct: 15.00 → 18.00');
    // Moments in the details are shown in the shop's time, not UTC.
    expect(describeDetails({ unlocksAutomaticallyAt: '2026-12-14T05:30:00.000Z' })).toBe(
      'unlocksAutomaticallyAt: 2026-12-13 23:30',
    );
    expect(describeDetails({ automatic: true, after: '15 minutes' })).toBe(
      'automatically after 15 minutes',
    );
  });
});
