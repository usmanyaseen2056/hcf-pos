import { formatMoney } from '@hcf/core';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../api/client';
import { usePublicSettings } from '../api/session';
import { Dialog } from '../components/Dialog';
import { ListTable } from '../components/ListTable';
import { LoadState } from '../settings/common';
import { formatLogTime, shopToday } from '../time';

export interface FinanceRow {
  id: string;
  receipt: string;
  date: string;
  company: string;
  invoice: { id: string; label: string } | null;
  customer: { id: string; name: string };
  amount: string;
  reference: string | null;
  receivedOn: string | null;
  receivedBy: string | null;
}

/**
 * Finance to collect (client 2026-12-11): money a finance company still owes the shop for a sale
 * it paid. "Mark received" (date) closes it. Permission "Confirm e-Transfers" (Owner / Manager).
 */
export function FinanceToCollectPage() {
  const [show, setShow] = useState<'OPEN' | 'RECEIVED'>('OPEN');
  const [marking, setMarking] = useState<FinanceRow | null>(null);
  const timeZone = usePublicSettings().data?.timeZone;
  const list = useQuery({
    queryKey: ['finance-to-collect', show],
    queryFn: () => api<{ rows: FinanceRow[]; total: string }>(`/finance/to-collect?show=${show}`),
    placeholderData: keepPreviousData,
  });
  return (
    <div className="stack-lg">
      <p>
        <Link to="/sales">← Sales &amp; Invoices</Link>
      </p>
      <p className="muted" style={{ margin: 0 }}>
        Sales paid by a finance company: the invoice is paid; the shop still collects the money from
        the company. Mark each one received when the money is in the bank.
      </p>
      <section className="card card--list">
        <div className="row filters" role="group" aria-label="Show">
          {(
            [
              ['OPEN', 'To collect'],
              ['RECEIVED', 'Received'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`btn btn--small${show === value ? ' btn--primary' : ''}`}
              aria-pressed={show === value}
              onClick={() => setShow(value)}
            >
              {label}
            </button>
          ))}
          {list.data && (
            <span className="strong" style={{ marginLeft: 'auto' }} data-testid="finance-total">
              {show === 'OPEN' ? 'To collect' : 'Received'}: {formatMoney(list.data.total)}
            </span>
          )}
        </div>
        {!list.data ? (
          <LoadState query={list} />
        ) : (
          <ListTable
            label="Finance to collect"
            count={list.data.rows.length}
            noun="sale"
            head={
              <tr>
                <th>Date</th>
                <th>Finance company</th>
                <th>Invoice</th>
                <th>Customer</th>
                <th>Reference</th>
                <th className="num">Amount</th>
                <th>{show === 'OPEN' ? '' : 'Received'}</th>
              </tr>
            }
          >
            {list.data.rows.map((r) => (
              <tr key={r.id} data-testid={`finance-row-${r.invoice?.label ?? r.id}`}>
                <td>{formatLogTime(new Date(r.date), timeZone).slice(0, 10)}</td>
                <td>{r.company}</td>
                <td>
                  {r.invoice ? (
                    <Link to={`/sales/invoices/${r.invoice.id}`}>{r.invoice.label}</Link>
                  ) : (
                    '—'
                  )}
                </td>
                <td>{r.customer.name}</td>
                <td>{r.reference ?? '—'}</td>
                <td className="num">{formatMoney(r.amount)}</td>
                <td>
                  {show === 'OPEN' ? (
                    <button type="button" className="btn btn--small" onClick={() => setMarking(r)}>
                      Mark received
                    </button>
                  ) : (
                    `${r.receivedOn ?? ''}${r.receivedBy ? ` · ${r.receivedBy}` : ''}`
                  )}
                </td>
              </tr>
            ))}
          </ListTable>
        )}
      </section>
      {marking && (
        <MarkReceivedDialog
          row={marking}
          today={shopToday(new Date(), timeZone)}
          onClose={() => setMarking(null)}
        />
      )}
    </div>
  );
}

function MarkReceivedDialog({
  row,
  today,
  onClose,
}: {
  row: FinanceRow;
  today: string;
  onClose: () => void;
}) {
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const save = async () => {
    setError(null);
    setBusy(true);
    try {
      await api(`/finance/${row.id}/received`, { method: 'POST', body: { receivedOn: date } });
      await qc.invalidateQueries({ queryKey: ['finance-to-collect'] });
      await qc.invalidateQueries({ queryKey: ['dashboard'] });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Mark received from finance" onClose={onClose}>
      <p style={{ marginTop: 0 }}>
        {row.company} paid {formatMoney(row.amount)} for invoice {row.invoice?.label ?? ''} (
        {row.customer.name}).
      </p>
      <div className="field">
        <label htmlFor="finance-received-on">Date the money came in</label>
        <input
          id="finance-received-on"
          className="input"
          type="date"
          max={today}
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || !date}
          onClick={() => void save()}
        >
          {busy ? 'Saving…' : 'Mark received'}
        </button>
      </div>
    </Dialog>
  );
}
