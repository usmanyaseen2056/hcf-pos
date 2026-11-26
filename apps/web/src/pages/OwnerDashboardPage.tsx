import { formatMoney, money } from '@hcf/core';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';

interface OwnerSummary {
  stockValueAtCost: string;
  salesToday: string;
  costToday: string;
}

/** Owner only (cost & profit permission). Sales figures fill in once invoices exist (Phase 05). */
export function OwnerDashboardPage() {
  const q = useQuery({
    queryKey: ['dashboard', 'owner'],
    queryFn: () => api<OwnerSummary>('/dashboard/owner'),
  });
  const d = q.data;
  const profit = d ? money(d.salesToday).minus(d.costToday) : null;
  return (
    <>
      <p className="muted">Profit and cost figures are visible to the Owner only.</p>
      <div className="stats">
        <section className="card stat">
          <p className="muted stat__label">Sales today (before GST)</p>
          <p className="stat__value">{d ? formatMoney(d.salesToday) : '…'}</p>
        </section>
        <section className="card stat">
          <p className="muted stat__label">Gross profit today</p>
          <p className="stat__value">{profit ? formatMoney(profit) : '…'}</p>
          <p className="muted small">Sales − purchase cost of items sold</p>
        </section>
        <section className="card stat">
          <p className="muted stat__label">Stock value at cost</p>
          <p className="stat__value">{d ? formatMoney(d.stockValueAtCost) : '…'}</p>
          <p className="muted small">Showroom + Warehouse, sellable stock</p>
        </section>
      </div>
      <section className="card">
        <h2 className="card__title">Needs your attention</h2>
        <p className="muted">Backup status and alerts arrive with Phases 09–10.</p>
      </section>
    </>
  );
}
