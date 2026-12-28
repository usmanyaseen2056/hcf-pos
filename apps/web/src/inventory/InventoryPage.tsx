import { formatMoney } from '@hcf/core';
import { Fragment, useState } from 'react';
import { Link, NavLink } from 'react-router';
import type { Me } from '../api/session';
import { ListTable } from '../components/ListTable';
import { LoadState } from '../settings/common';
import {
  useInventory,
  useInventorySummary,
  type Filter,
  type InventoryRow,
  type StockState,
} from './api';

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'low', label: 'Low stock' },
  { value: 'out', label: 'Out of stock' },
  { value: 'damaged', label: 'Damaged' },
  { value: 'inactive', label: 'Inactive' },
];

/** Client 2026-12-28: what a set charges when pieces are left out, at a glance. */
export function PieceRuleBadge({ rule }: { rule: 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES' }) {
  return rule === 'KEEP_SET_DISCOUNT' ? (
    <span className="pill pill--warn" data-testid="piece-rule">
      Pieces: set discount
    </span>
  ) : (
    <span className="pill pill--muted" data-testid="piece-rule">
      Pieces: own price
    </span>
  );
}

export function StatePill({ state }: { state: StockState }) {
  if (state === 'out') return <span className="pill pill--danger">Out</span>;
  if (state === 'low') return <span className="pill pill--warn">Low</span>;
  return null;
}

/** Products & stock | Re-stock. The Re-stock tab needs STOCK_MANAGE (the API refuses the rest). */
export function InventoryTabs({ me }: { me: Me }) {
  if (!me.permissions.includes('STOCK_MANAGE')) return null;
  return (
    <nav className="tabs no-print" aria-label="Inventory sections">
      <NavLink end to="/inventory" className="tabs__tab">
        Products &amp; stock
      </NavLink>
      <NavLink to="/inventory/restock" className="tabs__tab">
        Re-stock
      </NavLink>
    </nav>
  );
}

/** The product photo, or a plain placeholder when there is none yet. */
export function Thumb({ productId, hasPhoto }: { productId: string; hasPhoto: boolean }) {
  if (hasPhoto)
    return <img className="thumb" src={`/api/products/${productId}/photo`} alt="" loading="lazy" />;
  return (
    <span className="thumb thumb--empty" aria-hidden="true">
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      >
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <circle cx="9" cy="10" r="1.8" />
        <path d="M21 16l-5-5-8 8" />
      </svg>
    </span>
  );
}

/** "—" for nothing, so a 0 does not catch the eye. */
const dash = (n: number) => (n === 0 ? '—' : String(n));

/** Products & Stock (docs/screens/Products.dc.html). */
export function InventoryPage({ me }: { me: Me }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  // Sets opened or closed by hand; a set listed because of a piece starts open (openPieces).
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const list = useInventory(search.trim(), filter);
  const can = (p: Me['permissions'][number]) => me.permissions.includes(p);
  const seeCost = can('SEE_COST_PROFIT');
  const canEdit = can('PRODUCTS_MANAGE');
  const summary = useInventorySummary().data;
  const columns = 9 + (seeCost ? 1 : 0) + (canEdit ? 1 : 0);

  return (
    <div className="stack-lg">
      <InventoryTabs me={me} />
      <div className="row">
        <input
          className="input"
          type="search"
          aria-label="Search product, SKU or color"
          data-testid="inventory-search"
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
        {canEdit && (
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
          <p className="stat__note muted small">
            At or below the alert level
            {summary ? ` · ${summary.outOfStock} out of stock` : ''}
          </p>
        </div>
        <div className="card">
          <p className="stat__label muted">Damaged (not for sale)</p>
          <p className="stat__value">{summary?.damaged ?? '…'}</p>
          {summary && summary.damagedUndecided === 0 ? (
            <p className="stat__note muted small">No decision needed</p>
          ) : can('STOCK_MANAGE') ? (
            <Link className="stat__note small" to="/inventory/damaged">
              {summary
                ? `${summary.damagedUndecided} need an Owner decision`
                : 'Owner decision needed'}
            </Link>
          ) : (
            <p className="stat__note muted small">
              {summary
                ? `${summary.damagedUndecided} need an Owner decision`
                : 'Owner decision needed'}
            </p>
          )}
        </div>
      </div>

      <section className="card card--list">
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
          <ListTable
            label="Products"
            className="table--inventory"
            count={list.data.rows.length}
            head={
              <tr>
                <th className="col-thumb">
                  <span className="visually-hidden">Photo</span>
                </th>
                <th>Product</th>
                <th>SKU</th>
                {seeCost && <th className="num">Purchase cost</th>}
                <th className="num">Selling price</th>
                <th className="num">Showroom</th>
                <th className="num">Warehouse</th>
                <th className="num col-narrow">Reserved</th>
                <th className="num">Available</th>
                <th className="col-narrow">Status</th>
                {canEdit && (
                  <th className="col-narrow">
                    <span className="visually-hidden">Edit</span>
                  </th>
                )}
              </tr>
            }
          >
            {list.data.rows.length === 0 && (
              <tr>
                <td colSpan={columns} className="muted">
                  No products match.
                </td>
              </tr>
            )}
            {list.data.rows.map((row) => {
              const key = `${row.productId}|${row.variantId}`;
              return (
                <ProductRows
                  key={key}
                  row={row}
                  seeCost={seeCost}
                  canEdit={canEdit}
                  open={!!row.openPieces !== toggled.has(key)}
                  onToggle={() =>
                    setToggled((t) => {
                      const next = new Set(t);
                      if (!next.delete(key)) next.add(key);
                      return next;
                    })
                  }
                />
              );
            })}
          </ListTable>
        )}
        {list.data?.limited && (
          <p className="small" role="status" data-testid="inventory-limited">
            Only the first 1,000 products (A–Z) are listed. Search by name, SKU or colour to find
            the others.
          </p>
        )}
        <p className="muted small">
          Showroom and Warehouse count every unit there, damaged ones too. Available = Showroom +
          Warehouse − Damaged − Reserved: damaged units are never for sale. A set is counted from
          its pieces wherever they are: open it with the arrow to see each piece, its locations and
          what is reserved. Pieces made in “Add set” are listed only under their set; a product with
          “Also sell on its own” ticked has its own row too, from the same stock.
          {seeCost ? ' Purchase cost is visible to the Owner only.' : ''}
        </p>
      </section>
    </div>
  );
}

export function ProductRows({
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
  const sets = (n: number) => `${n} set${n === 1 ? '' : 's'}`;
  const editTo = isSet
    ? `/inventory/sets/${row.productId}`
    : `/inventory/products/${row.productId}`;
  return (
    <Fragment>
      <tr className={row.active ? undefined : 'muted'}>
        <td className="col-thumb">
          <Thumb productId={row.productId} hasPhoto={row.hasPhoto} />
        </td>
        <td className="col-product" title={`${row.product} · ${row.variant}`}>
          {isSet && (
            <button
              type="button"
              className="expand-toggle"
              aria-expanded={open}
              aria-label={`${open ? 'Hide' : 'Show'} pieces of ${row.product} · ${row.variant}`}
              onClick={onToggle}
            >
              {open ? '▾' : '▸'}
            </button>
          )}
          <span className="strong">{row.product}</span>
          {isSet && row.allowPieceRemoval && (
            <>
              {' '}
              <PieceRuleBadge rule={row.pieceRemovalRule} />
            </>
          )}
          <span className="cell-sub">
            {row.variant}
            {row.contents ? ` · ${row.contents}` : ''}
            {row.active ? '' : ' · inactive'}
          </span>
        </td>
        <td>
          {isSet ? (
            <button type="button" className="toggle-button" aria-expanded={open} onClick={onToggle}>
              {open ? 'Hide pieces' : `${row.pieces.length} pieces`}
            </button>
          ) : (
            single?.code
          )}
        </td>
        {seeCost && (
          <td
            className="num"
            data-testid={!isSet && single ? `inventory-cost-${single.code}` : undefined}
          >
            {row.cost ? formatMoney(row.cost) : ''}
          </td>
        )}
        <td className="num">
          {formatMoney(row.price)}
          {row.piecesNow && (
            // The items' prices changed after the set was saved: the set price did not.
            <span className="cell-sub" data-testid="pieces-now">
              Pieces now add up to {formatMoney(row.piecesNow)}; set price is still{' '}
              {formatMoney(row.price)}
            </span>
          )}
        </td>
        {/* Units there, damaged ones included. A set's pieces may be in different places, so
            sets are counted only in Available; the pieces per location are under "pieces". */}
        <td
          className="num"
          data-testid={!isSet && single ? `inventory-showroom-${single.code}` : undefined}
        >
          {isSet ? '—' : single ? single.showroom + single.showroomDamaged : ''}
        </td>
        <td
          className="num"
          data-testid={!isSet && single ? `inventory-warehouse-${single.code}` : undefined}
        >
          {isSet ? '—' : single ? single.warehouse + single.warehouseDamaged : ''}
        </td>
        <td className="num col-narrow">{dash(row.reserved)}</td>
        <td className="num">{isSet ? sets(row.available) : row.available}</td>
        <td className="col-narrow">
          <span className="pills">
            <StatePill state={row.state} />
            {row.damaged > 0 && <span className="pill pill--muted">{row.damaged} damaged</span>}
          </span>
        </td>
        {canEdit && (
          <td className="col-narrow">
            <Link className="btn btn--small" to={editTo}>
              Edit
            </Link>
          </td>
        )}
      </tr>
      {open &&
        row.pieces.map((s) => {
          // A piece sold only in this set has no row of its own: its numbers are found here.
          const id = (what: string) => (s.onlyInSet ? `inventory-${what}-${s.code}` : undefined);
          return (
            <tr
              key={s.setItemId}
              className={`small set-piece-row${s.isActive ? '' : ' muted'}`}
              data-testid={`set-piece-${s.code}`}
            >
              <td className="col-thumb" />
              <td className="col-product set-piece-name">
                <span aria-hidden="true">↳ </span>
                {s.quantity > 1 ? `${s.quantity} × ` : ''}
                {s.name} · {s.variant}
                {s.onlyInSet ? '' : <span className="cell-sub">Also sold on its own</span>}
              </td>
              <td>{s.code}</td>
              {seeCost && (
                <td className="num" data-testid={id('cost')}>
                  {s.cost ? formatMoney(s.cost) : ''}
                </td>
              )}
              <td className="num">{formatMoney(s.priceInSet)}</td>
              <td className="num" data-testid={id('showroom')}>
                {s.showroom + s.showroomDamaged}
              </td>
              <td className="num" data-testid={id('warehouse')}>
                {s.warehouse + s.warehouseDamaged}
              </td>
              <td className="num col-narrow">{dash(s.reserved)}</td>
              <td className="num">{s.available}</td>
              <td className="col-narrow">
                <span className="pills">
                  <StatePill state={s.state} />
                  {s.damaged > 0 && <span className="pill pill--muted">{s.damaged} damaged</span>}
                </span>
              </td>
              {canEdit && (
                <td className="col-narrow">
                  <Link
                    className="btn btn--small"
                    to={`/inventory/products/${s.itemId}`}
                    aria-label={`Edit ${s.name}`}
                  >
                    Edit
                  </Link>
                </td>
              )}
            </tr>
          );
        })}
    </Fragment>
  );
}
