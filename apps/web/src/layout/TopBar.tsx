import { serverState, SERVER_STATE_LABEL, useHealth, type ServerState } from '../api/health';
import { usePublicSettings, type Me } from '../api/session';
import { formatLongDate } from '../time';

const PILL_CLASS: Record<ServerState, string> = {
  checking: 'pill--info',
  connected: 'pill--ok',
  'database-down': 'pill--danger',
  unreachable: 'pill--danger',
};

export function ServerStatusPill() {
  const state = serverState(useHealth());
  return (
    <span className={`pill ${PILL_CLASS[state]}`} role="status">
      <span className="pill__dot" />
      {SERVER_STATE_LABEL[state]}
    </span>
  );
}

export function TopBar({ title, subtitle, me }: { title: string; subtitle?: string; me: Me }) {
  const timeZone = usePublicSettings().data?.timeZone;
  return (
    <header className="topbar">
      <div>
        <h1 className="topbar__title">{title}</h1>
        <p className="topbar__date">{subtitle ?? formatLongDate(new Date(), timeZone)}</p>
      </div>
      <div className="topbar__right">
        <ServerStatusPill />
        <div className="topbar__user">
          <div className="avatar" aria-hidden="true">
            {me.user.initials}
          </div>
          <div className="topbar__who">
            <span className="strong">{me.user.fullName}</span>
            <span className="muted small">
              {me.user.role}
              {me.workstation ? ` · ${me.workstation}` : ''}
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}
