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
  const placeholders = MENU.filter((item) => item.path !== '/' && item.path !== '/settings');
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
        <Route
          path="settings/*"
          element={
            <Guard me={me} anyOf={['SETTINGS_MANAGE']}>
              <SettingsPage me={me} />
            </Guard>
          }
        />
        <Route path="sign-in" element={<Navigate to="/" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return <AuthGate>{(me) => <AppRoutes me={me} />}</AuthGate>;
}
