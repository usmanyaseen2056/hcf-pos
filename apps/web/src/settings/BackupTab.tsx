import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../api/client';
import { usePublicSettings } from '../api/session';
import { formatLogTime } from '../time';
import { LoadState } from './common';

interface Job {
  id: string;
  at: string;
  kind: string;
  sizeBytes: number | null;
  status: 'RUNNING' | 'OK' | 'FAILED';
  error: string | null;
  fileName: string | null;
  encrypted: boolean;
  inDrive: boolean;
}

export interface BackupOverview {
  folder: string;
  freeBytes: number | null;
  running: boolean;
  settings: {
    closingTime: string;
    usbFolder: string | null;
    passwordSet: boolean;
    passwordNeedsRetyping: boolean;
    passwordSetAt: string | null;
  };
  last: Job | null;
  copies: { daily: number; monthly: number };
  keep: string;
  history: Job[];
  drive: { connected: boolean; account: string | null; queue: number };
}

/** 48 MB, 312 GB (as Windows shows sizes). */
export function formatBytes(n: number | null): string {
  if (n === null) return '—';
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  if (i === 0) return `${n} bytes`;
  return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} ${units[i]}`;
}

/** Settings → Backup (docs/screens/Backup.dc.html), the Owner only. */
export function BackupTab() {
  const qc = useQueryClient();
  const tz = usePublicSettings().data?.timeZone;
  const q = useQuery({ queryKey: ['backup'], queryFn: () => api<BackupOverview>('/backup') });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const d = q.data;
  const refresh = () =>
    Promise.all(
      [['backup'], ['drive'], ['dashboard'], ['activity']].map((queryKey) =>
        qc.invalidateQueries({ queryKey }),
      ),
    );

  async function backUpNow() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{
        fileName: string;
        sizeBytes: number;
        encrypted: boolean;
        queuedForDrive: boolean;
        usbError: string | null;
      }>('/backup/run', { method: 'POST' });
      setMsg({
        ok: !r.usbError,
        text: `Backup made: ${r.fileName} (${formatBytes(r.sizeBytes)}).${
          r.queuedForDrive
            ? ' It is being copied to Google Drive.'
            : r.encrypted
              ? ' Google Drive is not connected, so it stays on the main PC.'
              : ' Set a backup password to lock backups and copy them to Google Drive.'
        }${r.usbError ? ` ${r.usbError}` : ''}`,
      });
      await refresh();
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  if (!d) return <LoadState query={q} />;
  const last = d.last;
  return (
    <div className="stack-lg">
      <div className="stats">
        <section className="card stat">
          <p className="muted stat__label">Last backup</p>
          <p className="stat__value" data-testid="backup-last">
            {last ? formatLogTime(new Date(last.at), tz) : 'None yet'}
          </p>
          <p className="muted small stat__note">
            {last
              ? `Completed · ${formatBytes(last.sizeBytes)}${last.encrypted ? ' · locked' : ' · not locked'}`
              : 'Press "Back up now"'}
          </p>
        </section>
        <section className="card stat">
          <p className="muted stat__label">Backup folder (main PC)</p>
          <p className="stat__value" style={{ fontSize: 16, wordBreak: 'break-all' }}>
            {d.folder}
          </p>
          <p className="muted small stat__note">{formatBytes(d.freeBytes)} free</p>
        </section>
        <section className="card stat">
          <p className="muted stat__label">Copies kept</p>
          <p className="stat__value" style={{ fontSize: 18 }}>
            {d.keep}
          </p>
          <p className="muted small stat__note">
            Now: {d.copies.daily} daily · {d.copies.monthly} monthly
          </p>
        </section>
        <section className="card stat">
          <p className="muted stat__label">Google Drive</p>
          <p className="stat__value" style={{ fontSize: 18 }}>
            {d.drive.connected ? 'Connected' : 'Not connected'}
          </p>
          <p className="muted small stat__note">
            {d.drive.connected ? (
              `${d.drive.queue} waiting to upload`
            ) : (
              <Link to="/settings/drive">Connect Google Drive</Link>
            )}
          </p>
        </section>
      </div>

      <section className="card stack">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 className="card__title">Backup history</h2>
          <button
            type="button"
            className="btn btn--primary"
            data-testid="backup-now"
            disabled={busy || d.running}
            onClick={() => void backUpNow()}
          >
            {busy || d.running ? 'Backing up…' : 'Back up now'}
          </button>
        </div>
        {msg && (
          <p
            className={`alert ${msg.ok ? 'alert--ok' : 'alert--danger'}`}
            role="status"
            data-testid="backup-result"
          >
            {msg.text}
          </p>
        )}
        <table className="table" aria-label="Backup history">
          <thead>
            <tr>
              <th>Date</th>
              <th>Type</th>
              <th className="num">Size</th>
              <th>Result</th>
              <th>Google Drive</th>
            </tr>
          </thead>
          <tbody>
            {d.history.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  No backups yet.
                </td>
              </tr>
            )}
            {d.history.map((j) => (
              <tr key={j.id} data-testid={`backup-row-${j.fileName ?? j.id}`}>
                <td className="nowrap">{formatLogTime(new Date(j.at), tz)}</td>
                <td>{j.kind}</td>
                <td className="num">{formatBytes(j.sizeBytes)}</td>
                <td>
                  {j.status === 'OK' ? (
                    <span className="pill pill--ok">OK{j.encrypted ? ' · locked' : ''}</span>
                  ) : j.status === 'FAILED' ? (
                    <span className="pill pill--danger">Failed — {j.error}</span>
                  ) : (
                    <span className="pill pill--warn">Running</span>
                  )}
                  {j.status === 'OK' && j.error && (
                    <span className="block small cell-sub--alert">{j.error}</span>
                  )}
                </td>
                <td>
                  {j.inDrive ? (
                    <span className="pill pill--ok">Uploaded</span>
                  ) : j.status === 'OK' && j.encrypted && d.drive.connected ? (
                    <span className="pill pill--warn">Waiting</span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="two-col">
        <PasswordCard settings={d.settings} tz={tz} onSaved={refresh} />
        <ScheduleCard settings={d.settings} onSaved={refresh} />
      </div>

      <section className="card stack">
        <h2 className="card__title">Restore</h2>
        <p className="alert alert--danger" style={{ margin: 0 }}>
          Only use this with your support technician. Restoring replaces ALL current data with the
          backup. Sales made after the backup time will be lost.
        </p>
        <p className="muted" style={{ margin: 0 }}>
          A restore is done on the main PC with the restore guide (docs/RESTORE.md): from a file in
          the backup folder, the USB folder, or downloaded from the "Home Comfort POS / Backups"
          folder in Google Drive. It asks for the backup password.
        </p>
      </section>
    </div>
  );
}

function PasswordCard({
  settings,
  tz,
  onSaved,
}: {
  settings: BackupOverview['settings'];
  tz: string | undefined;
  onSaved: () => Promise<unknown>;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save() {
    setMsg(null);
    try {
      await api('/backup/password', { method: 'POST', body: { password, confirm } });
      setPassword('');
      setConfirm('');
      setMsg({ ok: true, text: 'Backup password saved. New backups are locked with it.' });
      await onSaved();
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    }
  }
  return (
    <section className="card stack">
      <h2 className="card__title">Backup password</h2>
      <p className="muted" style={{ margin: 0 }} data-testid="backup-password-status">
        {settings.passwordNeedsRetyping
          ? 'This PC cannot read the backup password (the data was restored on another PC). Type it again.'
          : settings.passwordSet
            ? `Set ${settings.passwordSetAt ? formatLogTime(new Date(settings.passwordSetAt), tz) : ''}. Backups are locked with it before they leave the main PC.`
            : 'Not set yet. Until it is set, backups stay on the main PC and are not copied to Google Drive.'}
      </p>
      <p className="alert alert--warn" style={{ margin: 0 }}>
        Write it down and keep it safe, away from the shop. Without it, the backups cannot be opened
        by anyone. Changing it later: older backups still need the old password.
      </p>
      <div className="field">
        <label htmlFor="bk-password">{settings.passwordSet ? 'New password' : 'Password'}</label>
        <input
          id="bk-password"
          type="password"
          className="input"
          autoComplete="new-password"
          data-testid="backup-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="bk-confirm">Type it again</label>
        <input
          id="bk-confirm"
          type="password"
          className="input"
          autoComplete="new-password"
          data-testid="backup-password-confirm"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </div>
      {msg && (
        <p className={`alert ${msg.ok ? 'alert--ok' : 'alert--danger'}`} role="status">
          {msg.text}
        </p>
      )}
      <div>
        <button
          type="button"
          className="btn btn--primary"
          data-testid="backup-password-save"
          disabled={password.length < 8 || !confirm}
          onClick={() => void save()}
        >
          Save backup password
        </button>
      </div>
    </section>
  );
}

function ScheduleCard({
  settings,
  onSaved,
}: {
  settings: BackupOverview['settings'];
  onSaved: () => Promise<unknown>;
}) {
  const [closingTime, setClosingTime] = useState(settings.closingTime);
  const [usbFolder, setUsbFolder] = useState(settings.usbFolder ?? '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save() {
    setMsg(null);
    try {
      await api('/backup/settings', { method: 'PUT', body: { closingTime, usbFolder } });
      setMsg({ ok: true, text: 'Saved.' });
      await onSaved();
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    }
  }
  return (
    <section className="card stack">
      <h2 className="card__title">When and where</h2>
      <div className="field">
        <label htmlFor="bk-closing">Closing time</label>
        <input
          id="bk-closing"
          type="time"
          className="input"
          data-testid="backup-closing"
          value={closingTime}
          onChange={(e) => setClosingTime(e.target.value)}
        />
        <p className="muted small" style={{ margin: 0 }}>
          At closing the main PC makes the day's backup and uploads the reports. If it was switched
          off by then, it makes the backup as soon as it is on again.
        </p>
      </div>
      <div className="field">
        <label htmlFor="bk-usb">USB drive folder (optional)</label>
        <input
          id="bk-usb"
          className="input"
          placeholder="e.g. E:\HCF backups"
          value={usbFolder}
          onChange={(e) => setUsbFolder(e.target.value)}
        />
        <p className="muted small" style={{ margin: 0 }}>
          A second copy of every backup. Leave empty if you do not use one.
        </p>
      </div>
      {msg && (
        <p className={`alert ${msg.ok ? 'alert--ok' : 'alert--danger'}`} role="status">
          {msg.text}
        </p>
      )}
      <div>
        <button type="button" className="btn" onClick={() => void save()}>
          Save
        </button>
      </div>
    </section>
  );
}
