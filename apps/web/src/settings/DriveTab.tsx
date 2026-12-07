import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api/client';
import { usePublicSettings } from '../api/session';
import { Dialog } from '../components/Dialog';
import { formatLogTime } from '../time';
import { LoadState } from './common';

interface DriveStatus {
  configured: boolean;
  connected: boolean;
  account: string | null;
  connectedAt: string | null;
  needsReconnect: boolean;
  lastUploadAt: string | null;
  lastError: string | null;
  queue: number;
  oldestWaitingSince: string | null;
  folder: string;
}

interface DeviceCode {
  userCode: string;
  verificationUrl: string;
  expiresAt: string;
  interval: number;
}

/** Settings → Google Drive (Phase 10): the Owner connects his own Drive once. */
export function DriveTab() {
  const qc = useQueryClient();
  const tz = usePublicSettings().data?.timeZone;
  const q = useQuery({
    queryKey: ['drive'],
    queryFn: () => api<DriveStatus>('/drive'),
    refetchInterval: 30_000,
  });
  const [code, setCode] = useState<DeviceCode | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const refresh = () =>
    Promise.all(
      [['drive'], ['backup'], ['dashboard'], ['activity']].map((queryKey) =>
        qc.invalidateQueries({ queryKey }),
      ),
    );

  async function connect() {
    setMsg(null);
    try {
      setCode(await api<DeviceCode>('/drive/connect', { method: 'POST' }));
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    }
  }

  // While the code shows: ask the main PC every few seconds whether the Owner has allowed it.
  useEffect(() => {
    if (!code) return;
    let stop = false;
    const timer = setInterval(
      () => {
        void api<{ status: string; account?: string }>('/drive/connect/check', { method: 'POST' })
          .then(async (r) => {
            if (stop) return;
            if (r.status === 'connected') {
              setCode(null);
              setMsg({ ok: true, text: `Connected to ${r.account}.` });
              await refresh();
            } else if (r.status === 'denied' || r.status === 'expired') {
              setCode(null);
              setMsg({
                ok: false,
                text:
                  r.status === 'denied'
                    ? 'Google says access was not allowed. Press "Connect Google Drive" to try again.'
                    : 'The code ran out. Press "Connect Google Drive" for a new one.',
              });
            }
          })
          .catch((e: unknown) => setMsg({ ok: false, text: errorMessage(e) }));
      },
      Math.max(code.interval, 2) * 1000,
    );
    return () => {
      stop = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  async function uploadNow() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ queued: number; queue: number; lastError: string | null }>(
        '/drive/upload-now',
        { method: 'POST' },
      );
      setMsg(
        r.queue === 0
          ? { ok: true, text: 'Everything is uploaded.' }
          : {
              ok: false,
              text: `${r.queue} file${r.queue === 1 ? '' : 's'} still waiting${r.lastError ? `: ${r.lastError}` : ''}. They go up by themselves when the internet is back.`,
            },
      );
      await refresh();
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setConfirmOff(false);
    try {
      await api('/drive/disconnect', { method: 'POST' });
      setMsg({ ok: true, text: 'Google Drive is disconnected. Nothing more is uploaded.' });
      await refresh();
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    }
  }

  const d = q.data;
  if (!d) return <LoadState query={q} />;
  return (
    <div className="stack-lg">
      <section className="card stack">
        <h2 className="card__title">Google Drive</h2>
        {!d.configured ? (
          <p className="alert alert--warn" style={{ margin: 0 }}>
            Google Drive is not set up on the main PC yet. Your support technician follows the guide
            docs/GOOGLE-DRIVE.md once (about 15 minutes); then "Connect Google Drive" appears here.
          </p>
        ) : !d.connected || d.needsReconnect ? (
          <>
            {d.needsReconnect && (
              <p className="alert alert--danger" style={{ margin: 0 }}>
                Google needs you to connect again (the password was changed, access was removed, or
                the data was restored on another PC). Uploads wait until then.
              </p>
            )}
            <p className="muted" style={{ margin: 0 }}>
              Connect your own Google account once. The main PC then puts the reports (PDF + Excel)
              every hour and at closing, and the locked nightly backup, in a folder called "
              {d.folder}" in your Drive. It can only see the files it made itself.
            </p>
            {!code ? (
              <div>
                <button
                  type="button"
                  className="btn btn--primary"
                  data-testid="drive-connect"
                  onClick={() => void connect()}
                >
                  Connect Google Drive
                </button>
              </div>
            ) : (
              <div className="stack" data-testid="drive-code-box">
                <p style={{ margin: 0 }}>
                  1. On your phone or this PC, open{' '}
                  <a href={code.verificationUrl} target="_blank" rel="noreferrer">
                    {code.verificationUrl.replace(/^https:\/\/(www\.)?/, '')}
                  </a>
                </p>
                <p style={{ margin: 0 }}>2. Sign in to your Google account and type this code:</p>
                <p
                  className="stat__value"
                  style={{ fontSize: 34, letterSpacing: 4 }}
                  data-testid="drive-code"
                >
                  {code.userCode}
                </p>
                <p style={{ margin: 0 }}>
                  3. Press "Continue" and "Allow". This page notices by itself.
                </p>
                <p className="muted small" style={{ margin: 0 }}>
                  The code works until {formatLogTime(new Date(code.expiresAt), tz)}.
                </p>
              </div>
            )}
          </>
        ) : (
          <dl className="facts" data-testid="drive-status">
            <div className="facts__row">
              <dt>Account</dt>
              <dd data-testid="drive-account">{d.account}</dd>
            </div>
            <div className="facts__row">
              <dt>Connected</dt>
              <dd>{d.connectedAt ? formatLogTime(new Date(d.connectedAt), tz) : '—'}</dd>
            </div>
            <div className="facts__row">
              <dt>Folder in Drive</dt>
              <dd>{d.folder}</dd>
            </div>
            <div className="facts__row">
              <dt>Last upload</dt>
              <dd data-testid="drive-last-upload">
                {d.lastUploadAt ? formatLogTime(new Date(d.lastUploadAt), tz) : 'Nothing yet'}
              </dd>
            </div>
            <div className="facts__row">
              <dt>Waiting to upload</dt>
              <dd data-testid="drive-queue">
                {d.queue === 0
                  ? 'Nothing'
                  : `${d.queue} file${d.queue === 1 ? '' : 's'}${d.oldestWaitingSince ? ` (since ${formatLogTime(new Date(d.oldestWaitingSince), tz)})` : ''}`}
              </dd>
            </div>
            {d.lastError && d.queue > 0 && (
              <div className="facts__row">
                <dt>Last problem</dt>
                <dd className="cell-sub--alert">{d.lastError}</dd>
              </div>
            )}
          </dl>
        )}
        {msg && (
          <p
            className={`alert ${msg.ok ? 'alert--ok' : 'alert--danger'}`}
            role="status"
            data-testid="drive-message"
          >
            {msg.text}
          </p>
        )}
        {d.connected && !d.needsReconnect && (
          <div className="row">
            <button
              type="button"
              className="btn btn--primary"
              data-testid="drive-upload-now"
              disabled={busy}
              onClick={() => void uploadNow()}
            >
              {busy ? 'Uploading…' : 'Upload now'}
            </button>
            <button type="button" className="btn" onClick={() => setConfirmOff(true)}>
              Disconnect
            </button>
          </div>
        )}
      </section>

      <section className="card stack">
        <h2 className="card__title">What goes to your Drive</h2>
        <ul className="list">
          <li className="list__row">
            <span>
              <span className="strong">Reports / Daily, Weekly, Monthly</span>
              <span className="block muted small">
                Sales of the day, the week and the month, and Expenses &amp; net profit — PDF and
                Excel, every hour while the main PC is on, and at closing. Each file says when it
                was made; the same file is replaced, never copied.
              </span>
            </span>
          </li>
          <li className="list__row">
            <span>
              <span className="strong">Re-stock</span>
              <span className="block muted small">
                The Re-stock list by supplier with the suggested quantities, once a day.
              </span>
            </span>
          </li>
          <li className="list__row">
            <span>
              <span className="strong">Backups</span>
              <span className="block muted small">
                The nightly backup (database, product photos, logos), locked with your backup
                password before it leaves the shop: the last 30 days and one per month for 7 years.
              </span>
            </span>
          </li>
        </ul>
        <p className="muted small" style={{ margin: 0 }}>
          No internet? Nothing changes in the shop: the files wait on the main PC and go up by
          themselves when the internet is back.
        </p>
      </section>

      {confirmOff && (
        <Dialog title="Disconnect Google Drive?" onClose={() => setConfirmOff(false)}>
          <div className="stack">
            <p style={{ margin: 0 }}>
              Reports and backups will no longer be copied to your Drive. The files already there
              stay. Backups go on being made on the main PC.
            </p>
            <div className="row">
              <button
                type="button"
                className="btn btn--danger"
                data-testid="drive-disconnect-confirm"
                onClick={() => void disconnect()}
              >
                Disconnect
              </button>
              <button type="button" className="btn" onClick={() => setConfirmOff(false)}>
                Cancel
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
