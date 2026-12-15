import { formatMoney } from '@hcf/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api/client';
import type { Me } from '../api/session';
import { PrintHeader } from '../layout/PrintHeader';
import { LoadState } from '../settings/common';
import { Change, ExportButtons, Kpi, METHOD_LABEL, PeriodPicker, usePeriod } from './common';
import type { SalesReport } from './ReportPages';
import { SalesChart } from './SalesChart';
import { groupingOf } from './chartRules';

/** Reports (docs/screens/Reports.dc.html): the period's numbers and every report. */
export function ReportsPage({ me }: { me: Me }) {
  const all = me.permissions.includes('REPORTS_ALL');
  const owner = all && me.permissions.includes('SEE_COST_PROFIT');
  const period = usePeriod('week');
  const q = useQuery({
    queryKey: ['reports', 'sales', period.query],
    queryFn: () => api<SalesReport>(`/reports/sales?${period.query}`),
    placeholderData: keepPreviousData,
  });
  const r = q.data;
  const links: { to: string; title: string; note: string; show: boolean; testId: string }[] = [
    {
      to: `/reports/sales?${period.query}`,
      title: 'Sales by day / employee',
      note: 'Who sold what, and when (weekly report)',
      show: true,
      testId: 'open-sales',
    },
    {
      to: '/reports/monthly',
      title: 'Monthly report',
      note: 'By week, category, product and employee; Letter print',
      show: true,
      testId: 'open-monthly',
    },
    {
      to: '/reports/profit',
      title: 'Expenses & net profit',
      note: 'Owner only — store purchases, delivery payments',
      show: owner,
      testId: 'open-profit',
    },
    {
      to: '/reports/gst',
      title: 'GST report',
      note: 'GST collected, refunded and paid — for filing',
      show: all,
      testId: 'open-gst',
    },
    {
      to: '/reports/balances',
      title: 'Customer balances',
      note: 'Who owes money',
      show: all,
      testId: 'open-balances',
    },
    {
      to: '/suppliers',
      title: 'Supplier balances',
      note: 'What we owe',
      show: me.permissions.includes('PURCHASING'),
      testId: 'open-suppliers',
    },
    {
      to: '/reports/stock',
      title: 'Stock value & low stock',
      note: 'At average cost, per location',
      show: all,
      testId: 'open-stock',
    },
    {
      to: '/returns',
      title: 'Returns & store credit',
      note: 'Refunds, credit notes, store credit',
      show: me.permissions.includes('RETURNS'),
      testId: 'open-returns',
    },
  ];
  return (
    <div className="stack-lg">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <PeriodPicker period={period} />
        <span className="row no-print" style={{ gap: 8 }}>
          <Link className="btn" to="/reports/monthly">
            Monthly report
          </Link>
          <ExportButtons kind="sales" query={period.query} />
        </span>
      </div>
      {!r ? (
        <section className="card">
          <LoadState query={q} />
        </section>
      ) : (
        <>
          <h2 className="subhead">
            {r.ownOnly ? 'My sales · ' : ''}
            {r.period.label}
          </h2>
          <div className="stats">
            <Kpi
              label="Sales (before GST)"
              value={formatMoney(r.totals.sales)}
              testId="hub-sales"
              note={
                <Change
                  pct={r.previous.changePct}
                  current={r.totals.sales}
                  previous={r.previous.sales}
                  than="the period before"
                />
              }
            />
            <Kpi label="GST (after returns)" value={formatMoney(r.totals.gst)} />
            {r.profit && (
              <Kpi
                label="Gross profit"
                value={formatMoney(r.profit.grossProfit)}
                note={`${r.profit.marginPct ?? '—'}% margin · Owner only`}
              />
            )}
            <Kpi
              label="Returns"
              value={formatMoney(r.totals.returnsTotal)}
              note={`${r.totals.returnsCount} return${r.totals.returnsCount === 1 ? '' : 's'}`}
            />
          </div>
          <div className="two-col">
            <section className="card">
              <h2 className="card__title">Sales by {groupingOf(r.days.length)}</h2>
              <SalesChart days={r.days} />
            </section>
            <section className="card">
              <h2 className="card__title">Payment methods</h2>
              <dl className="facts">
                {(['CARD', 'ETRANSFER', 'CASH', 'STORE_CREDIT'] as const)
                  .filter((k) => k !== 'STORE_CREDIT' || r.totals.payments[k] !== '0.00')
                  .map((k) => (
                    <span key={k} className="facts__row">
                      <dt>{METHOD_LABEL[k]}</dt>
                      <dd className="num">{formatMoney(r.totals.payments[k])}</dd>
                    </span>
                  ))}
                <dt>Cash rounding</dt>
                <dd className="num">{formatMoney(r.totals.cashRounding)}</dd>
              </dl>
            </section>
          </div>
        </>
      )}
      <section className="card">
        <h2 className="card__title">All reports</h2>
        <ul className="list">
          {links
            .filter((l) => l.show)
            .map((l) => (
              <li key={l.title} className="list__row">
                <span>
                  <span className="strong">{l.title}</span>
                  <span className="muted small block">{l.note}</span>
                </span>
                <Link className="btn btn--small" to={l.to} data-testid={l.testId}>
                  Open →
                </Link>
              </li>
            ))}
        </ul>
      </section>
    </div>
  );
}

