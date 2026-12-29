import { useEffect, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import type { Me, PermissionCode } from './api/session';
import { AuthGate } from './auth/AuthGate';
import { rememberPage } from './auth/lastPage';
import { AccessRefusedPage } from './auth/screens';
import { AppShell } from './layout/AppShell';
import { allowed, MENU } from './menu';
import { DashboardPage } from './pages/DashboardPage';
import { OwnerDashboardPage } from './pages/OwnerDashboardPage';
import { NotFoundPage, PlaceholderPage } from './pages/PlaceholderPage';
import { SettingsPage } from './settings/SettingsPage';
import { ImportPage, StockCountPage } from './inventory/CountImportPages';
import { InventoryPage } from './inventory/InventoryPage';
import { ProductFormPage } from './inventory/ProductFormPage';
import { SetFormPage } from './inventory/SetFormPage';
import { RestockPage } from './inventory/RestockPage';
import { DamagedPage, SkuHistoryPage, StockAdjustPage } from './inventory/StockPages';
import { ReportsPage, StockReportPage } from './reports/ReportsPage';
import { CustomersPage } from './sales/CustomersPage';
import { DeliveriesPage, MarkDeliveredPage } from './sales/DeliveriesPages';
import { ExpensesPage } from './expenses/ExpensesPage';
import { TasksPage } from './tasks/TasksPage';
import {
  BalancesReportPage,
  GstReportPage,
  MonthlyReportPage,
  ProfitReportPage,
  SalesReportPage,
} from './reports/ReportPages';
import { FinanceToCollectPage } from './sales/FinancePage';
import { InvoicePage } from './sales/InvoicePage';
import { PaymentPage } from './sales/PaymentPage';
import { ReturnsPage } from './sales/ReturnsPage';
import { EditOrderPosPage, PosPage } from './sales/PosPage';
import {
  OrderPage,
  PurchaseOrdersPage,
  SupplierPaymentsPage,
  SupplierReturnsPage,
} from './purchasing/PurchasingPages';
import { SuppliersPage } from './purchasing/SuppliersPage';
import { EstimatePage, SalesListPage } from './sales/SalesPages';
import { EstimatesListPage, QuotationPage } from './sales/EstimatePages';

/** A page only for people with one of these permissions. The API refuses the rest anyway. */
function Guard({
  me,
  anyOf,
  children,
}: {
  me: Me;
  anyOf?: PermissionCode[] | undefined;
  children: ReactNode;
}) {
  return allowed({ anyOf }, me.permissions) ? <>{children}</> : <AccessRefusedPage />;
}

/** Remember the page this person is on (restored only for them — see auth/lastPage.ts). */
function useRememberPage(userId: string) {
  const { pathname, search } = useLocation();
  useEffect(() => rememberPage(userId, pathname + search), [userId, pathname, search]);
  // Also at the very moment the page is reloaded or closed, whatever the screen has drawn so far.
  useEffect(() => {
    const save = () => rememberPage(userId, window.location.pathname + window.location.search);
    window.addEventListener('pagehide', save);
    return () => window.removeEventListener('pagehide', save);
  }, [userId]);
}

export function AppRoutes({ me }: { me: Me }) {
  useRememberPage(me.user.id);
  const built = new Set([
    '/',
    '/settings',
    '/inventory',
    '/reports',
    '/pos',
    '/sales',
    '/customers',
    '/deliveries',
    '/expenses',
    '/tasks',
    '/returns',
    '/purchases',
    '/suppliers',
  ]);
  const placeholders = MENU.filter((item) => !built.has(item.path));
  const guard = (anyOf: PermissionCode[] | undefined, page: ReactNode) => (
    <Guard me={me} anyOf={anyOf}>
      {page}
    </Guard>
  );
  return (
    <Routes>
      <Route element={<AppShell me={me} />}>
        <Route index element={<DashboardPage me={me} />} />
        <Route
          path="owner"
          element={
            <Guard me={me} anyOf={['SEE_COST_PROFIT']}>
              <OwnerDashboardPage />
            </Guard>
          }
        />
        {placeholders.map((item) => (
          <Route
            key={item.path}
            path={item.path}
            element={
              <Guard me={me} anyOf={item.anyOf}>
                <PlaceholderPage title={item.label} />
              </Guard>
            }
          />
        ))}
        <Route path="inventory" element={<InventoryPage me={me} />} />
        <Route
          path="inventory/new/single"
          element={guard(['PRODUCTS_MANAGE'], <ProductFormPage me={me} sellAs="SINGLE" />)}
        />
        <Route
          path="inventory/new/set"
          element={guard(['PRODUCTS_MANAGE'], <SetFormPage me={me} />)}
        />
        <Route
          path="inventory/products/:id"
          element={guard(['PRODUCTS_MANAGE'], <ProductFormPage me={me} />)}
        />
        <Route
          path="inventory/sets/:id"
          element={guard(['PRODUCTS_MANAGE'], <SetFormPage me={me} />)}
        />
        <Route path="inventory/skus/:id" element={<SkuHistoryPage me={me} />} />
        <Route path="inventory/adjust" element={guard(['STOCK_MANAGE'], <StockAdjustPage />)} />
        <Route path="inventory/damaged" element={guard(['STOCK_MANAGE'], <DamagedPage />)} />
        <Route
          path="inventory/restock"
          element={guard(['STOCK_MANAGE'], <RestockPage me={me} />)}
        />
        <Route path="inventory/count" element={guard(['STOCK_MANAGE'], <StockCountPage />)} />
        <Route
          path="inventory/import"
          element={guard(['PRODUCTS_MANAGE'], <ImportPage me={me} />)}
        />
        <Route
          path="reports"
          element={guard(['REPORTS_ALL', 'REPORTS_OWN'], <ReportsPage me={me} />)}
        />
        <Route path="reports/stock" element={guard(['REPORTS_ALL'], <StockReportPage me={me} />)} />
        <Route
          path="reports/sales"
          element={guard(['REPORTS_ALL', 'REPORTS_OWN'], <SalesReportPage />)}
        />
        <Route
          path="reports/monthly"
          element={guard(['REPORTS_ALL', 'REPORTS_OWN'], <MonthlyReportPage />)}
        />
        <Route path="reports/profit" element={guard(['SEE_COST_PROFIT'], <ProfitReportPage />)} />
        <Route path="reports/gst" element={guard(['REPORTS_ALL'], <GstReportPage />)} />
        <Route path="reports/balances" element={guard(['REPORTS_ALL'], <BalancesReportPage />)} />
        <Route
          path="settings/*"
          element={
            <Guard me={me} anyOf={['SETTINGS_MANAGE']}>
              <SettingsPage me={me} />
            </Guard>
          }
        />
        <Route path="pos" element={guard(['SALE_CREATE'], <PosPage me={me} />)} />
        <Route path="sales" element={guard(['SALE_CREATE'], <SalesListPage />)} />
        <Route
          path="sales/finance"
          element={guard(['PAYMENT_CONFIRM'], <FinanceToCollectPage />)}
        />
        <Route
          path="sales/invoices/:id"
          element={guard(['SALE_CREATE'], <InvoicePage me={me} />)}
        />
        <Route path="sales/invoices/:id/pay" element={guard(['SALE_CREATE'], <PaymentPage />)} />
        <Route
          path="sales/invoices/:id/edit"
          element={guard(['EDIT_ORDER', 'SALE_CREATE'], <EditOrderPosPage me={me} />)}
        />
        <Route path="sales/quotations/:id" element={guard(['SALE_CREATE'], <QuotationPage />)} />
        <Route path="sales/estimates" element={guard(['SALE_CREATE'], <EstimatesListPage />)} />
        <Route path="sales/estimates/:id" element={guard(['SALE_CREATE'], <EstimatePage />)} />
        <Route
          path="customers"
          element={guard(['CUSTOMER_MANAGE', 'SALE_CREATE'], <CustomersPage me={me} />)}
        />
        <Route path="deliveries" element={guard(['DELIVERY_MANAGE'], <DeliveriesPage />)} />
        <Route
          path="deliveries/:id/done"
          element={guard(['DELIVERY_MANAGE'], <MarkDeliveredPage me={me} />)}
        />
        <Route
          path="returns"
          element={guard(['RETURNS', 'SALE_CREATE'], <ReturnsPage me={me} />)}
        />
        <Route path="purchases" element={guard(['PURCHASING'], <PurchaseOrdersPage />)} />
        <Route path="purchases/orders/new" element={guard(['PURCHASING'], <OrderPage />)} />
        <Route path="purchases/orders/:id" element={guard(['PURCHASING'], <OrderPage />)} />
        <Route
          path="purchases/payments"
          element={guard(['PURCHASING'], <SupplierPaymentsPage />)}
        />
        <Route path="purchases/returns" element={guard(['PURCHASING'], <SupplierReturnsPage />)} />
        <Route path="suppliers" element={guard(['PURCHASING'], <SuppliersPage />)} />
        <Route
          path="expenses"
          element={guard(['EXPENSE_ADD', 'REPORTS_ALL'], <ExpensesPage me={me} />)}
        />
        <Route path="tasks" element={<TasksPage me={me} />} />
        <Route path="sign-in" element={<Navigate to="/" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return <AuthGate>{(me) => <AppRoutes me={me} />}</AuthGate>;
}
