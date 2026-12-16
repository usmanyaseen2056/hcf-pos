import { formatMoney, money } from '@hcf/core';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api/client';
import { useHealth } from '../api/health';
import { can, usePublicSettings, type Me } from '../api/session';
import { formatDateTime } from '../time';
import type { ReactNode } from 'react';
import { Change, useToday } from '../reports/common';
import { LoadState } from '../settings/common';
import { dueText, type TaskRow } from '../tasks/TasksPage';
import type { DeliveryBoard, DeliveryRow } from '../sales/api';

interface Summary {
  today: string;
  salesToday: string;
  changePct: string | null;
  invoicesToday: number;
  waitingForDelivery: number;
  paymentsToday: Record<'CARD' | 'ETRANSFER' | 'CASH' | 'STORE_CREDIT' | 'FINANCE', string>;
  paymentsTotal: string;
  customersOwe: string;
  openBalances: number;
  customers: number;
  products: number;
  lowStock: { product: string; variant: string; code: string; available: number }[];
  recentInvoices: {
    id: string;
    number: number;
    customer: string;
    total: string;
    paid: string;
    balance: string;
    status: string;
  }[];
  myTasks: TaskRow[];
  openTasks: number;
}

function Stat({
  label,
  value,
  note,
  testId,
}: {
  label: string;
  value: string;
  note: ReactNode;
  testId?: string;
}) {
  return (
    <section className="card stat">
      <p className="muted stat__label">{label}</p>
      <p className="stat__value" data-testid={testId}>
        {value}
      </p>
      <p className="muted small stat__note">{note}</p>
    </section>
  );
}

