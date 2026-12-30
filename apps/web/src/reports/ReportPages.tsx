import { formatMoney, addDays, monthOf, dayColumn } from '@hcf/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api/client';
import { LoadState } from '../settings/common';
import {
  BackLink,
  Bars,
  Change,
  ExportButtons,
  Kpi,
  METHOD_LABEL,
  minus,
  PeriodPicker,
  usePeriod,
  useToday,
} from './common';
import { SalesChart } from './SalesChart';
import { groupingOf } from './chartRules';

type Methods = Record<'CARD' | 'ETRANSFER' | 'CASH' | 'STORE_CREDIT', string>;
const METHODS = ['CARD', 'ETRANSFER', 'CASH', 'STORE_CREDIT'] as const;

interface Totals {
  invoices: number;
  invoiced: string;
  returnsCount: number;
  returnsSubtotal: string;
  returnsTotal: string;
  sales: string;
  gst: string;
  total: string;
  averageInvoice: string;
  discounts: string;
  payments: Methods;
  paymentsTotal: string;
  cashRounding: string;
  refunds: Methods;
  refundsTotal: string;
}
interface Employee {
  userId: string;
  name: string;
  invoices: number;
  sales: string;
  discounts: string;
  returns: number;
}
export interface SalesReport {
  period: { from: string; to: string; label: string };
  ownOnly: boolean;
  totals: Totals;
  previous: { sales: string; changePct: string | null };
  profit?: { costOfGoodsSold: string; grossProfit: string; marginPct: string | null };
  deliveryPayments: string | null;
  days: {
    day: string;
    label: string;
    invoices: number;
    sales: string;
    gst: string;
    total: string;
    payments: Methods;
  }[];
  employees: Employee[];
}

const usedMethods = (t: Totals) =>
  METHODS.filter((m) => m !== 'STORE_CREDIT' || t.payments.STORE_CREDIT !== '0.00');

