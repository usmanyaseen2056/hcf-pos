import { shopDateTime } from '@hcf/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api/client';
import { usePublicSettings } from '../api/session';
import { ListTable } from '../components/ListTable';

/** Entries per page, as the API sends them. */
const PAGE_SIZE = 50;

interface Entry {
  id: string;
  at: string;
  action: string;
  details: unknown;
  entityType: string | null;
  entityId: string | null;
  user: string | null;
  workstation: string | null;
}

const ACTION_LABEL: Record<string, string> = {
  SIGN_IN: 'Sign in',
  SIGN_OUT: 'Sign out',
  SIGN_IN_FAILED: 'Failed sign-in',
  UNLOCK_FAILED: 'Failed unlock',
  SCREEN_UNLOCKED: 'Screen unlocked',
  ACCOUNT_LOCKED: 'Account locked',
  ACCOUNT_UNLOCKED: 'Account unlocked',
  PASSWORD_CHANGED: 'Password changed',
  PASSWORD_RESET: 'Password reset',
  USER_CREATED: 'User added',
  USER_UPDATED: 'User changed',
  USER_DEACTIVATED: 'User made inactive',
  USER_ACTIVATED: 'User made active',
  PIN_SET: 'PIN set',
  PERMISSIONS_CHANGED: 'Permissions',
  SETTINGS_CHANGED: 'Settings',
  TAX_RATE_ADDED: 'Tax rate',
  DELIVERY_PERSON_ADDED: 'Delivery person added',
  SUPPLIER_FILE_ADDED: 'Supplier file added',
  SUPPLIER_FILE_DEACTIVATED: 'Supplier file deactivated',
  SUPPLIER_FILE_REACTIVATED: 'Supplier file shown again',
  DELIVERY_PERSON_UPDATED: 'Delivery person changed',
  PRODUCT_CREATED: 'Product added',
  PRODUCT_UPDATED: 'Product changed',
  PRODUCTS_IMPORTED: 'Products imported',
  STOCK_TRANSFERRED: 'Stock transfer',
  STOCK_ADJUSTED: 'Stock adjustment',
  DAMAGE_DECIDED: 'Damaged stock decision',
  STOCK_COUNT_STARTED: 'Stock count started',
  STOCK_COUNT_APPROVED: 'Stock count approved',
  STOCK_COUNT_CANCELLED: 'Stock count cancelled',
  CUSTOMER_CREATED: 'Customer added',
  CUSTOMER_UPDATED: 'Customer changed',
  SALE_CREATED: 'Sale (invoice issued)',
  PAYMENT_RECEIVED: 'Payment received',
  PAYMENT_CONFIRMED: 'e-Transfer confirmed',
  PAYMENT_VOIDED: 'e-Transfer not received',
  ORDER_CANCELLED: 'Order cancelled',
  PIECES_CANCELLED: 'Some pieces cancelled',
  ORDER_EDITED: 'Invoice edited',
  ESTIMATE_CREATED: 'Estimate',
  ESTIMATE_STATUS: 'Estimate status',
  ESTIMATE_CONVERTED: 'Estimate → invoice',
  FINANCE_COMPANY_ADDED: 'Finance company added',
  FINANCE_COMPANY_CHANGED: 'Finance company changed',
  FINANCE_RECEIVED: 'Finance money received',
  FINANCE_RETURN_ALLOWED: 'Finance sale — Owner allowed store credit',
  QUOTATION_CREATED: 'Quotation',
  QUOTATION_STATUS: 'Quotation status',
  QUOTATION_CONVERTED: 'Quotation → invoice',
  QUOTATIONS_EXPIRED: 'Estimates expired',
  DELIVERY_SCHEDULED: 'Delivery scheduled',
  PICKUP_SCHEDULED: 'Pickup scheduled',
  DELIVERY_UPDATED: 'Delivery changed',
  DELIVERED: 'Delivered',
  PICKED_UP: 'Picked up',
  EMAIL_QUEUED: 'Email queued',
  RETURN_RECORDED: 'Return',
  EXCHANGE_RETURN: 'Exchange (return)',
  EXCHANGE: 'Exchange',
  APPROVAL_GRANTED: 'Approval',
  APPROVAL_REFUSED: 'Approval refused',
};

/** A value from the log as plain text; empty values show as a dash. */
function shown(v: unknown, timeZone?: string): string {
  if (v === null || v === undefined || v === '') return '—';
  // Moments are kept in UTC ("2026-12-14T06:30:00.000Z"): show the shop's time.
  if (typeof v === 'string')
    return /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) ? shopDateTime(new Date(v), timeZone) : v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

