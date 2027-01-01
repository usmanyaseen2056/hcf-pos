/**
 * The online demo (branch "demo", owner 2026-12-23): "DEMO — test data only" above every screen,
 * and "Reset demo data" for the demo Owner (empty shop or sample data, client 2027-01-01). Shows
 * nothing outside the demo.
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
    queryFn: () =>
      api<{ demo: boolean; shop?: 'empty' | 'sample' | null }>('/demo', { background: true }),
    staleTime: Infinity,
    retry: false,
  });
}

export function DemoBanner() {
  const info = useDemo().data;
  const demo = info?.demo ?? false;
  const shop = info?.shop ?? null;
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
        {shop === 'empty' ? ' · empty shop' : ''}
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

/**
 * "Reset demo data" (client 2027-01-01): the Owner chooses "Empty shop" or "Sample data", after a
 * clear warning that everything added in the demo is removed.
 */
function ResetDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [shop, setShop] = useState<'empty' | 'sample' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reset = async () => {
    if (!shop) return;
    setBusy(true);
    setError(null);
    try {
      await api('/demo/reset', { method: 'POST', body: { shop } });
      qc.clear();
      window.location.assign('/');
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Dialog title="Reset demo data" onClose={onClose}>
      <p className="alert alert--danger" style={{ marginTop: 0 }} data-testid="demo-reset-warning">
        Everything added in the demo is removed: products, stock, customers, sales, invoices,
        payments, purchases, deliveries and expenses, and settings go back to the start. Everyone is
        signed out. This cannot be undone.
      </p>
      <p className="strong" style={{ margin: 0 }}>
        Empty shop or sample data?
      </p>
      <div className="choice-group" role="group" aria-label="Start again with">
        <button
          type="button"
          className="choice"
          aria-pressed={shop === 'empty'}
          onClick={() => setShop('empty')}
        >
          Empty shop
        </button>
        <button
          type="button"
          className="choice"
          aria-pressed={shop === 'sample'}
          onClick={() => setShop('sample')}
        >
          Sample data
        </button>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        {shop === 'empty'
          ? 'No products, customers or sales: you add your own. Business details, logo, users, categories, tax, delivery people and terms are set up; invoices start at 786.'
          : shop === 'sample'
            ? 'The sample shop: products, customers, sales and purchases to try things with.'
            : 'Choose one to continue.'}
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
          className="btn btn--danger"
          disabled={busy || !shop}
          onClick={() => void reset()}
        >
          {busy
            ? 'Resetting… (about a minute)'
            : shop === 'empty'
              ? 'Remove everything — empty shop'
              : shop === 'sample'
                ? 'Remove everything — sample data'
                : 'Reset demo data'}
        </button>
      </div>
    </Dialog>
  );
}
