import { formatMoney } from '@hcf/core';
import { useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import { api, downloadFile, errorMessage } from '../api/client';
import type { Me } from '../api/session';
import { ListTable } from '../components/ListTable';
import { PrintHeader } from '../layout/PrintHeader';
import { LoadState } from '../settings/common';
import { useRestock, type RestockLine } from './api';
import { InventoryTabs } from './InventoryPage';
import { wholeNumber } from '../numbers';

const REASON: Record<RestockLine['reasons'][number], { label: string; pill: string }> = {
  out: { label: 'Out', pill: 'pill--danger' },
  low: { label: 'Low', pill: 'pill--warn' },
  'blocks-set': { label: 'Blocks set', pill: 'pill--warn' },
};

const dash = (n: number) => (n === 0 ? '—' : String(n));
const whole = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : 0);

/**
 * Inventory → Re-stock: what to order, grouped by supplier (calculations.md §15). The order quantity
 * starts at the suggestion and can be changed here before printing or exporting.
 */
export function RestockPage({ me }: { me: Me }) {
  const list = useRestock();
  const seeCost = me.permissions.includes('SEE_COST_PROFIT');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [exportError, setExportError] = useState<string | null>(null);
  const [made, setMade] = useState<
    { id: string; label: string; supplier: string; lines: number }[]
  >([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const canOrder = me.permissions.includes('PURCHASING');

  /** One draft purchase order per supplier, with the quantities as they are on screen. */
  const createOrders = async () => {
    setExportError(null);
    const quantities: Record<string, number> = {};
    for (const [skuId, v] of Object.entries(qty)) quantities[skuId] = whole(v);
    setBusy(true);
    try {
      const r = await api<{
        created: { id: string; label: string; supplier: string; lines: number }[];
        skipped: string[];
      }>('/purchasing/orders/from-restock', { method: 'POST', body: { quantities } });
      setMade(r.created);
      setSkipped(r.skipped);
      setQty({});
      await qc.invalidateQueries({ queryKey: ['inventory'] });
      await qc.invalidateQueries({ queryKey: ['purchasing'] });
    } catch (e) {
      setExportError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const r = list.data;
  const columns = 10 + (seeCost ? 1 : 0);
  const quantityOf = (l: RestockLine) => qty[l.skuId] ?? String(l.suggested);
  const changed = Object.keys(qty).length > 0;

  const exportExcel = async () => {
    setExportError(null);
    const quantities: Record<string, number> = {};
    for (const [skuId, v] of Object.entries(qty)) quantities[skuId] = whole(v);
    try {
      await downloadFile('/inventory/restock.xlsx', { quantities }, 're-stock.xlsx');
    } catch (e) {
      setExportError(errorMessage(e));
    }
  };

  return (
    <div className="stack-lg">
      <InventoryTabs me={me} />
      <PrintHeader title="Re-stock list" />
      <div className="row no-print">
        <p className="muted" style={{ margin: 0, flex: 1 }}>
          Everything that is out, at or below its low-stock alert, or keeping a set from being sold.
        </p>
        {changed && (
          <button type="button" className="btn" onClick={() => setQty({})}>
            Back to suggested
          </button>
        )}
        <button type="button" className="btn" onClick={() => window.print()}>
          Print / PDF
        </button>
        <button type="button" className="btn" onClick={() => void exportExcel()}>
          Export Excel
        </button>
        {canOrder && (
          <button
            type="button"
            className="btn btn--primary"
            data-testid="restock-create-orders"
            disabled={busy || !r || r.count === 0}
            onClick={() => void createOrders()}
          >
            Create purchase orders
          </button>
        )}
      </div>
      {made.length > 0 && (
        <div className="alert alert--ok no-print" role="status" data-testid="restock-orders">
          Draft purchase order{made.length === 1 ? '' : 's'} made:{' '}
          {made.map((m, k) => (
            <span key={m.id}>
              {k > 0 ? ', ' : ''}
              <Link to={`/purchases/orders/${m.id}`}>{m.label}</Link> ({m.supplier}, {m.lines} item
              {m.lines === 1 ? '' : 's'})
            </span>
          ))}
          . Check them, then mark them as sent.
          {skipped.length > 0 &&
            ` Not ordered (no supplier on the product): ${skipped.join(', ')}.`}
        </div>
      )}
      {exportError && (
        <p className="alert alert--danger" role="alert">
          {exportError}
        </p>
      )}
      <section className="card card--list">
        {!r ? (
          <LoadState query={list} />
        ) : (
          <ListTable
            label="Re-stock"
            className="table--inventory table--restock"
            count={r.count}
            head={
              <tr>
                <th>Item</th>
                <th>SKU</th>
                <th className="num">Showroom</th>
                <th className="num">Warehouse</th>
                <th className="num">Available</th>
                <th className="num">Re-stock to</th>
                <th className="num">Sold (30 days)</th>
                <th className="num">On order</th>
                <th className="num">Order qty</th>
                {seeCost && <th className="num">Last purchase cost</th>}
                <th className="col-narrow">Status</th>
              </tr>
            }
          >
            {r.count === 0 && (
              <tr>
                <td colSpan={columns} className="muted">
                  Nothing needs re-stocking.
                </td>
              </tr>
            )}
            {r.groups.map((g) => (
              <Fragment key={g.supplier ?? '—'}>
                <tr className="list-group">
                  <td colSpan={columns}>
                    {g.supplier ?? 'No supplier'}
                    <span className="muted small">
                      {' '}
                      · {g.lines.length} item{g.lines.length === 1 ? '' : 's'}
                    </span>
                  </td>
                </tr>
                {g.lines.map((l) => {
                  const item = [l.product, l.piece].filter(Boolean).join(' · ');
                  return (
                    <tr key={l.skuId}>
                      <td
                        className="col-product"
                        title={[`${item} · ${l.variant}`, ...l.blocked].join('\n')}
                      >
                        <span className="strong">{item}</span>
                        {l.blocked.length > 0 ? (
                          <span className="cell-sub cell-sub--alert">{l.blocked.join(' · ')}</span>
                        ) : (
                          <span className="cell-sub">{l.variant}</span>
                        )}
                      </td>
                      <td>{l.code}</td>
                      <td className="num">{l.showroom}</td>
                      <td className="num">{l.warehouse}</td>
                      <td className="num">{l.available}</td>
                      <td
                        className="num"
                        title={
                          l.restockLevel > 0
                            ? undefined
                            : `Not set: suggests one more than the low-stock alert (${l.lowStockLevel})`
                        }
                      >
                        {dash(l.restockLevel)}
                      </td>
                      <td className="num">{l.soldLast30Days}</td>
                      <td className="num" data-testid={`restock-on-order-${l.code}`}>
                        {dash(l.onOrder)}
                      </td>
                      <td className="num">
                        <input
                          className="input qty-input"
                          inputMode="numeric"
                          aria-label={`Order qty ${item} ${l.variant}`}
                          value={quantityOf(l)}
                          onChange={(e) =>
                            setQty({ ...qty, [l.skuId]: wholeNumber(e.target.value) })
                          }
                        />
                      </td>
                      {seeCost && (
                        <td className="num">{l.lastCost ? formatMoney(l.lastCost) : ''}</td>
                      )}
                      <td className="col-narrow">
                        <span className="pills">
                          {l.reasons
                            .filter((x) => x !== 'blocks-set' || l.reasons.length === 1)
                            .map((x) => (
                              <span key={x} className={`pill ${REASON[x].pill}`}>
                                {REASON[x].label}
                              </span>
                            ))}
                          {l.damaged > 0 && (
                            <span className="pill pill--muted">{l.damaged} damaged</span>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </ListTable>
        )}
        <p className="muted small">
          Showroom and Warehouse count every unit there, damaged ones too; Available is what can be
          sold. Order qty = Re-stock to − available − on order (when Re-stock to is not set: one
          more than the low-stock alert). For a set only the pieces that are missing are listed. On
          order = ordered on purchase orders (drafts too) and not received yet. Create purchase
          orders makes one draft order per supplier with these order quantities.
          {seeCost ? ' Last purchase cost is visible to the Owner only.' : ''}
        </p>
      </section>
    </div>
  );
}