/** Short readable details: "attempt 1 of 5", "gstNumber: [GST number] → 123…". */
export function describeDetails(details: unknown, timeZone?: string): string {
  if (!details || typeof details !== 'object') return '';
  const d = details as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof d.section === 'string') parts.push(d.section);
  // A list of plain lines (Edit order: "Removed 1 × …", "Added 1 × …").
  if (Array.isArray(d.changes)) {
    parts.push(...(d.changes as unknown[]).filter((x): x is string => typeof x === 'string'));
  } else if (d.changes && typeof d.changes === 'object') {
    for (const [field, change] of Object.entries(d.changes as Record<string, unknown>)) {
      const [from, to]: unknown[] = Array.isArray(change) ? (change as unknown[]) : [null, change];
      parts.push(`${field}: ${shown(from, timeZone)} → ${shown(to, timeZone)}`);
    }
  }
  if (typeof d.reason === 'string') parts.push(d.reason);
  if (typeof d.attempt === 'number') parts.push(`attempt ${d.attempt} of ${String(d.of)}`);
  for (const key of ['added', 'removed'] as const) {
    if (Array.isArray(d[key]) && (d[key] as unknown[]).length)
      parts.push(`${key}: ${(d[key] as string[]).join(', ')}`);
  }
  if (d.automatic === true) parts.push('automatically after 15 minutes');
  if (typeof d.action === 'string') parts.push(d.action);
  // A cancelled order: where the money paid went.
  if (typeof d.advance === 'string') parts.push(`Money paid: ${d.advance}`);
  if (typeof d.ownerChose === 'string') parts.push(`Owner chose: ${d.ownerChose}`);
  if (parts.length === 0) {
    const plain = Object.entries(d)
      .filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v))
      .map(([k, v]) => `${k}: ${shown(v, timeZone)}`);
    parts.push(...plain);
  }
  return parts.join(' · ');
}

export function ActivityTab() {
  const [search, setSearch] = useState('');
  const [userId, setUserId] = useState('');
  const [page, setPage] = useState(1);
  const timeZone = usePublicSettings().data?.timeZone;
  const users = useQuery({
    queryKey: ['settings', 'users'],
    queryFn: () => api<{ id: string; fullName: string }[]>('/users'),
  });
  const params = new URLSearchParams({
    page: String(page),
    ...(search ? { search } : {}),
    ...(userId ? { userId } : {}),
  });
  const log = useQuery({
    queryKey: ['activity', search, userId, page],
    queryFn: () => api<{ entries: Entry[]; hasMore: boolean }>(`/activity?${params.toString()}`),
    placeholderData: keepPreviousData,
  });

  return (
    <section className="card card--list">
      <h2 className="card__title">Activity log</h2>
      <div className="row filters">
        <input
          className="input"
          type="search"
          aria-label="Search activity"
          placeholder="Search activity (user, invoice, action)"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <select
          className="input"
          aria-label="User"
          value={userId}
          onChange={(e) => {
            setUserId(e.target.value);
            setPage(1);
          }}
        >
          <option value="">Everyone</option>
          {users.data?.map((u) => (
            <option key={u.id} value={u.id}>
              {u.fullName}
            </option>
          ))}
        </select>
      </div>
      <ListTable
        label="Activity log"
        countText={
          log.data
            ? log.data.entries.length === 0
              ? 'No entries'
              : `Entries ${(page - 1) * PAGE_SIZE + 1}–${(page - 1) * PAGE_SIZE + log.data.entries.length}${log.data.hasMore ? ' (older entries on the next pages)' : ''}`
            : undefined
        }
        footer={
          <>
            <button
              type="button"
              className="btn btn--small"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              Newer
            </button>
            <button
              type="button"
              className="btn btn--small"
              disabled={!log.data?.hasMore}
              onClick={() => setPage(page + 1)}
            >
              Older
            </button>
          </>
        }
        head={
          <tr>
            <th>Time</th>
            <th>User</th>
            <th>PC</th>
            <th>Action</th>
            <th>Details</th>
          </tr>
        }
      >
        {log.data?.entries.map((e) => (
          <tr key={e.id}>
            <td className="nowrap">{shopDateTime(new Date(e.at), timeZone)}</td>
            <td>{e.user ?? 'unknown'}</td>
            <td>{e.workstation ?? '—'}</td>
            <td>{ACTION_LABEL[e.action] ?? e.action}</td>
            <td>{describeDetails(e.details, timeZone)}</td>
          </tr>
        ))}
      </ListTable>
      <p className="muted small">The activity log cannot be edited or deleted.</p>
    </section>
  );
}
