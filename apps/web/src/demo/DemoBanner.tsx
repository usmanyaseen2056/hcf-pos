/**
 * The online demo (branch "demo", owner 2026-12-23): "DEMO — test data only" above every screen,
 * and "Reset demo data" for the demo Owner. Shows nothing outside the demo.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api/client';
import { useMe } from '../api/session';
import { Dialog } from '../components/Dialog';
import './demo.css';

export function useDemo() {
  return useQuery({
    queryKey: ['demo'],
    queryFn: () => api<{ demo: boolean }>('/demo', { background: true }),
    staleTime: Infinity,
    retry: false,
  });
}

export function DemoBanner() {
  const demo = useDemo().data?.demo ?? false;
  const me = useMe().data;
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    document.documentElement.classList.toggle('demo-mode', demo);
  }, [demo]);
  if (!demo) return null;
  return (
    <>
      <div className="demo-bar" role="status" data-testid="demo-banner">
        DEMO — test data only
        {me?.user.role === 'Owner' && (
          <button type="button" className="demo-bar__reset" onClick={() => setAsking(true)}>
            Reset demo data
          </button>
        )}
      </div>
      {asking && <ResetDialog onClose={() => setAsking(false)} />}
    </>
  );
}

function ResetDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reset = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/demo/reset', { method: 'POST' });
      qc.clear();
      window.location.assign('/');
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Dialog title="Reset demo data" onClose={onClose}>
      <p style={{ marginTop: 0 }}>
        Everything goes back to the sample data: sales, customers, products and settings made in the
        demo are removed, and everyone is signed out. The demo passwords stay the same.
      </p>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy}
          onClick={() => void reset()}
        >
          {busy ? 'Resetting… (about a minute)' : 'Reset demo data'}
        </button>
      </div>
    </Dialog>
  );
}
