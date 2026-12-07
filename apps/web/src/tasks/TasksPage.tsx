import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import type { Me } from '../api/session';
import { Dialog } from '../components/Dialog';
import { ListTable } from '../components/ListTable';
import { useToday } from '../reports/common';
import { LoadState } from '../settings/common';
import { formatLogTime } from '../time';

export interface TaskRow {
  id: string;
  title: string;
  details: string | null;
  status: 'OPEN' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';
  statusLabel: string;
  dueDate: string | null;
  overdue: boolean;
  dueToday: boolean;
  from: { id: string; name: string; role: string };
  to: { id: string; name: string; role: string };
  invoice: { id: string; number: number } | null;
  customer: { id: string; name: string } | null;
  comments: number;
  canChange: boolean;
}

type View = 'mine' | 'given' | 'all' | 'done';

const PILL: Record<TaskRow['status'], string> = {
  OPEN: 'pill--warn',
  IN_PROGRESS: 'pill--info',
  DONE: 'pill--ok',
  CANCELLED: 'pill--muted',
};

/** "due today", "due tomorrow", "overdue · 2026-11-20" */
export function dueText(t: TaskRow, today: string) {
  if (!t.dueDate) return '';
  if (t.dueToday) return 'due today';
  if (t.overdue) return `overdue · ${t.dueDate}`;
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
  return t.dueDate === tomorrow ? 'due tomorrow' : `due ${t.dueDate}`;
}

