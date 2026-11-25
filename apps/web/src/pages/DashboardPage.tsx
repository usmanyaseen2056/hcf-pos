import { useHealth } from '../api/health';
import { formatDateTime } from '../time';
import { PlaceholderPage } from './PlaceholderPage';

export function DashboardPage() {
  return (
    <>
      <HealthCard />
      <PlaceholderPage title="Dashboard" />
    </>
  );
}

export function HealthCard() {
  const { data, isError, refetch, isFetching } = useHealth();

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
        <dd>{data ? formatDateTime(new Date(data.time)) : '—'}</dd>
      </dl>
      <div style={{ marginTop: 16 }}>
        <button type="button" className="btn" onClick={() => void refetch()} disabled={isFetching}>
          {isFetching ? 'Checking…' : 'Check again'}
        </button>
      </div>
    </section>
  );
}
