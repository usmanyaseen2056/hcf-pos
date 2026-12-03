import { NavLink } from 'react-router';
import { useSignOut, type Me } from '../api/session';
import { allowed, MENU, SIGN_OUT_ICON } from '../menu';
import { Logo } from './Logo';

export function Sidebar({ me }: { me: Me }) {
  const signOut = useSignOut();
  return (
    <nav aria-label="Main menu" className="sidebar">
      <div className="sidebar__brand">
        <Logo className="sidebar__logo" fallback="HCF" />
        <span className="sidebar__name">
          HOME COMFORT
          <br />
          FURNITURE
        </span>
      </div>
      {MENU.filter((item) => allowed(item, me.permissions)).map((item) => (
        <NavLink
          key={item.path}
          to={item.path}
          end={item.path === '/'}
          className="sidebar__link"
          data-testid={`menu-${item.path.slice(1) || 'home'}`}
        >
          {item.icon}
          <span>{item.label}</span>
        </NavLink>
      ))}
      <div className="sidebar__spacer" />
      <button type="button" className="sidebar__link" onClick={() => signOut.mutate()}>
        {SIGN_OUT_ICON}
        <span>Sign out</span>
      </button>
    </nav>
  );
}