/** Tasks & instructions (docs/screens/Tasks.dc.html): Owner → Manager → Cashier. */
export function TasksPage({ me }: { me: Me }) {
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') as View | null) ?? 'mine';
  const open = params.get('id');
  const all = me.permissions.includes('REPORTS_ALL');
  const q = useQuery({
    queryKey: ['tasks', view],
    queryFn: () => api<{ rows: TaskRow[] }>(`/tasks?view=${view}`),
  });
  const today = useToday();
  const tabs: { v: View; label: string }[] = [
    { v: 'mine', label: 'My tasks' },
    { v: 'given', label: 'Tasks I gave' },
    ...(all ? [{ v: 'all' as View, label: 'All' }] : []),
    { v: 'done', label: 'Done' },
  ];
  return (
    <div className="stack-lg">
      <div className="row periods" role="group" aria-label="Which tasks">
        {tabs.map((t) => (
          <button
            key={t.v}
            type="button"
            className="period"
            aria-pressed={view === t.v}
            data-testid={`tasks-${t.v}`}
            onClick={() => setParams({ view: t.v })}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="two-col two-col--wide">
        <section className="card card--list">
          {!q.data ? (
            <LoadState query={q} />
          ) : (
            <ListTable
              label="Tasks"
              count={q.data.rows.length}
              noun="task"
              head={
                <tr>
                  <th>Task</th>
                  <th>From</th>
                  <th>Assigned to</th>
                  <th>Due</th>
                  <th>Status</th>
                </tr>
              }
            >
              {q.data.rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    No tasks here.
                  </td>
                </tr>
              )}
              {q.data.rows.map((t) => (
                <tr key={t.id} data-testid={`task-${t.id}`}>
                  <td>
                    <button
                      type="button"
                      className="link-button strong"
                      onClick={() => setParams({ view, id: t.id })}
                    >
                      {t.title}
                    </button>
                    {(t.invoice || t.customer) && (
                      <span className="block small muted">
                        Linked: {t.invoice ? `#${t.invoice.number}` : ''}
                        {t.invoice && t.customer ? ' · ' : ''}
                        {t.customer?.name}
                      </span>
                    )}
                  </td>
                  <td>{t.from.name}</td>
                  <td>{t.to.name}</td>
                  <td className={`nowrap${t.overdue ? ' cell-sub--alert' : ''}`}>
                    {t.dueDate ?? '—'}
                  </td>
                  <td>
                    <span className={`pill ${PILL[t.status]}`}>{t.statusLabel}</span>
                  </td>
                </tr>
              ))}
            </ListTable>
          )}
        </section>
        <NewTask me={me} today={today} />
      </div>
      {open && <TaskDialog id={open} onClose={() => setParams({ view })} />}
    </div>
  );
}

function NewTask({ me, today }: { me: Me; today: string }) {
  const qc = useQueryClient();
  const people = useQuery({
    queryKey: ['tasks', 'people'],
    queryFn: () => api<{ id: string; name: string; role: string }[]>('/tasks/people'),
  });
  const [title, setTitle] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [invoice, setInvoice] = useState('');
  const [details, setDetails] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const others = (people.data ?? []).filter((p) => p.id !== me.user.id);
  const to = assigneeId || others[0]?.id || '';
  async function send() {
    setMsg(null);
    try {
      await api('/tasks', {
        method: 'POST',
        body: { title, assigneeId: to, dueDate: dueDate || null, invoice, details },
      });
      setTitle('');
      setInvoice('');
      setDetails('');
      setMsg({ ok: true, text: 'Task sent.' });
      await qc.invalidateQueries({ queryKey: ['tasks'] });
      await qc.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    }
  }
  return (
    <section className="card stack">
      <h2 className="card__title">New task / instruction</h2>
      <div className="field">
        <label htmlFor="task-title">Task</label>
        <input
          id="task-title"
          className="input"
          data-testid="task-title"
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="task-to">Assign to</label>
        <select
          id="task-to"
          className="input"
          data-testid="task-to"
          value={to}
          onChange={(e) => setAssigneeId(e.target.value)}
        >
          {(people.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.role})
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="task-due">Due date</label>
        <input
          id="task-due"
          type="date"
          className="input"
          min={today}
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="task-link">Link to order (optional)</label>
        <input
          id="task-link"
          className="input"
          placeholder="Invoice number, e.g. #184"
          data-testid="task-invoice"
          value={invoice}
          onChange={(e) => setInvoice(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="task-details">Details</label>
        <textarea
          id="task-details"
          className="textarea"
          rows={3}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
        />
      </div>
      {msg && (
        <p className={`alert ${msg.ok ? 'alert--ok' : 'alert--danger'}`} role="status">
          {msg.text}
        </p>
      )}
      <div>
        <button
          type="button"
          className="btn btn--primary"
          data-testid="task-send"
          disabled={title.trim().length < 3 || !to}
          onClick={() => void send()}
        >
          Send task
        </button>
      </div>
    </section>
  );
}

interface TaskDetail extends TaskRow {
  commentList: { id: string; by: string; at: string; body: string }[];
}

function TaskDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['tasks', 'one', id],
    queryFn: () => api<TaskDetail>(`/tasks/${id}`),
  });
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const t = q.data;
  const refresh = () =>
    Promise.all([['tasks'], ['dashboard']].map((queryKey) => qc.invalidateQueries({ queryKey })));
  async function status(s: TaskRow['status']) {
    try {
      await api(`/tasks/${id}/status`, { method: 'POST', body: { status: s } });
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  async function addComment() {
    try {
      await api(`/tasks/${id}/comments`, { method: 'POST', body: { body: comment } });
      setComment('');
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return (
    <Dialog title={t?.title ?? 'Task'} onClose={onClose} wide>
      {!t ? (
        <LoadState query={q} />
      ) : (
        <div className="stack">
          <p style={{ margin: 0 }}>
            From <span className="strong">{t.from.name}</span> to{' '}
            <span className="strong">{t.to.name}</span>
            {t.dueDate && <> · due {t.dueDate}</>} ·{' '}
            <span className={`pill ${PILL[t.status]}`} data-testid="task-status">
              {t.statusLabel}
            </span>
          </p>
          {t.details && <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{t.details}</p>}
          {(t.invoice || t.customer) && (
            <p style={{ margin: 0 }}>
              Linked:{' '}
              {t.invoice && <Link to={`/sales/invoices/${t.invoice.id}`}>#{t.invoice.number}</Link>}
              {t.invoice && t.customer ? ' · ' : ''}
              {t.customer && <Link to={`/customers?id=${t.customer.id}`}>{t.customer.name}</Link>}
            </p>
          )}
          {t.canChange && (
            <div className="row">
              {t.status !== 'IN_PROGRESS' && t.status === 'OPEN' && (
                <button type="button" className="btn" onClick={() => void status('IN_PROGRESS')}>
                  Start (in progress)
                </button>
              )}
              {(t.status === 'OPEN' || t.status === 'IN_PROGRESS') && (
                <>
                  <button
                    type="button"
                    className="btn btn--primary"
                    data-testid="task-done"
                    onClick={() => void status('DONE')}
                  >
                    Mark done
                  </button>
                  <button type="button" className="btn" onClick={() => void status('CANCELLED')}>
                    Cancel task
                  </button>
                </>
              )}
              {(t.status === 'DONE' || t.status === 'CANCELLED') && (
                <button type="button" className="btn" onClick={() => void status('OPEN')}>
                  Open again
                </button>
              )}
            </div>
          )}
          <h3 className="card__title" style={{ fontSize: 16 }}>
            Comments
          </h3>
          {t.commentList.length === 0 && <p className="muted">No comments yet.</p>}
          <ul className="list">
            {t.commentList.map((c) => (
              <li key={c.id} className="list__row" style={{ display: 'block' }}>
                <span className="strong">{c.by}</span>{' '}
                <span className="muted small">{formatLogTime(new Date(c.at))}</span>
                <span className="block">{c.body}</span>
              </li>
            ))}
          </ul>
          <div className="row">
            <input
              className="input"
              style={{ flex: 1 }}
              aria-label="Comment"
              data-testid="task-comment"
              value={comment}
              maxLength={1000}
              onChange={(e) => setComment(e.target.value)}
            />
            <button
              type="button"
              className="btn"
              disabled={!comment.trim()}
              onClick={() => void addComment()}
            >
              Add comment
            </button>
          </div>
          {error && (
            <p className="alert alert--danger" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
