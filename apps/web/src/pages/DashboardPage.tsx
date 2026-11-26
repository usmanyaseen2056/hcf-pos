import { formatMoney } from '@hcf/core';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api/client';
import { useHealth } from '../api/health';
import { can, usePublicSettings, type Me } from '../api/session';
import { formatDateTime } from '../time';

interface Summary {
  salesToday: string;
  invoicesToday: number;
  customersOwe: string;
  openBalances: number;
  customers: number;
  products: number;
  lowStock: { product: string; variant: string; code: string; available: number }[];
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <section className="card stat">
      <p className="muted stat__label">{label}</p>
      <p className="stat__value">{value}</p>
      <p className="muted small stat__note">{note}</p>
    </section>
  );
}

export function DashboardPage({ me }: { me: Me }) {
  const summary = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Summary>('/dashboard') });
  const s = summary.data;
  return (
    <>
      {can(me, 'SEE_COST_PROFIT') && (
        <div className="row">
          <Link to="/owner" className="btn btn--primary btn--main">
            Owner dashboard (cost &amp; profit)
          </Link>
        </div>
      )}
      <div className="stats">
        <Stat label="Today's sales" value={s ? formatMoney(s.salesToday) : '…'} note="Before GST" />
        <Stat
          label="Orders today"
          value={s ? String(s.invoicesToday) : '…'}
          note="Invoices issued today"
        />
        <Stat
          label="Customers owe"
          value={s ? formatMoney(s.customersOwe) : '…'}
          note={s ? `${s.openBalances} open balances` : ''}
        />
        <Stat
          label="Products"
          value={s ? String(s.products) : '…'}
          note={s ? `${s.customers} customers` : ''}
        />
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
