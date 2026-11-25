import { NavLink } from 'react-router';
import { MENU, SIGN_OUT_ICON } from '../menu';

export function Sidebar() {
  return (
    <nav aria-label="Main menu" className="sidebar">
      <div className="sidebar__brand">
        <span className="sidebar__logo">HCF</span>
        <span className="sidebar__name">
          HOME COMFORT
          <br />
          FURNITURE
        </span>
      </div>
      {MENU.map((item) => (
        <NavLink key={item.path} to={item.path} end className="sidebar__link">
          {item.icon}
          <span>{item.label}</span>
        </NavLink>
      ))}
      <div className="sidebar__spacer" />
      <button
        type="button"
        className="sidebar__link"
        aria-disabled="true"
        title="Sign in and sign out arrive in Phase 03"
      >
        {SIGN_OUT_ICON}
        <span>Sign out</span>
      </button>
    </nav>
  );
}
