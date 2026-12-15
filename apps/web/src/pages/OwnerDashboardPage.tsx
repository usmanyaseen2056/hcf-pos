import { formatMoney } from '@hcf/core';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api/client';
import { Bars, Change } from '../reports/common';

interface OwnerSummary {
  today: string;
  salesToday: string;
  changePct: string | null;
  grossProfitToday: string;
  costToday: string;
  marginPct: string | null;
  customersOwe: string;
  openBalances: number;
  netProfitMonth: string;
  monthLabel: string;
  week: { label: string; days: { day: string; label: string; sales: string }[] };
  attention: { level: 'ok' | 'warn' | 'danger'; text: string; link?: string }[];
  team: {
    userId: string;
    name: string;
    invoices: number;
    sales: string;
    discounts: string;
    returns: number;
  }[];
  stockValueAtCost: string;
  /** Only with STOCK_MANAGE (the card links to Inventory → Re-stock). */
  restockNeeded?: number;
  /** Finance sales the shop still collects from the finance company (client 2026-12-11). */
  financeToCollect?: { total: string; count: number };
}

const DOT = { ok: 'pill--ok', warn: 'pill--warn', danger: 'pill--danger' } as const;

/** Owner dashboard (docs/screens/OwnerDashboard.dc.html): cost & profit permission only. */
export function OwnerDashboardPage() {
  const q = useQuery({
    queryKey: ['dashboard', 'owner'],
    queryFn: () => api<OwnerSummary>('/dashboard/owner'),
  });
  const d = q.data;
  return (
    <div className="stack-lg">
      <div className="row">
        <Link to="/pos" className="btn btn--primary btn--main">
          New Sale (with profit)
        </Link>
        <Link to="/reports" className="btn btn--main">
          Reports
        </Link>
        <span className="muted">Profit and team numbers are visible to the Owner only.</span>
      </div>
      <div className="stats">
        <section className="card stat">
          <p className="muted stat__label">Sales today (before GST)</p>
          <p className="stat__value" data-testid="owner-sales">
            {d ? formatMoney(d.salesToday) : '…'}
          </p>
          <p className="muted small">
            {d && <Change pct={d.changePct} current={d.salesToday} than="the same day last week" />}
          </p>
        </section>
        <section className="card stat">
          <p className="muted stat__label">Gross profit today</p>
          <p className="stat__value" data-testid="owner-gross">
            {d ? formatMoney(d.grossProfitToday) : '…'}
          </p>
          <p className="muted small">
            {d?.marginPct ? `${d.marginPct}% margin` : 'Sales − purchase cost of items sold'}
          </p>
        </section>
        <section className="card stat">
          <p className="muted stat__label">Customers owe</p>
          <p className="stat__value">{d ? formatMoney(d.customersOwe) : '…'}</p>
          <p className="muted small">{d ? `${d.openBalances} open balances` : ''}</p>
        </section>
        <section className="card stat">
          <p className="muted stat__label">Net profit this month</p>
          <p className="stat__value" data-testid="owner-net">
            {d ? formatMoney(d.netProfitMonth) : '…'}
          </p>
          <p className="muted small">After expenses · {d?.monthLabel}</p>
        </section>
        <section className="card stat">
          <p className="muted stat__label">Finance to collect</p>
          <p className="stat__value" data-testid="owner-finance">
            {d ? formatMoney(d.financeToCollect?.total ?? '0') : '…'}
          </p>
          <p className="muted small">
            {d?.financeToCollect ? (
              <Link to="/sales/finance">
                {d.financeToCollect.count} {d.financeToCollect.count === 1 ? 'sale' : 'sales'} to
                collect
              </Link>
            ) : (
              ''
            )}
          </p>
        </section>
      </div>
      <div className="two-col">
        <section className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 className="card__title">Sales this week</h2>
            <Link to="/reports/sales" className="small">
              Weekly report →
            </Link>
          </div>
          {d && (
            <Bars
              label={`Sales this week, ${d.week.label}`}
              items={d.week.days.map((x) => ({
                key: x.day,
                label: x.label.split(' ')[0]!,
                value: x.sales,
              }))}
            />
          )}
        </section>
        <section className="card">
          <h2 className="card__title">Needs your attention</h2>
          {d && d.attention.length === 0 && <p className="muted">Nothing right now.</p>}
          <ul className="list" data-testid="owner-attention">
            {d?.attention.map((a, i) => (
              <li key={i} className="list__row">
                <span>
                  <span className={`pill ${DOT[a.level]}`} aria-hidden="true">
                    ●
                  </span>{' '}
                  {a.link ? <Link to={a.link}>{a.text}</Link> : a.text}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <div className="two-col">
        <section className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 className="card__title">Team today</h2>
            <Link to="/reports/profit" className="small">
              Expenses &amp; net profit →
            </Link>
          </div>
          <table className="table" aria-label="Team today">
            <thead>
              <tr>
                <th>Employee</th>
                <th className="num">Sales today</th>
                <th className="num">Invoices</th>
                <th className="num">Discounts given</th>
                <th className="num">Returns</th>
              </tr>
            </thead>
            <tbody>
              {d?.team.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    No sales yet today.
                  </td>
                </tr>
              )}
              {d?.team.map((e) => (
                <tr key={e.userId}>
                  <td>{e.name}</td>
                  <td className="num">{formatMoney(e.sales)}</td>
                  <td className="num">{e.invoices}</td>
                  <td className="num">{formatMoney(e.discounts)}</td>
                  <td className="num">{e.returns}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card stack">
          <div className="stat">
            <p className="muted stat__label">Stock value at cost</p>
            <p className="stat__value">{d ? formatMoney(d.stockValueAtCost) : '…'}</p>
            <p className="muted small">Showroom + Warehouse, sellable stock</p>
          </div>
          {d?.restockNeeded !== undefined && (
            <div className="stat">
              <p className="muted stat__label">Re-stock needed</p>
              <p className="stat__value" data-testid="restock-needed">
                {d.restockNeeded} item{d.restockNeeded === 1 ? '' : 's'}
              </p>
              <Link className="small" to="/inventory/restock">
                Open the Re-stock list
              </Link>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