function Employees({ rows, testId }: { rows: Employee[]; testId: string }) {
  return (
    <table className="table" aria-label="By employee" data-testid={testId}>
      <thead>
        <tr>
          <th>Employee</th>
          <th className="num">Invoices</th>
          <th className="num">Sales</th>
          <th className="num">Discounts</th>
          <th className="num">Returns</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 && (
          <tr>
            <td colSpan={5} className="muted">
              No sales in this period.
            </td>
          </tr>
        )}
        {rows.map((e) => (
          <tr key={e.userId}>
            <td>{e.name}</td>
            <td className="num">{e.invoices}</td>
            <td className="num">{formatMoney(e.sales)}</td>
            <td className="num">{formatMoney(e.discounts)}</td>
            <td className="num">{e.returns}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Weekly report (docs/screens/WeeklyReport.dc.html) — any period: sales by day and employee. */
export function SalesReportPage() {
  const period = usePeriod('week');
  const q = useQuery({
    queryKey: ['reports', 'sales', period.query],
    queryFn: () => api<SalesReport>(`/reports/sales?${period.query}`),
    placeholderData: keepPreviousData,
  });
  const r = q.data;
  return (
    <div className="stack-lg" data-testid="report" aria-busy={q.isPlaceholderData}>
      <BackLink />
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <PeriodPicker period={period} />
        <ExportButtons kind="sales" query={period.query} />
      </div>
      {!r ? (
        <section className="card">
          <LoadState query={q} />
        </section>
      ) : (
        <>
          <h2 className="subhead" data-testid="report-period">
            {r.ownOnly ? 'My sales · ' : ''}
            {r.period.label}
          </h2>
          <div className="stats">
            <Kpi
              label="Sales (before GST)"
              value={formatMoney(r.totals.sales)}
              testId="sales-total"
              note={
                <Change
                  pct={r.previous.changePct}
                  current={r.totals.sales}
                  previous={r.previous.sales}
                  than="the period before"
                />
              }
            />
            <Kpi label="GST (after returns)" value={formatMoney(r.totals.gst)} testId="sales-gst" />
            <Kpi
              label="Invoices"
              value={String(r.totals.invoices)}
              note={`Average ${formatMoney(r.totals.averageInvoice)}`}
            />
            {r.profit && (
              <Kpi
                label="Gross profit"
                value={formatMoney(r.profit.grossProfit)}
                testId="sales-gross"
                note={`${r.profit.marginPct ?? '—'}% · Owner only`}
              />
            )}
          </div>
          <div className="two-col">
            <section className="card">
              <h2 className="card__title">Sales by {groupingOf(r.days.length)}</h2>
              <SalesChart days={r.days} />
            </section>
            <section className="card stack">
              <h2 className="card__title">Sales by employee</h2>
              <Employees rows={r.employees} testId="sales-employees" />
              <dl className="facts">
                <dt>Discounts given</dt>
                <dd className="num">{formatMoney(r.totals.discounts)}</dd>
                <dt>Returns ({r.totals.returnsCount}), incl. GST</dt>
                <dd className="num" data-testid="sales-returns">
                  {formatMoney(r.totals.returnsTotal)}
                </dd>
                {r.deliveryPayments !== null && (
                  <>
                    <dt>Delivery payments</dt>
                    <dd className="num">{formatMoney(r.deliveryPayments)}</dd>
                  </>
                )}
                <dt>Cash rounding</dt>
                <dd className="num">{formatMoney(r.totals.cashRounding)}</dd>
              </dl>
            </section>
          </div>
          <section className="card">
            <h2 className="card__title">Daily details</h2>
            <p className="muted small">
              Sales and GST after returns. Card, e-Transfer and cash are the payments received that
              day.
            </p>
            <div className="table-scroll">
              <table className="table" aria-label="Daily details" data-testid="daily-table">
                <thead>
                  <tr>
                    <th>Day</th>
                    <th className="num">Invoices</th>
                    <th className="num">Sales before GST</th>
                    <th className="num">GST</th>
                    <th className="num">Total</th>
                    {usedMethods(r.totals).map((m) => (
                      <th key={m} className="num">
                        {METHOD_LABEL[m]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {r.days.map((d) => (
                    <tr key={d.day} data-testid={`day-${d.day}`}>
                      <td className="nowrap">{d.label}</td>
                      <td className="num">{d.invoices}</td>
                      <td className="num" data-testid={`day-sales-${d.day}`}>
                        {formatMoney(d.sales)}
                      </td>
                      <td className="num">{formatMoney(d.gst)}</td>
                      <td className="num">{formatMoney(d.total)}</td>
                      {usedMethods(r.totals).map((m) => (
                        <td key={m} className="num">
                          {formatMoney(d.payments[m])}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr className="strong" data-testid="day-total">
                    <td>Total</td>
                    <td className="num">{r.totals.invoices}</td>
                    <td className="num" data-testid="week-sales">
                      {formatMoney(r.totals.sales)}
                    </td>
                    <td className="num">{formatMoney(r.totals.gst)}</td>
                    <td className="num">{formatMoney(r.totals.total)}</td>
                    {usedMethods(r.totals).map((m) => (
                      <td key={m} className="num">
                        {formatMoney(r.totals.payments[m])}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

interface MonthlyReport {
  month: { from: string; to: string; label: string; value: string };
  previous: { label: string; sales: string; changePct: string | null };
  ownOnly: boolean;
  totals: Totals;
  weeks: { from: string; to: string; label: string; sales: string }[];
  categories: { category: string; sales: string }[];
  topProducts: { product: string; units: number; sales: string }[];
  employees: Employee[];
  profit: {
    sales: string;
    costOfGoodsSold: string;
    grossProfit: string;
    marginPct: string | null;
    expenses: string;
    netProfit: string;
  } | null;
}

/** Monthly report (docs/screens/MonthlyReport.dc.html); "Print / PDF" is the Letter version. */
export function MonthlyReportPage() {
  const today = useToday();
  const [params, setParams] = useSearchParams();
  const month = params.get('month') || today.slice(0, 7);
  const q = useQuery({
    queryKey: ['reports', 'monthly', month],
    queryFn: () => api<MonthlyReport>(`/reports/monthly?month=${month}`),
    placeholderData: keepPreviousData,
  });
  const r = q.data;
  // This month and the 11 before it.
  const months: string[] = [];
  let m = monthOf(today);
  for (let i = 0; i < 12; i++) {
    months.push(m.from.slice(0, 7));
    m = monthOf(addDays(m.from, -1));
  }
  const name = (v: string) =>
    dayColumn(`${v}-15`).toLocaleString('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  return (
    <div className="stack-lg">
      <BackLink />
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <label className="row no-print">
          <span className="strong">Month</span>
          <select
            className="input"
            data-testid="month-select"
            value={month}
            onChange={(e) => setParams({ month: e.target.value })}
          >
            {months.map((v) => (
              <option key={v} value={v}>
                {name(v)}
              </option>
            ))}
          </select>
        </label>
        <ExportButtons kind="monthly" query={`month=${month}`} />
      </div>
      {!r ? (
        <section className="card">
          <LoadState query={q} />
        </section>
      ) : (
        <>
          <h2 className="subhead">
            {r.ownOnly ? 'My sales · ' : ''}
            {r.month.label} <span className="muted small">compared with {r.previous.label}</span>
          </h2>
          <div className="stats">
            <Kpi
              label="Sales (before GST)"
              value={formatMoney(r.totals.sales)}
              testId="month-sales"
              note={
                <Change
                  pct={r.previous.changePct}
                  current={r.totals.sales}
                  previous={r.previous.sales}
                  than={r.previous.label}
                />
              }
            />
            {r.profit && (
              <Kpi
                label="Gross profit"
                value={formatMoney(r.profit.grossProfit)}
                note={`${r.profit.marginPct ?? '—'}% margin · Owner only`}
              />
            )}
            <Kpi
              label="Invoices"
              value={String(r.totals.invoices)}
              note={`Average ${formatMoney(r.totals.averageInvoice)}`}
            />
            <Kpi label="GST (after returns)" value={formatMoney(r.totals.gst)} />
          </div>
          <div className="two-col">
            <section className="card">
              <h2 className="card__title">Sales by week</h2>
              <Bars
                label="Sales by week"
                items={r.weeks.map((w) => ({ key: w.from, label: w.label, value: w.sales }))}
              />
            </section>
            <section className="card">
              <h2 className="card__title">Sales by category</h2>
              <table className="table" aria-label="Sales by category">
                <tbody>
                  {r.categories.map((c) => (
                    <tr key={c.category}>
                      <td>{c.category}</td>
                      <td className="num">{formatMoney(c.sales)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
          {r.profit && (
            <section className="card" data-testid="month-pl">
              <h2 className="card__title">
                Profit &amp; loss summary <span className="pill pill--info">Owner only</span>
              </h2>
              <dl className="facts">
                <dt>Sales before GST</dt>
                <dd className="num">{formatMoney(r.profit.sales)}</dd>
                <dt>Cost of goods sold</dt>
                <dd className="num">{minus(r.profit.costOfGoodsSold)}</dd>
                <dt>Gross profit</dt>
                <dd className="num strong">{formatMoney(r.profit.grossProfit)}</dd>
                <dt>Expenses (net of GST)</dt>
                <dd className="num">{minus(r.profit.expenses)}</dd>
                <dt>Net profit</dt>
                <dd className="num strong" data-testid="month-net">
                  {formatMoney(r.profit.netProfit)}
                </dd>
              </dl>
              <p className="muted small">
                <Link to={`/reports/profit?from=${r.month.from}&to=${r.month.to}`}>
                  Expenses &amp; net profit details →
                </Link>{' '}
                Only expenses entered in the POS are included.
              </p>
            </section>
          )}
          <div className="two-col">
            <section className="card">
              <h2 className="card__title">Top products</h2>
              <table className="table" aria-label="Top products">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th className="num">Units</th>
                    <th className="num">Sales</th>
                  </tr>
                </thead>
                <tbody>
                  {r.topProducts.map((p) => (
                    <tr key={p.product}>
                      <td>{p.product}</td>
                      <td className="num">{p.units}</td>
                      <td className="num">{formatMoney(p.sales)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section className="card">
              <h2 className="card__title">By employee</h2>
              <Employees rows={r.employees} testId="month-employees" />
            </section>
          </div>
          <section className="card">
            <h2 className="card__title">Payments received</h2>
            <dl className="facts">
              {usedMethods(r.totals).map((k) => (
                <div key={k} className="facts__row">
                  <dt>{METHOD_LABEL[k]}</dt>
                  <dd className="num">{formatMoney(r.totals.payments[k])}</dd>
                </div>
              ))}
              <dt className="strong">Total</dt>
              <dd className="num strong">{formatMoney(r.totals.paymentsTotal)}</dd>
            </dl>
          </section>
        </>
      )}
    </div>
  );
}

interface ProfitReport {
  period: { from: string; to: string; label: string };
  sales: string;
  costOfGoodsSold: string;
  grossProfit: string;
  marginPct: string | null;
  expenses: string;
  netProfit: string;
  expensesByCategory: { category: string; amount: string }[];
  byMonth: { month: string; label: string; netProfit: string; toDate: boolean }[];
}

/** Expenses & net profit, Owner only (docs/screens/ProfitReport.dc.html). */
export function ProfitReportPage() {
  const period = usePeriod('month');
  const q = useQuery({
    queryKey: ['reports', 'profit', period.query],
    queryFn: () => api<ProfitReport>(`/reports/profit?${period.query}`),
    placeholderData: keepPreviousData,
  });
  const r = q.data;
  return (
    <div className="stack-lg" data-testid="report" aria-busy={q.isPlaceholderData}>
      <BackLink />
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <PeriodPicker period={period} options={['today', 'week', 'month', 'lastMonth', 'custom']} />
        <ExportButtons kind="profit" query={period.query} />
      </div>
      {!r ? (
        <section className="card">
          <LoadState query={q} />
        </section>
      ) : (
        <>
          <h2 className="subhead">
            {r.period.label} <span className="pill pill--info">Owner only</span>
          </h2>
          <div className="stats">
            <Kpi label="Sales (before GST)" value={formatMoney(r.sales)} testId="profit-sales" />
            <Kpi
              label="Gross profit"
              value={formatMoney(r.grossProfit)}
              testId="profit-gross"
              note={`${r.marginPct ?? '—'}% after product cost`}
            />
            <Kpi
              label="Expenses"
              value={formatMoney(r.expenses)}
              testId="profit-expenses"
              note="Net of GST"
            />
            <Kpi
              label="Net profit"
              value={formatMoney(r.netProfit)}
              testId="profit-net"
              note="What the shop really made"
            />
          </div>
          <div className="two-col">
            <section className="card">
              <h2 className="card__title">How the profit is calculated</h2>
              <dl className="facts" data-testid="profit-steps">
                <dt>Sales before GST</dt>
                <dd className="num">{formatMoney(r.sales)}</dd>
                <dt>− Purchase cost of items sold</dt>
                <dd className="num">{minus(r.costOfGoodsSold)}</dd>
                <dt className="strong">= Gross profit</dt>
                <dd className="num strong">{formatMoney(r.grossProfit)}</dd>
                {r.expensesByCategory.map((e) => (
                  <div key={e.category} className="facts__row">
                    <dt>− {e.category}</dt>
                    <dd className="num">{minus(e.amount)}</dd>
                  </div>
                ))}
                <dt className="strong">= Net profit</dt>
                <dd className="num strong">{formatMoney(r.netProfit)}</dd>
              </dl>
              <p className="muted small">
                GST is not profit — it is paid to the government. Expenses count without the GST the
                shop can claim back. Rent and salaries are added only if you enter them as expenses.
              </p>
            </section>
            <section className="card stack">
              <h2 className="card__title">Net profit by month</h2>
              <Bars
                label="Net profit by month"
                items={r.byMonth.map((x) => ({
                  key: x.month,
                  label: `${x.label}${x.toDate ? '*' : ''}`,
                  value: x.netProfit,
                }))}
              />
              {r.byMonth.some((x) => x.toDate) && <p className="muted small">* to date.</p>}
              <h2 className="card__title">Expenses by category</h2>
              <table className="table" aria-label="Expenses by category">
                <tbody>
                  {r.expensesByCategory.map((e) => (
                    <tr key={e.category}>
                      <td>{e.category}</td>
                      <td className="num">{formatMoney(e.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Link to={`/expenses?${period.query}`}>See all expenses →</Link>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

interface GstReport {
  period: { label: string };
  collected: string;
  refunded: string;
  paidOnPurchases: string;
  paidOnExpenses: string;
  paid: string;
  net: string;
  lines: Record<
    'invoices' | 'revisions' | 'creditNotes' | 'supplierBills' | 'supplierCredits' | 'expenses',
    { count: number; base: string; gst: string }
  >;
}

/** GST report (docs/screens/GSTReport.dc.html). */
export function GstReportPage() {
  const period = usePeriod('month');
  const q = useQuery({
    queryKey: ['reports', 'gst', period.query],
    queryFn: () => api<GstReport>(`/reports/gst?${period.query}`),
    placeholderData: keepPreviousData,
  });
  const r = q.data;
  return (
    <div className="stack-lg" data-testid="report" aria-busy={q.isPlaceholderData}>
      <BackLink />
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <PeriodPicker period={period} options={['month', 'lastMonth', 'custom']} />
        <ExportButtons kind="gst" query={period.query} />
      </div>
      {!r ? (
        <section className="card">
          <LoadState query={q} />
        </section>
      ) : (
        <>
          <h2 className="subhead">{r.period.label}</h2>
          <div className="stats">
            <Kpi
              label="GST collected on sales"
              value={formatMoney(r.collected)}
              testId="gst-collected"
            />
            <Kpi
              label="GST given back (credit notes)"
              value={minus(r.refunded)}
              testId="gst-refunded"
            />
            <Kpi label="GST paid (purchases + expenses)" value={minus(r.paid)} testId="gst-paid" />
            <Kpi
              label="Net GST to remit"
              value={formatMoney(r.net)}
              testId="gst-net"
              note={Number(r.net) < 0 ? 'Below 0: the shop gets GST back' : 'For your accountant'}
            />
          </div>
          <section className="card">
            <h2 className="card__title">GST details</h2>
            <table className="table" aria-label="GST details">
              <thead>
                <tr>
                  <th>Line</th>
                  <th className="num">Base amount</th>
                  <th className="num">GST</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Sales invoices ({r.lines.invoices.count})</td>
                  <td className="num">{formatMoney(r.lines.invoices.base)}</td>
                  <td className="num">{formatMoney(r.lines.invoices.gst)}</td>
                </tr>
                {/* §25: invoices revised by Edit order in the period: the difference on that day. */}
                {r.lines.revisions && r.lines.revisions.count > 0 && (
                  <tr data-testid="gst-revisions">
                    <td>Invoice revisions ({r.lines.revisions.count})</td>
                    <td className="num">{formatMoney(r.lines.revisions.base)}</td>
                    <td className="num">{formatMoney(r.lines.revisions.gst)}</td>
                  </tr>
                )}
                <tr>
                  <td>Credit notes / returns ({r.lines.creditNotes.count})</td>
                  <td className="num">{minus(r.lines.creditNotes.base)}</td>
                  <td className="num">{minus(r.lines.creditNotes.gst)}</td>
                </tr>
                <tr>
                  <td>Supplier bills ({r.lines.supplierBills.count})</td>
                  <td className="num">{formatMoney(r.lines.supplierBills.base)}</td>
                  <td className="num">{minus(r.lines.supplierBills.gst)}</td>
                </tr>
                <tr>
                  <td>Supplier returns / credits ({r.lines.supplierCredits.count})</td>
                  <td className="num">{minus(r.lines.supplierCredits.base)}</td>
                  <td className="num">{formatMoney(r.lines.supplierCredits.gst)}</td>
                </tr>
                <tr>
                  <td>Expenses with GST ({r.lines.expenses.count})</td>
                  <td className="num">{formatMoney(r.lines.expenses.base)}</td>
                  <td className="num">{minus(r.lines.expenses.gst)}</td>
                </tr>
                <tr className="strong">
                  <td>Net GST</td>
                  <td />
                  <td className="num">{formatMoney(r.net)}</td>
                </tr>
              </tbody>
            </table>
            <p className="muted small">
              This report helps your accountant file the GST return. The POS does not file anything
              with CRA.
            </p>
          </section>
        </>
      )}
    </div>
  );
}

interface BalancesReport {
  totals: {
    owed: string;
    customers: number;
    dueOnDelivery: string;
    overdue: string;
    overdueCustomers: number;
    storeCredit: string;
    storeCreditCustomers: number;
  };
  rows: {
    customerId: string;
    name: string;
    phone: string | null;
    invoices: number[];
    oldest: string;
    balance: string;
    status: string;
  }[];
}

/** Customer balances (docs/screens/Receivables.dc.html), as of now. */
export function BalancesReportPage() {
  const q = useQuery({
    queryKey: ['reports', 'balances'],
    queryFn: () => api<BalancesReport>('/reports/balances'),
  });
  const r = q.data;
  return (
    <div className="stack-lg">
      <BackLink />
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="pill pill--info">As of today</span>
        <ExportButtons kind="balances" query="" />
      </div>
      {!r ? (
        <section className="card">
          <LoadState query={q} />
        </section>
      ) : (
        <>
          <div className="stats">
            <Kpi
              label="Total owed by customers"
              value={formatMoney(r.totals.owed)}
              testId="balances-owed"
              note={`${r.totals.customers} customers`}
            />
            <Kpi label="Due on delivery" value={formatMoney(r.totals.dueOnDelivery)} />
            <Kpi
              label="Overdue (delivered, unpaid)"
              value={formatMoney(r.totals.overdue)}
              note={`${r.totals.overdueCustomers} customers`}
            />
            <Kpi
              label="Store credit balances"
              value={formatMoney(r.totals.storeCredit)}
              note={`${r.totals.storeCreditCustomers} customers`}
            />
          </div>
          <section className="card">
            <table className="table" aria-label="Customer balances">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Phone</th>
                  <th>Invoices</th>
                  <th>Oldest</th>
                  <th className="num">Balance</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {r.rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted">
                      Nobody owes money.
                    </td>
                  </tr>
                )}
                {r.rows.map((x) => (
                  <tr key={x.customerId}>
                    <td>
                      <Link to={`/customers?id=${x.customerId}`}>{x.name}</Link>
                    </td>
                    <td className="nowrap">{x.phone ?? '—'}</td>
                    <td>{x.invoices.map((n) => `#${n}`).join(', ')}</td>
                    <td className="nowrap">{x.oldest}</td>
                    <td className="num">{formatMoney(x.balance)}</td>
                    <td>
                      <span
                        className={`pill ${x.status === 'Overdue' ? 'pill--danger' : 'pill--warn'}`}
                      >
                        {x.status}
                      </span>
                    </td>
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
