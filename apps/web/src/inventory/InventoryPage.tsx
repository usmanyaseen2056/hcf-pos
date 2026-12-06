import { formatMoney } from '@hcf/core';
import { Fragment, useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router';
import type { Me } from '../api/session';
import { ListTable } from '../components/ListTable';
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
  const [open, setOpen] = useState<string | null>(null);
  const list = useInventory(search.trim(), filter);
  const can = (p: Me['permissions'][number]) => me.permissions.includes(p);
  const seeCost = can('SEE_COST_PROFIT');
  const canEdit = can('PRODUCTS_MANAGE');
  const summary = list.data?.summary;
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
                  open={open === key}
                  onToggle={() => setOpen((o) => (o === key ? null : key))}
                />
              );
            })}
          </ListTable>
        )}
        <p className="muted small">
          Showroom and Warehouse count every unit there, damaged ones too. Available = Showroom +
          Warehouse − Damaged − Reserved: damaged units are never for sale. A set is counted from
          its pieces wherever they are (open “pieces” to see each location); several set sizes are
          alternatives (“or”), in the order named under the product.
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
  const sets = (n: number) => `${n} set${n === 1 ? '' : 's'}`;
  const manySizes = isSet && row.setSizes.length > 1;
  /** Several set sizes: one value per size, in the same order everywhere, joined by "or". */
  const perSize = (value: (size: InventoryRow['setSizes'][number]) => ReactNode) =>
    row.setSizes.map((size, i) => (
      <Fragment key={size.id}>
        {i > 0 && <span className="muted"> or </span>}
        {value(size)}
      </Fragment>
    ));
  const sizeNames = row.setSizes.map((s) => s.name).join(' / ');
  return (
    <Fragment>
      <tr className={row.active ? undefined : 'muted'}>
        <td className="col-thumb">
          <Thumb productId={row.productId} hasPhoto={row.hasPhoto} />
        </td>
        <td className="col-product" title={`${row.product} · ${row.variant}`}>
          <span className="strong">{row.product}</span>
          <span className="cell-sub">
            {row.variant}
            {/* Several set sizes: their names here, in the order of the "or" values on the right. */}
            {manySizes
              ? ` · ${row.setSizes.map((s) => s.name).join(' or ')}`
              : row.contents
                ? ` · ${row.contents}`
                : ''}
            {row.active ? '' : ' · inactive'}
          </span>
        </td>
        <td>
          {isSet ? (
            <button type="button" className="toggle-button" aria-expanded={open} onClick={onToggle}>
              {open ? 'Hide pieces' : `${row.skus.length} pieces`}
            </button>
          ) : (
            single?.code
          )}
        </td>
        {seeCost && (
          <td
            className={`num${manySizes ? ' per-size' : ''}`}
            title={manySizes ? sizeNames : undefined}
            data-testid={!isSet && single ? `inventory-cost-${single.code}` : undefined}
          >
            {manySizes
              ? perSize((size) => (size.cost ? formatMoney(size.cost) : ''))
              : row.cost
                ? formatMoney(row.cost)
                : ''}
          </td>
        )}
        <td
          className={`num${manySizes ? ' per-size' : ''}`}
          title={manySizes ? sizeNames : undefined}
        >
          {manySizes ? perSize((size) => formatMoney(size.price)) : formatMoney(row.price)}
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
        <td
          className={`num${manySizes ? ' per-size' : ''}`}
          title={manySizes ? sizeNames : undefined}
        >
          {manySizes
            ? perSize((size) => <span title={size.name}>{size.available}</span>)
            : isSet
              ? sets(row.available)
              : row.available}
        </td>
        <td className="col-narrow">
          <span className="pills">
            <StatePill state={row.state} />
            {row.damaged > 0 && <span className="pill pill--muted">{row.damaged} damaged</span>}
          </span>
        </td>
        {canEdit && (
          <td className="col-narrow">
            <Link className="btn btn--small" to={`/inventory/products/${row.productId}`}>
              Edit
            </Link>
          </td>
        )}
      </tr>
      {open &&
        row.skus.map((s) => (
          <tr key={s.skuId} className="small">
            <td className="col-thumb" />
            <td className="col-product" style={{ paddingLeft: 24 }}>
              {s.piece}
            </td>
            <td>{s.code}</td>
            {seeCost && <td className="num">{s.cost ? formatMoney(s.cost) : ''}</td>}
            <td className="num">{formatMoney(s.price)}</td>
            <td className="num">{s.showroom + s.showroomDamaged}</td>
            <td className="num">{s.warehouse + s.warehouseDamaged}</td>
            <td className="num col-narrow">{dash(s.reserved)}</td>
            <td className="num">{s.available}</td>
            <td className="col-narrow">
              <span className="pills">
                <StatePill state={s.state} />
                {s.damaged > 0 && <span className="pill pill--muted">{s.damaged} damaged</span>}
              </span>
            </td>
            {canEdit && <td className="col-narrow" />}
          </tr>
        ))}
    </Fragment>
  );
}
