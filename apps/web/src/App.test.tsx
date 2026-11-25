import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { App } from './App';
import { MENU, menuItemFor } from './menu';
import { formatLongDate } from './time';

function renderAt(path: string): string {
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const EXPECTED_MENU = [
  'Dashboard',
  'POS (New Sale)',
  'Sales & Invoices',
  'Customers',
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

describe('main menu', () => {
  it('has all 13 items in the mock-up order', () => {
    expect(MENU.map((item) => item.label)).toEqual(EXPECTED_MENU);
  });

  it('has one unique address per item', () => {
    expect(new Set(MENU.map((item) => item.path)).size).toBe(MENU.length);
  });
});

describe('app shell', () => {
  it('shows the HCF logo and every menu item', () => {
    const html = renderAt('/');
    expect(html).toContain('HCF');
    expect(html).toContain('HOME COMFORT');
    for (const label of EXPECTED_MENU) {
      expect(html).toContain(label.replace('&', '&amp;'));
    }
  });

  it.each(MENU.filter((item) => item.path !== '/'))('opens the $label page', (item) => {
    const html = renderAt(item.path);
    expect(menuItemFor(item.path)?.label).toBe(item.label);
    expect(html).toContain('This screen will be built in a later phase.');
  });

  it('shows the health box on the Dashboard', () => {
    expect(renderAt('/')).toContain('System health');
  });

  it('shows a friendly page for unknown addresses', () => {
    expect(renderAt('/nowhere')).toContain('Page not found');
  });
});

describe('dates', () => {
  it('shows dates in Calgary time (UTC 03:00 is still the previous day)', () => {
    expect(formatLongDate(new Date('2026-11-23T03:00:00Z'))).toBe('Sunday, November 22, 2026');
  });
});