interface StockReport {
  asOf: string;
  totals: {
    variants: number;
    showroom: number;
    warehouse: number;
    units: number;
    damaged: number;
    lowStock: number;
    valueAtPrice: string;
    reservedUnits: number;
    valueAtCost?: string;
    reservedAtCost?: string;
  };
  byCategory: {
    category: string;
    variants: number;
    showroom: number;
    warehouse: number;
    units: number;
    damaged: number;
    lowStock: number;
    valueAtCost?: string;
  }[];
  reorder: {
    skuId: string;
    code: string;
    item: string;
    available: number;
    minimum: number;
    onOrder: number | null;
  }[];
}

/** Stock value & low stock (docs/screens/StockReport.dc.html), as of now. */
export function StockReportPage({ me }: { me: Me }) {
  const report = useQuery({
    queryKey: ['reports', 'stock'],
    queryFn: () => api<StockReport>('/reports/stock'),
  });
  const seeCost = me.permissions.includes('SEE_COST_PROFIT');
  const r = report.data;
  return (
    <div className="stack-lg">
      <p className="no-print">
        <Link to="/reports">← All reports</Link>
      </p>
      <PrintHeader title="Stock value & low stock" />
      <div className="row no-print">
        <span className="pill pill--info">As of today</span>
        <span style={{ flex: 1 }} />
        <ExportButtons kind="stock" query="" />
      </div>
      {!r ? (
        <section className="card">
          <LoadState query={report} />
        </section>
      ) : (
        <>
          <div className="stats">
            {seeCost && r.totals.valueAtCost && (
              <div className="card">
                <p className="stat__label muted">Stock value (at cost)</p>
                <p className="stat__value" data-testid="report-value-cost">
                  {formatMoney(r.totals.valueAtCost)}
                </p>
              </div>
            )}
            <div className="card">
              <p className="stat__label muted">At selling price</p>
              <p className="stat__value">{formatMoney(r.totals.valueAtPrice)}</p>
            </div>
            <div className="card">
              <p className="stat__label muted">Low stock items</p>
              <p className="stat__value">{r.totals.lowStock}</p>
            </div>
            <div className="card">
              <p className="stat__label muted">Reserved for orders</p>
              <p className="stat__value">
                {seeCost && r.totals.reservedAtCost
                  ? formatMoney(r.totals.reservedAtCost)
                  : r.totals.reservedUnits}
              </p>
              <p className="stat__note muted small">{seeCost ? 'at cost' : 'units'}</p>
            </div>
          </div>
          <section className="card">
            <table className="table" aria-label="Stock by category">
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="num">Variants</th>
                  <th className="num">Showroom</th>
                  <th className="num">Warehouse</th>
                  <th className="num">Units on hand</th>
                  {seeCost && <th className="num">Value at cost</th>}
                  <th className="num">Low stock</th>
                </tr>
              </thead>
              <tbody>
                {r.byCategory.map((c) => (
                  <tr key={c.category}>
                    <td>{c.category}</td>
                    <td className="num">{c.variants}</td>
                    <td className="num">{c.showroom}</td>
                    <td className="num">{c.warehouse}</td>
                    <td className="num">{c.units}</td>
                    {seeCost && (
                      <td className="num">{c.valueAtCost ? formatMoney(c.valueAtCost) : ''}</td>
                    )}
                    <td className="num">{c.lowStock}</td>
                  </tr>
                ))}
                <tr className="strong">
                  <td>Total</td>
                  <td className="num">{r.totals.variants}</td>
                  <td className="num">{r.totals.showroom}</td>
                  <td className="num">{r.totals.warehouse}</td>
                  <td className="num">{r.totals.units}</td>
                  {seeCost && (
                    <td className="num">
                      {r.totals.valueAtCost ? formatMoney(r.totals.valueAtCost) : ''}
                    </td>
                  )}
                  <td className="num">{r.totals.lowStock}</td>
                </tr>
              </tbody>
            </table>
          </section>
          <section className="card">
            <h2 className="card__title">Low stock — reorder list</h2>
            <table className="table" aria-label="Reorder list">
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="num">Available</th>
                  <th className="num">Minimum</th>
                  <th className="num">On order</th>
                </tr>
              </thead>
              <tbody>
                {r.reorder.map((x) => (
                  <tr key={x.skuId}>
                    <td>
                      <Link to={`/inventory/skus/${x.skuId}`}>{x.item}</Link>
                    </td>
                    <td className="num">{x.available}</td>
                    <td className="num">{x.minimum}</td>
                    <td className="num">{x.onOrder ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </div>
  );
}
