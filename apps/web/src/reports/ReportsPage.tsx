import { formatMoney } from '@hcf/core';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api/client';
import type { Me } from '../api/session';
import { PrintHeader } from '../layout/PrintHeader';
import { LoadState } from '../settings/common';

/** Reports (docs/screens/Reports.dc.html). The other reports arrive in Phase 09. */
export function ReportsPage({ me }: { me: Me }) {
  return (
    <div className="two-col">
      {me.permissions.includes('REPORTS_ALL') && (
        <section className="card stack">
          <h2 className="card__title">Stock value &amp; low stock</h2>
          <p className="muted">Per category and location, with the reorder list.</p>
          <div>
            <Link className="btn btn--primary" to="/reports/stock">
              Open
            </Link>
          </div>
        </section>
      )}
      <section className="card stack">
        <h2 className="card__title">Sales, GST and profit reports</h2>
        <p className="muted">Weekly, monthly, GST and net profit reports arrive with Phase 09.</p>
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
        <button type="button" className="btn" onClick={() => window.print()}>
          Print / PDF
        </button>
        <a className="btn" href="/api/reports/stock.xlsx" download="stock-value.xlsx">
          Export Excel
        </a>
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
            <p className="muted small no-print">
              Purchase orders ("On order") arrive with Purchasing.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
