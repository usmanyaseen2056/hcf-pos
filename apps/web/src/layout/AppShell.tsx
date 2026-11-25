import { Outlet, useLocation } from 'react-router';
import { menuItemFor } from '../menu';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

export function AppShell() {
  const { pathname } = useLocation();
  const title = menuItemFor(pathname)?.label ?? 'Page not found';
  return (
    <div className="shell">
      <Sidebar />
      <div className="content">
        <TopBar title={title} />
        <main className="main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
