import { shopDate } from '@hcf/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../api/client';
import { usePublicSettings, type Me } from '../api/session';
import { PrintHeader } from '../layout/PrintHeader';
import { LoadState } from '../settings/common';
import { formatLongDate } from '../time';
import { STOCK_LISTS, useCategories, useLocations } from './api';
import { PinFields, pinBody, type PinValue } from './PinFields';
import { wholeNumber } from '../numbers';

// ── Stock count (docs/screens/StockCount.dc.html) ────────────────────────

interface Count {
  id: string;
  location: string;
  createdAt: string;
  createdBy: string;
  lines: {
    skuId: string;
    code: string;
    product: string;
    category: string;
    variant: string;
    piece: string | null;
    systemQty: number;
    countedQty: number;
  }[];
}

export function StockCountPage() {
  const locations = useLocations();
  const categories = useCategories();
  const [chosenLocation, setLocationId] = useState('');
  const locationId =
    chosenLocation || (locations.data?.find((l) => l.name === 'Showroom')?.id ?? '');
  const [picked, setPicked] = useState<string[]>([]);
  /** What was typed, by "count id|SKU id"; untouched lines show the saved count. */
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [pin, setPin] = useState<PinValue>({ approverId: '', pin: '' });
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const qc = useQueryClient();
  const timeZone = usePublicSettings().data?.timeZone;

  const count = useQuery({
    queryKey: ['inventory', 'count', locationId],
    queryFn: () => api<Count | { id: null }>(`/inventory/counts/current?locationId=${locationId}`),
    enabled: !!locationId,
  });
  const open = count.data && 'lines' in count.data ? count.data : null;
  const typed = (l: Count['lines'][number]) =>
    counted[`${open?.id}|${l.skuId}`] ?? String(l.countedQty);

  const refresh = () =>
    Promise.all(
      [...STOCK_LISTS, ['activity']].map((queryKey) => qc.invalidateQueries({ queryKey })),
    );
  const lines = () =>
    (open?.lines ?? []).map((l) => ({
      skuId: l.skuId,
      countedQty: /^\d+$/.test(typed(l)) ? Number(typed(l)) : l.countedQty,
    }));
  const differences = (open?.lines ?? []).filter((l) => {
    const c = typed(l);
    return /^\d+$/.test(c) && Number(c) !== l.systemQty;
  }).length;

  async function run(fn: () => Promise<unknown>, done: string) {
    setMessage(null);
    try {
      await fn();
      setMessage({ ok: true, text: done });
      await refresh();
    } catch (e) {
      setMessage({ ok: false, text: errorMessage(e) });
    }
  }
  const locationName = locations.data?.find((l) => l.id === locationId)?.name ?? '';

  return (
    <div className="stack-lg">
      <p className="no-print">
        <Link to="/inventory">← Inventory</Link>
      </p>
      <PrintHeader title={`Stock count — ${locationName}`} />
      <section className="card stack" aria-label="Stock count">
        <h2 className="card__title no-print">Stock count</h2>
        <p className="muted no-print">
          Count what is in the {locationName.toLowerCase() || 'location'}. Differences are saved
          after approval. While a count is open, the items in it cannot be sold, moved or adjusted
          there: approve or cancel it when you are done.
        </p>
        <div className="row no-print" role="group" aria-label="Location">
          {locations.data?.map((l) => (
            <button
              key={l.id}
              type="button"
              className={`btn btn--small${l.id === locationId ? ' btn--primary' : ''}`}
              aria-pressed={l.id === locationId}
              onClick={() => {
                setLocationId(l.id);
                setMessage(null);
              }}
            >
              {l.name}
            </button>
          ))}
        </div>
        {!count.data ? (
          <LoadState query={count} />
        ) : !open ? (
          <div className="stack no-print">
            <p className="strong">Which categories?</p>
            <div className="checks">
              {categories.data
                ?.filter((c) => c.isActive)
                .map((c) => (
                  <label key={c.id} className="checkbox">
                    <input
                      type="checkbox"
                      checked={picked.includes(c.id)}
                      onChange={(e) =>
                        setPicked(
                          e.target.checked ? [...picked, c.id] : picked.filter((x) => x !== c.id),
                        )
                      }
                    />
                    {c.name}
                  </label>
                ))}
            </div>
            <p className="muted small">None ticked = all categories.</p>
            <div>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() =>
                  void run(
                    () =>
                      api('/inventory/counts', {
                        method: 'POST',
                        body: { locationId, categoryIds: picked },
                      }),
                    'Count started.',
                  )
                }
              >
                Start count
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="muted small">
              Started {formatLongDate(new Date(open.createdAt), timeZone)} by {open.createdBy}.
            </p>
            <p className="alert alert--warn no-print" role="status" data-testid="count-locked">
              The {locationName || 'location'} is locked for these items until this count is
              approved or cancelled: no sales from it, no moves, no adjustments.
            </p>
            <div className="row no-print">
              <button type="button" className="btn" onClick={() => window.print()}>
                Print count sheet
              </button>
            </div>
            <div className="table-scroll">
              <table className="table" aria-label="Count">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>SKU</th>
                    <th className="num">System says</th>
                    <th className="num">Counted</th>
                    <th className="num">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {open.lines.map((l) => {
                    const c = typed(l);
                    const diff = /^\d+$/.test(c) ? Number(c) - l.systemQty : 0;
                    return (
                      <tr key={l.skuId}>
                        <td>
                          {l.product}
                          {l.piece ? ` · ${l.piece}` : ''} · {l.variant}
                          <br />
                          <span className="muted small">{l.category}</span>
                        </td>
                        <td>{l.code}</td>
                        <td className="num">{l.systemQty}</td>
                        <td className="num">
                          <input
                            aria-label={`Counted ${l.code}`}
                            className="input"
                            style={{ maxWidth: 90 }}
                            inputMode="numeric"
                            value={c}
                            onChange={(e) =>
                              setCounted({
                                ...counted,
                                [`${open.id}|${l.skuId}`]: wholeNumber(e.target.value),
                              })
                            }
                          />
                        </td>
                        <td className="num">
                          {diff === 0 ? '0' : diff > 0 ? `+${diff}` : `−${-diff}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="stack no-print">
              <p data-testid="count-differences">
                {differences} difference{differences === 1 ? '' : 's'} found. Approving will create
                stock adjustments with reason “Stock count {shopDate(new Date(), timeZone)}
                ”.
              </p>
              <PinFields value={pin} onChange={setPin} />
              {message && (
                <p
                  className={`alert ${message.ok ? 'alert--ok' : 'alert--danger'}`}
                  role={message.ok ? 'status' : 'alert'}
                >
                  {message.text}
                </p>
              )}
              <div className="row">
                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={() =>
                    void run(
                      () => api(`/inventory/counts/${open.id}/cancel`, { method: 'POST' }),
                      'Count cancelled.',
                    )
                  }
                >
                  Cancel count
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    void run(
                      () =>
                        api(`/inventory/counts/${open.id}`, {
                          method: 'PUT',
                          body: { lines: lines() },
                        }),
                      'Draft saved.',
                    )
                  }
                >
                  Save draft
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() =>
                    void run(
                      () =>
                        api(`/inventory/counts/${open.id}/approve`, {
                          method: 'POST',
                          body: { lines: lines(), ...pinBody(pin) },
                        }),
                      'Count approved. The differences are now stock adjustments.',
                    )
                  }
                >
                  Approve count (PIN)
                </button>
              </div>
            </div>
          </>
        )}
        {message && !open && (
          <p
            className={`alert ${message.ok ? 'alert--ok' : 'alert--danger'}`}
            role={message.ok ? 'status' : 'alert'}
          >
            {message.text}
          </p>
        )}
      </section>
    </div>
  );
}

// ── Import products (docs/screens/ImportProducts.dc.html) ────────────────

interface ImportReport {
  totalRows: number;
  ready: number;
  needFixing: number;
  duplicates: number;
  problems: { sheet: string; row: number; message: string }[];
  duplicateRows: { row: number; item: string; sku: string }[];
  newSuppliers: string[];
  newProducts: number;
  newColours: number;
  newSkus: number;
  openingUnits: number;
  notes: string[];
}

export function ImportPage({ me }: { me: Me }) {
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const isOwner = me.permissions.includes('SETTINGS_MANAGE');

  const send = (path: string, mode?: string) => {
    const data = new FormData();
    data.append('file', file as File);
    if (mode) data.append('mode', mode);
    return api<unknown>(path, { method: 'POST', body: data });
  };

  async function check(chosen: File) {
    setFile(chosen);
    setReport(null);
    setDone(null);
    setError(null);
    setBusy(true);
    try {
      const data = new FormData();
      data.append('file', chosen);
      setReport(await api<ImportReport>('/products/import/check', { method: 'POST', body: data }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function runImport(mode: 'all' | 'good-only') {
    setError(null);
    setBusy(true);
    try {
      const result = (await send('/products/import', mode)) as {
        imported: {
          products: number;
          colours: number;
          skus: number;
          openingUnits: number;
          suppliers: number;
        };
      };
      const i = result.imported;
      setDone(
        `Imported ${i.products} product${i.products === 1 ? '' : 's'}${i.colours ? ` and ${i.colours} new colour${i.colours === 1 ? '' : 's'}` : ''}: ${i.skus} SKUs, ${i.openingUnits} units of opening stock${i.suppliers ? `, ${i.suppliers} new supplier${i.suppliers === 1 ? '' : 's'}` : ''}. It is in the Activity log.`,
      );
      setReport(null);
      setFile(null);
      await Promise.all(
        [...STOCK_LISTS, ['activity'], ['suppliers']].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const clean = report !== null && report.problems.length === 0;
  const itemsWord = useMemo(() => {
    if (!report) return '';
    const n = report.newProducts + report.newColours;
    return `${n} product${n === 1 ? '' : 's'}`;
  }, [report]);

  return (
    <div className="stack-lg">
      <p>
        <Link to="/inventory">← Inventory</Link>
      </p>
      <section className="card stack" aria-label="Download the template">
        <h2 className="card__title">1. Download the template</h2>
        <p className="muted">
          One row per colour of each item (sets: per colour and piece). Columns: Product name, Sell
          as, Category, Supplier, Description, Colour / finish, Piece, Qty in set, Dimensions, Sell
          piece separately, SKU, Purchase cost, Selling price, Set price, Opening stock Showroom,
          Opening stock Warehouse, Low-stock alert, Details. The Instructions sheet explains each
          one.
        </p>
        <div>
          <a className="btn" href="/api/products/import/template" download="products-import.xlsx">
            Download Excel template
          </a>
        </div>
      </section>

      <section className="card stack" aria-label="Upload your file">
        <h2 className="card__title">2. Upload your file</h2>
        <div className="field">
          <label htmlFor="import-file">Excel file (.xlsx) or CSV, up to 5 MB and 5,000 rows</label>
          <input
            id="import-file"
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              if (chosen) void check(chosen);
              e.target.value = '';
            }}
          />
        </div>
        {file && (
          <p className="muted">
            {file.name}
            {report ? ` · ${report.totalRows} rows` : busy ? ' · checking…' : ''}
          </p>
        )}
        {error && (
          <p className="alert alert--danger" role="alert">
            {error}
          </p>
        )}
        {done && (
          <p className="alert alert--ok" role="status">
            {done}
          </p>
        )}
      </section>

      {report && (
        <section className="card stack" aria-label="Check before importing">
          <h2 className="card__title">3. Check before importing</h2>
          <div className="stats">
            <div className="card">
              <p className="stat__label muted">Ready</p>
              <p className="stat__value" data-testid="import-ready">
                {report.ready}
              </p>
              <p className="stat__note muted small">rows</p>
            </div>
            <div className="card">
              <p className="stat__label muted">Need fixing</p>
              <p className="stat__value" data-testid="import-need-fixing">
                {report.needFixing}
              </p>
              <p className="stat__note muted small">
                {report.problems.length ? 'See below' : 'None'}
              </p>
            </div>
            <div className="card">
              <p className="stat__label muted">Duplicates skipped</p>
              <p className="stat__value" data-testid="import-duplicates">
                {report.duplicates}
              </p>
              <p className="stat__note muted small">Already in the app</p>
            </div>
          </div>
          {report.problems.length > 0 && (
            <table className="table" aria-label="Problems">
              <thead>
                <tr>
                  <th className="num">Row</th>
                  <th>Problem</th>
                </tr>
              </thead>
              <tbody>
                {report.problems.map((p, i) => (
                  <tr key={i}>
                    <td className="num">
                      {p.row}
                      {p.sheet !== 'Products' && p.sheet !== 'CSV' ? ` (${p.sheet})` : ''}
                    </td>
                    <td>{p.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {report.duplicateRows.length > 0 && (
            <table className="table" aria-label="Skipped — already exists">
              <thead>
                <tr>
                  <th className="num">Row</th>
                  <th>Item</th>
                  <th>Skipped</th>
                </tr>
              </thead>
              <tbody>
                {report.duplicateRows.map((d) => (
                  <tr key={d.row}>
                    <td className="num">{d.row}</td>
                    <td>
                      {d.item} ({d.sku})
                    </td>
                    <td className="strong">already exists - price and stock NOT changed</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {report.ready > 0 && (
            <p className="muted">
              Will add {report.newProducts} new product{report.newProducts === 1 ? '' : 's'}
              {report.newColours
                ? ` and ${report.newColours} new colour${report.newColours === 1 ? '' : 's'} of existing products`
                : ''}
              : {report.newSkus} SKUs with {report.openingUnits} units of opening stock.
              {report.newSuppliers.length
                ? ` New suppliers: ${report.newSuppliers.join(', ')}.`
                : ''}
            </p>
          )}
          {report.notes.map((n) => (
            <p key={n} className="muted small">
              {n}
            </p>
          ))}
          {!clean && (
            <p className="alert alert--danger" role="alert">
              Nothing is imported until every row is fixed.
              {isOwner
                ? ' You can also import the good rows only; the rows above are then skipped.'
                : ' Fix the file and upload it again, or ask the Owner.'}
            </p>
          )}
          <div className="row">
            <button
              type="button"
              className="btn"
              onClick={() => {
                setReport(null);
                setFile(null);
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={!clean || report.ready === 0 || busy}
              onClick={() => void runImport('all')}
            >
              Import {itemsWord}
            </button>
            {!clean && isOwner && report.ready > 0 && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void runImport('good-only')}
              >
                Import the good rows only
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
