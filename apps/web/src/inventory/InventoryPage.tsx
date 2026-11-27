import { formatMoney } from '@hcf/core';
import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import type { Me } from '../api/session';
import { LoadState } from '../settings/common';
import { useInventory, type Filter, type InventoryRow, type StockState } from './api';

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'low', label: 'Low stock' },
  { value: 'out', label: 'Out of stock' },
  { value: 'damaged', label: 'Damaged' },
  { value: 'inactive', label: 'Inactive' },
];

export function StatePill({ state }: { state: StockState }) {
  if (state === 'out') return <span className="pill pill--danger">Out</span>;
  if (state === 'low') return <span className="pill pill--warn">Low</span>;
  return null;
}

/** Products & Stock (docs/screens/Products.dc.html). */
export function InventoryPage({ me }: { me: Me }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<string | null>(null);
  const list = useInventory(search.trim(), filter);
  const can = (p: Me['permissions'][number]) => me.permissions.includes(p);
  const seeCost = can('SEE_COST_PROFIT');
  const summary = list.data?.summary;

  return (
    <div className="stack-lg">
      <div className="row">
        <input
          className="input"
          type="search"
          aria-label="Search product, SKU or color"
          placeholder="Search product, SKU or color"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {can('STOCK_MANAGE') && (
          <>
            <Link className="btn" to="/inventory/adjust">
              Stock adjustment
            </Link>
            <Link className="btn" to="/inventory/count">
              Stock count
            </Link>
          </>
        )}
        {can('PRODUCTS_MANAGE') && (
          <>
            <Link className="btn" to="/inventory/import">
              Import from Excel
            </Link>
            <Link className="btn" to="/inventory/new/single">
              Add single item
            </Link>
            <Link className="btn btn--primary" to="/inventory/new/set">
              Add set
            </Link>
          </>
        )}
      </div>

      <div className="stats">
        <div className="card">
          <p className="stat__label muted">Products / variants</p>
          <p className="stat__value">
            {summary ? `${summary.products} / ${summary.variants}` : '…'}
          </p>
        </div>
        {seeCost && (
          <div className="card">
            <p className="stat__label muted">Stock value (at cost)</p>
            <p className="stat__value">
              {summary?.stockValue ? formatMoney(summary.stockValue) : '…'}
            </p>
            <p className="stat__note muted small">Owner only</p>
          </div>
        )}
        <div className="card">
          <p className="stat__label muted">Low stock</p>
          <p className="stat__value">{summary?.lowStock ?? '…'}</p>
          <p className="stat__note muted small">Below minimum level</p>
        </div>
        <div className="card">
          <p className="stat__label muted">Damaged (not for sale)</p>
          <p className="stat__value">{summary?.damaged ?? '…'}</p>
          {can('STOCK_MANAGE') ? (
            <Link className="stat__note small" to="/inventory/damaged">
              Owner decision needed
            </Link>
          ) : (
            <p className="stat__note muted small">Owner decision needed</p>
          )}
        </div>
      </div>

      <section className="card">
        <div className="row filters" role="group" aria-label="Show">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              className={`btn btn--small${filter === f.value ? ' btn--primary' : ''}`}
              aria-pressed={filter === f.value}
              onClick={() => setFilter(f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
        {!list.data ? (
          <LoadState query={list} />
        ) : (
          <div className="table-scroll">
            <table className="table table--inventory" aria-label="Products">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>SKU</th>
                  {seeCost && <th className="num">Purchase cost</th>}
                  <th className="num">Selling price</th>
                  <th className="num">Showroom</th>
                  <th className="num">Warehouse</th>
                  <th className="num">Reserved</th>
                  <th className="num">Available</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.data.rows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="muted">
                      No products match.
                    </td>
                  </tr>
                )}
                {list.data.rows.map((row) => (
                  <ProductRows
                    key={`${row.productId}|${row.variantId}`}
                    row={row}
                    seeCost={seeCost}
                    canEdit={can('PRODUCTS_MANAGE')}
                    open={open === `${row.productId}|${row.variantId}`}
                    onToggle={() =>
                      setOpen((o) =>
                        o === `${row.productId}|${row.variantId}`
                          ? null
                          : `${row.productId}|${row.variantId}`,
                      )
                    }
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">
          Available = Showroom + Warehouse − Reserved. Sets are counted from their pieces: a set is
          available only when every piece is in stock.
          {seeCost ? ' Purchase cost is visible to the Owner only.' : ''}
        </p>
      </section>
    </div>
  );
}

function ProductRows({
  row,
  seeCost,
  canEdit,
  open,
  onToggle,
}: {
  row: InventoryRow;
  seeCost: boolean;
  canEdit: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const isSet = row.sellAs === 'SET';
  const single = row.skus[0];
  const sets = (n: number) => (isSet ? `${n} set${n === 1 ? '' : 's'}` : String(n));
  return (
    <Fragment>
      <tr className={row.active ? undefined : 'muted'}>
        <td>
          <span className="strong">{row.product}</span>
          <br />
          <span className="muted small">
            {row.variant}
            {row.contents ? ` · ${row.contents}` : ''}
            {row.active ? '' : ' · inactive'}
          </span>
        </td>
        <td className="nowrap">
          {isSet ? (
            <button type="button" className="link-button" aria-expanded={open} onClick={onToggle}>
              {open ? 'Hide pieces' : `${row.skus.length} pieces`}
            </button>
          ) : (
            single && <Link to={`/inventory/skus/${single.skuId}`}>{single.code}</Link>
          )}
        </td>
        {seeCost && <td className="num">{row.cost ? formatMoney(row.cost) : ''}</td>}
        <td className="num nowrap">
          {row.priceFrom ? 'from ' : ''}
          {formatMoney(row.price)}
        </td>
        <td className="num">{sets(row.showroom)}</td>
        <td className="num">{sets(row.warehouse)}</td>
        <td className="num">{row.reserved}</td>
        <td className="num nowrap">
          {isSet && row.setSizes.length > 1 ? (
            row.setSizes.map((size) => (
              <span key={size.id} className="block small">
                {size.available} × {size.name}
              </span>
            ))
          ) : (
            <>{sets(row.available)} </>
          )}
          <StatePill state={row.state} />
          {row.damaged > 0 && <span className="pill pill--muted">{row.damaged} damaged</span>}
        </td>
        <td>
          {canEdit && (
            <Link className="btn btn--small" to={`/inventory/products/${row.productId}`}>
              Edit
            </Link>
          )}
        </td>
      </tr>
      {open &&
        row.skus.map((s) => (
          <tr key={s.skuId} className="small">
            <td style={{ paddingLeft: 28 }}>{s.piece}</td>
            <td>
              <Link to={`/inventory/skus/${s.skuId}`}>{s.code}</Link>
            </td>
            {seeCost && <td className="num">{s.cost ? formatMoney(s.cost) : ''}</td>}
            <td className="num">{formatMoney(s.price)}</td>
            <td className="num">{s.showroom}</td>
            <td className="num">{s.warehouse}</td>
            <td className="num">{s.reserved}</td>
            <td className="num">
              {s.available} <StatePill state={s.state} />
            </td>
            <td />
          </tr>
        ))}
    </Fragment>
  );
}
