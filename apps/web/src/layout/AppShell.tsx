import { Outlet, useLocation } from 'react-router';
import { usePublicSettings, type Me } from '../api/session';
import { menuItemFor } from '../menu';
import { greeting } from '../time';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

export function AppShell({ me }: { me: Me }) {
  const { pathname } = useLocation();
  const timeZone = usePublicSettings().data?.timeZone;
  const firstName = me.user.fullName.split(' ')[0] ?? me.user.fullName;
  const title =
    pathname === '/'
      ? `${greeting(new Date(), timeZone)}, ${firstName}`
      : pathname === '/owner'
        ? 'Owner dashboard'
        : (menuItemFor(pathname)?.label ?? 'Page not found');
  // The main menu is on the RIGHT on every screen (client 2026-12-31), set in CSS (.shell) so the
  // page never renders on one side and then moves.
  return (
    <div className="shell">
      <Sidebar me={me} />
      <div className="content">
        <TopBar title={title} me={me} />
        {/* The sale screen uses the whole window width (owner 2026-12-23); other pages keep theirs. */}
        <main className={`main${pathname === '/pos' ? ' main--full' : ''}`}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
