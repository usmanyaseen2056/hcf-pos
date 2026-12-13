import { NavLink, Navigate, Route, Routes } from 'react-router';
import type { Me } from '../api/session';
import { ActivityTab } from './ActivityTab';
import { BackupTab } from './BackupTab';
import { DriveTab } from './DriveTab';
import { BusinessTab } from './BusinessTab';
import { CategoriesTab } from './CategoriesTab';
import { FinanceCompaniesTab } from './FinanceCompaniesTab';
import { DeliveryPeopleTab, DiscountsTab, TaxTab } from './RulesTabs';
import { ServicesTab } from './ServicesTab';
import { UsersTab } from './UsersTab';

const TABS = [
  { path: 'users', label: 'Users & permissions' },
  { path: 'business', label: 'Business & invoice' },
  { path: 'tax', label: 'Tax' },
  { path: 'categories', label: 'Categories' },
  { path: 'discounts', label: 'Discounts & profit' },
  { path: 'delivery-people', label: 'Delivery people' },
  { path: 'services', label: 'Services' },
  { path: 'finance-companies', label: 'Finance companies' },
  { path: 'backup', label: 'Backup' },
  { path: 'drive', label: 'Google Drive' },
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
        <Route path="categories" element={<CategoriesTab />} />
        <Route path="discounts" element={<DiscountsTab />} />
        <Route path="delivery-people" element={<DeliveryPeopleTab />} />
        <Route path="services" element={<ServicesTab />} />
        <Route path="finance-companies" element={<FinanceCompaniesTab />} />
        <Route path="backup" element={<BackupTab />} />
        <Route path="drive" element={<DriveTab />} />
        <Route path="activity" element={<ActivityTab />} />
        <Route path="*" element={<Navigate to="users" replace />} />
      </Routes>
    </>
  );
}