/** Cashier / Manager dashboard (docs/screens/Dashboard.dc.html). */
export function DashboardPage({ me }: { me: Me }) {
  const summary = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Summary>('/dashboard') });
  const s = summary.data;
  const today = useToday();
  const pay = s?.paymentsToday;
  return (
    <>
      <div className="row">
        {can(me, 'SALE_CREATE') && (
          <>
            <Link to="/pos" className="btn btn--primary btn--main">
              New Sale
            </Link>
            <Link to="/sales?filter=balance" className="btn btn--main">
              Take Payment
            </Link>
          </>
        )}
        {can(me, 'CUSTOMER_MANAGE') && (
          <Link to="/customers" className="btn btn--main">
            New Customer
          </Link>
        )}
        {(can(me, 'RETURNS') || can(me, 'SALE_CREATE')) && (
          <Link to="/returns" className="btn btn--main">
            Return / Exchange
          </Link>
        )}
        {can(me, 'SEE_COST_PROFIT') && (
          <Link to="/owner" className="btn btn--main" data-testid="open-owner">
            Owner dashboard (cost &amp; profit)
          </Link>
        )}
      </div>
      <div className="stats">
        <Stat
          label="Today's sales"
          value={s ? formatMoney(s.salesToday) : '…'}
          testId="dash-sales"
          note={
            s ? (
              <Change pct={s.changePct} current={s.salesToday} than="the same day last week" />
            ) : (
              ''
            )
          }
        />
        <Stat
          label="Orders today"
          value={s ? String(s.invoicesToday) : '…'}
          note={s ? `${s.waitingForDelivery} waiting for delivery` : ''}
        />
        <Stat
          label="Payments collected"
          value={s ? formatMoney(s.paymentsTotal) : '…'}
          testId="dash-payments"
          note={
            pay ? <span data-testid="dash-payments-breakdown">{paymentBreakdown(pay)}</span> : ''
          }
        />
        <Stat
          label="Customers owe"
          value={s ? formatMoney(s.customersOwe) : '…'}
          note={s ? `${s.openBalances} open balances` : ''}
        />
      </div>
      {can(me, 'DELIVERY_MANAGE') && <DeliveriesCard />}
      <div className="two-col">
        <section className="card">
          <h2 className="card__title">Recent invoices</h2>
          <table className="table" aria-label="Recent invoices">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Customer</th>
                <th className="num">Total</th>
                <th className="num">Paid</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {s?.recentInvoices.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    No invoices yet.
                  </td>
                </tr>
              )}
              {s?.recentInvoices.map((i) => (
                <tr key={i.id}>
                  <td>
                    {can(me, 'SALE_CREATE') ? (
                      <Link to={`/sales/invoices/${i.id}`}>#{i.number}</Link>
                    ) : (
                      `#${i.number}`
                    )}
                  </td>
                  <td>{i.customer}</td>
                  <td className="num">{formatMoney(i.total)}</td>
                  <td className="num">{formatMoney(i.paid)}</td>
                  <td>
                    <span className={`pill ${i.balance === '0.00' ? 'pill--ok' : 'pill--warn'}`}>
                      {i.balance === '0.00' || i.status === 'Cancelled'
                        ? i.status
                        : `${i.status} · owes ${formatMoney(i.balance)}`}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card">
          <h2 className="card__title">My tasks</h2>
          {s && s.myTasks.length === 0 && <p className="muted">Nothing for you right now.</p>}
          <ul className="list" data-testid="dash-tasks">
            {s?.myTasks.map((t) => (
              <li key={t.id} className="list__row">
                <span>
                  <Link to={`/tasks?view=mine&id=${t.id}`} className="strong">
                    {t.title}
                  </Link>
                  <span className="muted small block">
                    From {t.from.name} ({t.from.role}){t.dueDate ? ` · ${dueText(t, today)}` : ''}
                  </span>
                </span>
                <span className={`pill ${t.overdue ? 'pill--danger' : 'pill--warn'}`}>
                  {t.statusLabel}
                </span>
              </li>
            ))}
          </ul>
          {s && s.openTasks > s.myTasks.length && (
            <Link to="/tasks" className="small">
              All {s.openTasks} tasks →
            </Link>
          )}
        </section>
      </div>
      <div className="two-col">
        <section className="card">
          <h2 className="card__title">Low stock</h2>
          {s && s.lowStock.length === 0 && <p className="muted">Nothing is running low.</p>}
          <ul className="list">
            {s?.lowStock.map((item) => (
              <li key={item.code} className="list__row">
                <span>
                  <span className="strong">{item.product}</span>
                  <span className="muted small block">
                    {item.variant} · {item.code}
                  </span>
                </span>
                <span className={`pill ${item.available <= 0 ? 'pill--danger' : 'pill--warn'}`}>
                  {item.available <= 0 ? '0 available' : `${item.available} left`}
                </span>
              </li>
            ))}
          </ul>
        </section>
        <HealthCard />
      </div>
    </>
  );
}

const deliveryPill: Record<DeliveryRow['status'], string> = {
  SCHEDULED: 'pill--warn',
  OUT_FOR_DELIVERY: 'pill--warn',
  DONE: 'pill--ok',
  FAILED: 'pill--danger',
  CANCELLED: '',
};

/** "Delivery" or "Pickup", the time window and the driver, for one line of the box. */
export function deliveryWhen(d: DeliveryRow, withDate = false): string {
  return [
    withDate && d.date ? d.date : null,
    d.type === 'PICKUP' ? 'Pickup' : 'Delivery',
    d.windowStart ? `${d.windowStart}–${d.windowEnd ?? ''}` : 'no time set',
    d.type === 'PICKUP' ? null : (d.deliveryPerson?.name ?? 'no driver yet'),
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Deliveries box (owner 2026-12-16): today's deliveries and pickups, late ones first in red, and the
 * counts for today, tomorrow and sales without a date. Only for those who manage deliveries.
 */
export function DeliveriesCard() {
  const board = useQuery({
    queryKey: ['deliveries', 'dashboard'],
    queryFn: () => api<DeliveryBoard>('/dashboard/deliveries'),
  });
  const b = board.data;
  const line = (d: DeliveryRow, late: boolean) => (
    <li key={d.id} className="list__row">
      <span>
        <Link
          to={`/deliveries?day=${d.date ?? b?.today ?? ''}`}
          className="strong"
          aria-label={`${d.label} ${d.customer}`}
        >
          {d.customer}
        </Link>
        <span className="muted small block">
          {d.label} · {deliveryWhen(d, late)}
          {d.address && d.type !== 'PICKUP' ? ` · ${d.address}` : ''}
        </span>
      </span>
      <span className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
        {money(d.balanceDue).greaterThan(0) && d.status !== 'DONE' && (
          <span className="small nowrap">Collect {formatMoney(d.balanceDue)}</span>
        )}
        <span className={`pill ${late ? 'pill--danger' : deliveryPill[d.status]}`}>
          {late ? `Late · ${d.statusLabel}` : d.statusLabel}
        </span>
      </span>
    </li>
  );
  return (
    <section className="card" aria-labelledby="dash-deliveries-title" data-testid="dash-deliveries">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 id="dash-deliveries-title" className="card__title" style={{ margin: 0 }}>
          Deliveries
        </h2>
        <Link to="/deliveries" className="btn" data-testid="dash-open-deliveries">
          Open Deliveries →
        </Link>
      </div>
      {!b ? (
        <LoadState query={board} />
      ) : (
        <>
          <dl className="facts" data-testid="dash-delivery-counts" style={{ marginTop: 12 }}>
            <dt>Today, still to go:</dt>
            <dd>{b.toGo}</dd>
            <dt>Tomorrow:</dt>
            <dd>{b.tomorrow}</dd>
            <dt>Not scheduled yet:</dt>
            <dd>{b.notScheduled}</dd>
          </dl>
          {b.late.length === 0 && b.todays.length === 0 && (
            <p className="muted">Nothing scheduled for today.</p>
          )}
          <ul className="list" data-testid="dash-delivery-list">
            {b.late.map((d) => line(d, true))}
            {b.todays.map((d) => line(d, false))}
          </ul>
        </>
      )}
    </section>
  );
}

export function HealthCard() {
  const { data, isError, refetch, isFetching } = useHealth();
  const timeZone = usePublicSettings().data?.timeZone;

  let server = 'Checking…';
  let database = 'Checking…';
  if (isError) {
    server = 'Not reachable';
    database = 'Unknown';
  } else if (data) {
    server = 'Running';
    database = data.database === 'connected' ? 'connected' : 'not connected';
  }

  return (
    <section className="card" aria-labelledby="health-title" data-testid="health-card">
      <h2 id="health-title" className="card__title">
        System health
      </h2>
      <dl className="facts">
        <dt>Shop server:</dt>
        <dd>{server}</dd>
        <dt>Database:</dt>
        <dd data-testid="health-database">{database}</dd>
        <dt>Version:</dt>
        <dd>{data?.version ?? '—'}</dd>
        <dt>Last checked:</dt>
        <dd>{data ? formatDateTime(new Date(data.time), timeZone) : '—'}</dd>
      </dl>
      <div style={{ marginTop: 16 }}>
        <button type="button" className="btn" onClick={() => void refetch()} disabled={isFetching}>
          {isFetching ? 'Checking…' : 'Check again'}
        </button>
      </div>
    </section>
  );
}

const PAY_LABELS = [
  ['CARD', 'Card'],
  ['ETRANSFER', 'e-Transfer'],
  ['CASH', 'Cash'],
  ['STORE_CREDIT', 'Store credit'],
  ['FINANCE', 'Finance'],
] as const;

/**
 * "Card $x · e-Transfer $y · Cash $z · Finance $f": every method above $0, so the parts add up to
 * "Payments collected" (reviewer 2026-12-12).
 */
export function paymentBreakdown(pay: Record<(typeof PAY_LABELS)[number][0], string>): string {
  return PAY_LABELS.filter(([k]) => money(pay[k]).greaterThan(0))
    .map(([k, label]) => `${label} ${formatMoney(pay[k])}`)
    .join(' · ');
}
