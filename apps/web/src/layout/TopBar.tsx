import { useHealth } from '../api/health';
import { formatLongDate } from '../time';

export function TopBar({ title }: { title: string }) {
  return (
    <header className="topbar">
      <div>
        <h1 className="topbar__title">{title}</h1>
        <p className="topbar__date">{formatLongDate(new Date())}</p>
      </div>
      <ServerStatusPill />
    </header>
  );
}

function ServerStatusPill() {
  const { data, isPending } = useHealth();
  if (isPending) {
    return (
      <span className="pill pill--info" role="status">
        <span className="pill__dot" />
        Checking shop server…
      </span>
    );
  }
  const connected = data?.status === 'ok';
  return (
    <span className={`pill ${connected ? 'pill--ok' : 'pill--danger'}`} role="status">
      <span className="pill__dot" />
      {connected ? 'Shop server connected' : 'Shop server not reachable'}
    </span>
  );
}
