import type { ReactNode } from 'react';
import type { PermissionCode } from './api/session';

export interface MenuItem {
  label: string;
  path: string;
  icon: ReactNode;
  /** Shown only to people with at least one of these (the API refuses the rest anyway). */
  anyOf?: PermissionCode[];
}

const iconProps = {
  width: 20,
  height: 20,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

/** The main menu, in the order of the approved mock-ups (docs/screens/Dashboard.dc.html). */
export const MENU: readonly MenuItem[] = [
  {
    label: 'Dashboard',
    path: '/',
    icon: (
      <svg {...iconProps}>
        <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
      </svg>
    ),
  },
  {
    label: 'Customers',
    path: '/customers',
    anyOf: ['CUSTOMER_MANAGE', 'SALE_CREATE'],
    icon: (
      <svg {...iconProps}>
        <circle cx="9" cy="8" r="3.5" />
        <path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5" />
        <path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.8.7 3 2.5 3.5 5.2" />
      </svg>
    ),
  },
  {
    label: 'Sales & Invoices',
    path: '/sales',
    anyOf: ['SALE_CREATE'],
    icon: (
      <svg {...iconProps}>
        <path d="M6 3h8l4 4v14H6z" />
        <path d="M14 3v4h4M9 12h6M9 16h6" />
      </svg>
    ),
  },
  {
    label: 'POS (New Sale)',
    path: '/pos',
    anyOf: ['SALE_CREATE'],
    icon: (
      <svg {...iconProps}>
        <path d="M3 4h2l2.4 11h11l2-8H6.2" />
        <circle cx="9" cy="19" r="1.5" />
        <circle cx="17" cy="19" r="1.5" />
      </svg>
    ),
  },
  {
    label: 'Inventory',
    path: '/inventory',
    icon: (
      <svg {...iconProps}>
        <path d="M3 7l9-4 9 4v10l-9 4-9-4z" />
        <path d="M3 7l9 4 9-4M12 11v10" />
      </svg>
    ),
  },
  {
    label: 'Purchases',
    path: '/purchases',
    anyOf: ['PURCHASING'],
    icon: (
      <svg {...iconProps}>
        <path d="M12 3v12M7 10l5 5 5-5M4 21h16" />
      </svg>
    ),
  },
  {
    label: 'Suppliers',
    path: '/suppliers',
    anyOf: ['PURCHASING'],
    icon: (
      <svg {...iconProps}>
        <path d="M2 6h12v10H2zM14 10h4l3 3v3h-7" />
        <circle cx="6" cy="18" r="1.8" />
        <circle cx="17" cy="18" r="1.8" />
      </svg>
    ),
  },
  {
    label: 'Deliveries',
    path: '/deliveries',
    anyOf: ['DELIVERY_MANAGE'],
    icon: (
      <svg {...iconProps}>
        <path d="M2 6h12v10H2zM14 10h4l3 3v3h-7" />
        <circle cx="6" cy="18" r="1.8" />
        <circle cx="17" cy="18" r="1.8" />
      </svg>
    ),
  },
  {
    label: 'Returns',
    path: '/returns',
    // A Cashier starts a return; a Manager or the Owner approves it with a PIN.
    anyOf: ['RETURNS', 'SALE_CREATE'],
    icon: (
      <svg {...iconProps}>
        <path d="M9 14l-5-5 5-5" />
        <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
      </svg>
    ),
  },
  {
    label: 'Expenses',
    path: '/expenses',
    anyOf: ['EXPENSE_ADD', 'REPORTS_ALL'],
    icon: (
      <svg {...iconProps}>
        <rect x="2" y="6" width="20" height="12" rx="2" />
        <circle cx="12" cy="12" r="2.5" />
        <path d="M6 10v4M18 10v4" />
      </svg>
    ),
  },
  {
    label: 'Tasks',
    path: '/tasks',
    icon: (
      <svg {...iconProps}>
        <rect x="5" y="4" width="14" height="17" rx="2" />
        <path d="M9 4h6v3H9zM9 12h6M9 16h4" />
      </svg>
    ),
  },
  {
    label: 'Reports',
    path: '/reports',
    anyOf: ['REPORTS_ALL', 'REPORTS_OWN'],
    icon: (
      <svg {...iconProps}>
        <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
      </svg>
    ),
  },
  {
    label: 'Settings',
    path: '/settings',
    anyOf: ['SETTINGS_MANAGE'],
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" />
      </svg>
    ),
  },
];

export const SIGN_OUT_ICON = (
  <svg {...iconProps}>
    <path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" />
  </svg>
);

/** The menu item for a URL path ("Dashboard" for "/", "Settings" for "/settings/tax"). */
export function menuItemFor(pathname: string): MenuItem | undefined {
  return MENU.find(
    (item) => item.path === pathname || (item.path !== '/' && pathname.startsWith(`${item.path}/`)),
  );
}

/** May someone with these permissions open this menu item? */
export function allowed(
  item: Pick<MenuItem, 'anyOf'>,
  permissions: readonly PermissionCode[],
): boolean {
  return !item.anyOf || item.anyOf.some((code) => permissions.includes(code));
}

/** Pages that are not in the menu, with who may open them. */
export const OTHER_PAGES: readonly Pick<MenuItem, 'path' | 'anyOf'>[] = [
  { path: '/owner', anyOf: ['SEE_COST_PROFIT'] },
  { path: '/sales/finance', anyOf: ['PAYMENT_CONFIRM'] },
  { path: '/sales/estimates', anyOf: ['SALE_CREATE'] },
  { path: '/inventory/new', anyOf: ['PRODUCTS_MANAGE'] },
  { path: '/inventory/products', anyOf: ['PRODUCTS_MANAGE'] },
  { path: '/inventory/import', anyOf: ['PRODUCTS_MANAGE'] },
  { path: '/inventory/adjust', anyOf: ['STOCK_MANAGE'] },
  { path: '/inventory/damaged', anyOf: ['STOCK_MANAGE'] },
  { path: '/inventory/restock', anyOf: ['STOCK_MANAGE'] },
  { path: '/inventory/count', anyOf: ['STOCK_MANAGE'] },
  { path: '/reports/stock', anyOf: ['REPORTS_ALL'] },
  { path: '/reports/sales', anyOf: ['REPORTS_ALL', 'REPORTS_OWN'] },
  { path: '/reports/monthly', anyOf: ['REPORTS_ALL', 'REPORTS_OWN'] },
  // The API also needs "All reports" for profit; the page explains that if it is missing.
  { path: '/reports/profit', anyOf: ['SEE_COST_PROFIT'] },
  { path: '/reports/gst', anyOf: ['REPORTS_ALL'] },
  { path: '/reports/balances', anyOf: ['REPORTS_ALL'] },
];

/** May someone with these permissions open this address? Unknown addresses: no. */
export function pageAllowed(pathname: string, permissions: readonly PermissionCode[]): boolean {
  const item =
    OTHER_PAGES.find((p) => p.path === pathname || pathname.startsWith(`${p.path}/`)) ??
    menuItemFor(pathname);
  return !!item && allowed(item, permissions);
}
