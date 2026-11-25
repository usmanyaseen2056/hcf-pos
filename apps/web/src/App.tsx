import { Route, Routes } from 'react-router';
import { AppShell } from './layout/AppShell';
import { MENU } from './menu';
import { DashboardPage } from './pages/DashboardPage';
import { NotFoundPage, PlaceholderPage } from './pages/PlaceholderPage';

export function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<DashboardPage />} />
        {MENU.filter((item) => item.path !== '/').map((item) => (
          <Route
            key={item.path}
            path={item.path}
            element={<PlaceholderPage title={item.label} />}
          />
        ))}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
