import { formatMoney, gstIncluded, money } from '@hcf/core';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../api/client';
import { can, type Me } from '../api/session';
import { Dialog } from '../components/Dialog';
import { ListTable } from '../components/ListTable';
import { amountText } from '../numbers';
import { photoTypeProblem, shrinkPhoto, uploadErrorMessage } from '../photo';
import { Kpi, PeriodPicker, usePeriod } from '../reports/common';
import { LoadState } from '../settings/common';

interface ExpenseRow {
  id: string;
  date: string;
  category: string;
  amount: string;
  gst: string;
  paidWith: 'CARD' | 'ETRANSFER' | 'CASH';
  note: string | null;
  invoice: { id: string; number: number } | null;
  delivery: string | null;
  by: string;
  hasReceipt: boolean;
  voided: boolean;
  voidReason: string | null;
}
interface ExpenseList {
  period: { from: string; to: string; label: string };
  onlyMine: boolean;
  canVoid: boolean;
  totals: {
    count: number;
    total: string;
    gst: string;
    byCategory: { category: string; total: string; count: number }[];
  };
  rows: ExpenseRow[];
}
interface ExpenseForm {
  today: string;
  taxRatePct: string;
  categories: { id: string; name: string; isSystem: boolean }[];
}

const PAID = { CARD: 'Business card', ETRANSFER: 'e-Transfer', CASH: 'Cash' } as const;

