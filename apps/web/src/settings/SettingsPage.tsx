import { NavLink, Navigate, Route, Routes } from 'react-router';
import type { Me } from '../api/session';
import { ActivityTab } from './ActivityTab';
import { BusinessTab } from './BusinessTab';
import { DeliveryPeopleTab, DiscountsTab, TaxTab } from './RulesTabs';
import { UsersTab } from './UsersTab';

const TABS = [
  { path: 'users', label: 'Users & permissions' },
  { path: 'business', label: 'Business & invoice' },
  { path: 'tax', label: 'Tax' },
  { path: 'discounts', label: 'Discounts & profit' },
  { path: 'delivery-people', label: 'Delivery people' },
  { path: 'backup', label: 'Backup' },
  { path: 'activity', label: 'Activity log' },
];

/** Settings (Owner): tabs as in docs/screens/Settings.dc.html. */
export function SettingsPage({ me }: { me: Me }) {
  return (
    <>
      <nav className="tabs" aria-label="Settings sections">
        {TABS.map((tab) => (
          <NavLink key={tab.path} to={`/settings/${tab.path}`} className="tabs__tab">
            {tab.label}
          </NavLink>
        ))}
      </nav>
      <Routes>
        <Route index element={<Navigate to="users" replace />} />
        <Route path="users" element={<UsersTab me={me} />} />
        <Route path="business" element={<BusinessTab />} />
        <Route path="tax" element={<TaxTab />} />
        <Route path="discounts" element={<DiscountsTab />} />
        <Route path="delivery-people" element={<DeliveryPeopleTab />} />
        <Route
          path="backup"
          element={
            <section className="card">
              <h2 className="card__title">Backup</h2>
              <p className="muted" style={{ margin: 0 }}>
                Nightly backups to a folder on the main PC and an encrypted cloud copy arrive in
                Phase 10.
              </p>
            </section>
          }
        />
        <Route path="activity" element={<ActivityTab />} />
        <Route path="*" element={<Navigate to="users" replace />} />
      </Routes>
    </>
  );
}