/** Expenses (docs/screens/Expenses.dc.html): store purchases, delivery payments and other costs. */
export function ExpensesPage({ me }: { me: Me }) {
  const period = usePeriod('month');
  const [adding, setAdding] = useState(false);
  const [voiding, setVoiding] = useState<ExpenseRow | null>(null);
  const q = useQuery({
    queryKey: ['expenses', period.query],
    queryFn: () => api<ExpenseList>(`/expenses?${period.query}`),
    placeholderData: keepPreviousData,
  });
  const d = q.data;
  const canAdd = can(me, 'EXPENSE_ADD');
  return (
    <div className="stack-lg">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <PeriodPicker period={period} options={['month', 'lastMonth', 'custom']} />
        {canAdd && (
          <button
            type="button"
            className="btn btn--primary"
            data-testid="expense-add"
            onClick={() => setAdding(true)}
          >
            Add expense
          </button>
        )}
      </div>
      {d && (
        <div className="stats">
          <Kpi
            label={`Expenses · ${d.period.label}`}
            value={formatMoney(d.totals.total)}
            testId="expenses-total"
            note={`${d.totals.count} expense${d.totals.count === 1 ? '' : 's'} · GST ${formatMoney(d.totals.gst)}${d.onlyMine ? ' · only yours' : ''}`}
          />
          {d.totals.byCategory.slice(0, 3).map((c) => (
            <Kpi
              key={c.category}
              label={c.category}
              value={formatMoney(c.total)}
              note={`${c.count} expense${c.count === 1 ? '' : 's'}`}
            />
          ))}
        </div>
      )}
      <section className="card card--list">
        {!d ? (
          <LoadState query={q} />
        ) : (
          <ListTable
            label="Expenses"
            count={d.rows.length}
            noun="expense"
            head={
              <tr>
                <th>Date</th>
                <th>Category</th>
                <th>Details</th>
                <th>Linked to</th>
                <th>Paid with</th>
                <th>Added by</th>
                <th className="num">Amount</th>
                <th className="num">GST</th>
                <th className="no-print" />
              </tr>
            }
          >
            {d.rows.length === 0 && (
              <tr>
                <td colSpan={9} className="muted">
                  No expenses in this period.
                </td>
              </tr>
            )}
            {d.rows.map((e) => (
              <tr
                key={e.id}
                className={e.voided ? 'muted' : undefined}
                data-testid={`expense-row-${e.id}`}
              >
                <td className="nowrap">{e.date}</td>
                <td>{e.category}</td>
                <td>
                  {e.note}
                  {e.voided && (
                    <span className="block small">
                      <span className="pill pill--muted">Voided</span> {e.voidReason}
                    </span>
                  )}
                </td>
                <td className="nowrap">
                  {e.invoice ? (
                    <Link to={`/sales/invoices/${e.invoice.id}`}>#{e.invoice.number}</Link>
                  ) : (
                    '—'
                  )}
                  {e.delivery && <span className="muted small block">{e.delivery}</span>}
                </td>
                <td>{PAID[e.paidWith]}</td>
                <td>{e.by}</td>
                <td
                  className="num"
                  style={e.voided ? { textDecoration: 'line-through' } : undefined}
                >
                  {formatMoney(e.amount)}
                </td>
                <td className="num">{formatMoney(e.gst)}</td>
                <td className="no-print nowrap">
                  {e.hasReceipt && (
                    <a
                      className="btn btn--small"
                      href={`/api/expenses/${e.id}/receipt`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Receipt
                    </a>
                  )}{' '}
                  {d.canVoid && !e.voided && (
                    <button
                      type="button"
                      className="btn btn--small"
                      data-testid={`expense-void-${e.id}`}
                      onClick={() => setVoiding(e)}
                    >
                      Void
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </ListTable>
        )}
        <p className="muted small">
          Delivery payments are added automatically when a delivery is marked done. The Owner sees
          all expenses in <Link to="/reports/profit">Expenses &amp; net profit</Link>. Expenses are
          never deleted: the Owner can void one with a reason.
        </p>
      </section>
      {adding && <AddExpenseDialog onClose={() => setAdding(false)} />}
      {voiding && <VoidDialog expense={voiding} onClose={() => setVoiding(null)} />}
    </div>
  );
}

/** Add expense (docs/screens/AddExpense.dc.html). */
function AddExpenseDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const form = useQuery({
    queryKey: ['expenses', 'form'],
    queryFn: () => api<ExpenseForm>('/expenses/form'),
  });
  const f = form.data;
  const [categoryId, setCategoryId] = useState('');
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState('');
  const [included, setIncluded] = useState(true);
  const [gst, setGst] = useState<string | null>(null); // null = use the calculated GST
  const [paidWith, setPaidWith] = useState<'CARD' | 'ETRANSFER' | 'CASH'>('CARD');
  const [note, setNote] = useState('');
  const [link, setLink] = useState('');
  const [file, setFile] = useState<File | null>(null);
  /** The expense is saved but its receipt photo is not: Save then only sends the photo again. */
  const [savedId, setSavedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const validAmount = /^\d{1,8}(\.\d{1,2})?$/.test(amount) && money(amount).greaterThan(0);
  // calculations.md §17: GST = amount × rate / (100 + rate), pre-filled; may be changed.
  const calculated =
    f && validAmount && included ? gstIncluded(amount, f.taxRatePct).toFixed(2) : '0.00';
  const gstValue = included ? (gst ?? calculated) : '0.00';
  const category = categoryId || f?.categories.find((c) => c.name === 'Store purchase')?.id || '';

  async function save() {
    if (!f) return;
    const wrongFile = file ? photoTypeProblem(file) : null;
    if (wrongFile) return setError(wrongFile);
    setBusy(true);
    setError(null);
    const refresh = () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['expenses'] }),
        qc.invalidateQueries({ queryKey: ['reports'] }),
        qc.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);
    try {
      const saved = savedId
        ? { id: savedId }
        : await api<{ id: string }>('/expenses', {
            method: 'POST',
            body: {
              date: date || f.today,
              categoryId: category,
              amountTotal: amount,
              gstAmount: gstValue || '0',
              paidWith,
              note,
              link,
            },
          });
      if (file) {
        try {
          const body = new FormData();
          body.append('receipt', await shrinkPhoto(file));
          await api(`/expenses/${saved.id}/receipt`, { method: 'POST', body });
        } catch (e) {
          // Never a second expense: from now on Save only sends the receipt again.
          setSavedId(saved.id);
          await refresh();
          setError(
            `Expense saved. The receipt was not saved: ${uploadErrorMessage(e, 'receipt').replace(/\.$/, '')}. Choose another photo, or Cancel to keep the expense without it.`,
          );
          return;
        }
      }
      await refresh();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Add expense" onClose={onClose}>
      {!f ? (
        <LoadState query={form} />
      ) : (
        <div className="stack">
          <p className="muted small" style={{ margin: 0 }}>
            Visible to the Owner in Expenses and Profit.
          </p>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="ex-category">Category</label>
              <select
                id="ex-category"
                className="input"
                data-testid="expense-category"
                value={category}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                {f.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="ex-date">Date</label>
              <input
                id="ex-date"
                type="date"
                className="input"
                max={f.today}
                value={date || f.today}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="ex-amount">Amount (incl. GST)</label>
              <input
                id="ex-amount"
                className="input"
                inputMode="decimal"
                data-testid="expense-amount"
                value={amount}
                onChange={(e) => {
                  setAmount(amountText(e.target.value));
                  setGst(null);
                }}
              />
            </div>
            <div className="field">
              <label htmlFor="ex-gst">GST</label>
              <input
                id="ex-gst"
                className="input"
                inputMode="decimal"
                data-testid="expense-gst"
                disabled={!included}
                value={gstValue}
                onChange={(e) => setGst(amountText(e.target.value))}
              />
              <label className="checkbox small">
                <input
                  type="checkbox"
                  data-testid="expense-gst-included"
                  checked={included}
                  onChange={(e) => {
                    setIncluded(e.target.checked);
                    setGst(null);
                  }}
                />{' '}
                GST included ({f.taxRatePct}%) — change it to match the receipt if needed
              </label>
            </div>
            <fieldset
              className="field form-grid__full"
              style={{ border: 0, padding: 0, margin: 0 }}
            >
              <legend className="strong small">Paid with</legend>
              <div className="row">
                {(Object.keys(PAID) as (keyof typeof PAID)[]).map((k) => (
                  <label key={k} className="choice">
                    <input
                      type="radio"
                      name="paidWith"
                      checked={paidWith === k}
                      onChange={() => setPaidWith(k)}
                    />{' '}
                    {PAID[k]}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="field form-grid__full">
              <label htmlFor="ex-note">Note</label>
              <input
                id="ex-note"
                className="input"
                data-testid="expense-note"
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="ex-link">Linked invoice / delivery (optional)</label>
              <input
                id="ex-link"
                className="input"
                placeholder="#184 or DN-71"
                value={link}
                onChange={(e) => setLink(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="ex-photo">Attach receipt photo (optional)</label>
              <input
                id="ex-photo"
                type="file"
                accept="image/png,image/jpeg"
                capture="environment"
                onChange={(e) => {
                  const chosen = e.target.files?.[0] ?? null;
                  setFile(chosen);
                  setError(chosen ? photoTypeProblem(chosen) : null);
                }}
              />
            </div>
          </div>
          {validAmount && (
            <p className="muted small" data-testid="expense-net" style={{ margin: 0 }}>
              Lowers net profit by{' '}
              {money(gstValue || '0').greaterThan(amount)
                ? '—'
                : formatMoney(
                    money(amount)
                      .minus(gstValue || '0')
                      .toFixed(2),
                  )}{' '}
              (the amount without GST).
            </p>
          )}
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
              data-testid="expense-save"
              disabled={busy || !validAmount || !category}
              onClick={() => void save()}
            >
              {savedId ? 'Save receipt' : 'Save expense'}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function VoidDialog({ expense, onClose }: { expense: ExpenseRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await api(`/expenses/${expense.id}/void`, { method: 'POST', body: { reason } });
      await Promise.all(
        [['expenses'], ['reports'], ['dashboard']].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      );
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title="Void expense" onClose={onClose}>
      <div className="stack">
        <p style={{ margin: 0 }}>
          {expense.date} · {expense.category} · {expense.note} ·{' '}
          <span className="strong">{formatMoney(expense.amount)}</span>
        </p>
        <p className="muted small" style={{ margin: 0 }}>
          The expense stays in the list, crossed out, and no longer counts in net profit or GST.
        </p>
        <div className="field">
          <label htmlFor="void-reason">Reason</label>
          <input
            id="void-reason"
            className="input"
            data-testid="void-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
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
            className="btn btn--danger"
            data-testid="void-confirm"
            disabled={busy || reason.trim().length < 3}
            onClick={() => void save()}
          >
            Void expense
          </button>
        </div>
      </div>
    </Dialog>
  );
}
