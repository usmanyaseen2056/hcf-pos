import { formatMoney, money } from '@hcf/core';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { usePublicSettings } from '../api/session';
import { shopToday } from '../time';
import { changeBadge } from './chartRules';

/** Shop-day arithmetic on "YYYY-MM-DD" (no time zone involved). */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
const weekday = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
export const weekOf = (day: string) => {
  const from = addDays(day, -weekday(day));
  return { from, to: addDays(from, 6) };
};
export const monthOf = (day: string) => {
  const [y, m] = day.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, '0')}` };
};

export function useToday(): string {
  const tz = usePublicSettings().data?.timeZone;
  return shopToday(new Date(), tz);
}

export type Preset = 'today' | 'week' | 'month' | 'lastMonth' | 'custom';

/**
 * The period in the address (?from=&to=), so a report can be reloaded, printed or linked as it is.
 * Default: this week or this month.
 */
export function usePeriod(fallback: 'week' | 'month') {
  const today = useToday();
  const [params, setParams] = useSearchParams();
  const def = fallback === 'week' ? weekOf(today) : monthOf(today);
  const from = params.get('from') || def.from;
  const to = params.get('to') || def.to;
  const presets: Record<Exclude<Preset, 'custom'>, { from: string; to: string }> = {
    today: { from: today, to: today },
    week: weekOf(today),
    month: monthOf(today),
    lastMonth: monthOf(addDays(monthOf(today).from, -1)),
  };
  const preset =
    (Object.keys(presets) as (keyof typeof presets)[]).find(
      (k) => presets[k].from === from && presets[k].to === to,
    ) ?? 'custom';
  const set = (p: { from: string; to: string }) => setParams({ from: p.from, to: p.to });
  return { from, to, preset, presets, set, query: `from=${from}&to=${to}` };
}

/** Today · This week · This month · Custom dates (the mock-ups' period pills). */
export function PeriodPicker({
  period,
  options = ['today', 'week', 'month', 'custom'],
}: {
  period: ReturnType<typeof usePeriod>;
  options?: Preset[];
}) {
  const labels: Record<Preset, string> = {
    today: 'Today',
    week: 'This week',
    month: 'This month',
    lastMonth: 'Last month',
    custom: 'Custom dates',
  };
  // The date boxes show only for "Custom dates": pressed, or the dates are none of the presets.
  const [customOpen, setCustomOpen] = useState(false);
  const custom = customOpen || period.preset === 'custom';
  return (
    <div className="row periods no-print" role="group" aria-label="Period">
      {options.map((p) =>
        p === 'custom' ? (
          <span key={p} className="row periods__custom">
            <button
              type="button"
              className="period"
              data-testid="period-custom"
              aria-pressed={custom}
              aria-expanded={custom}
              onClick={() => setCustomOpen(true)}
            >
              {labels.custom}
            </button>
            {custom && (
              <span className="row periods__dates">
                <input
                  type="date"
                  className="input input--small"
                  aria-label="From"
                  data-testid="period-from"
                  value={period.from}
                  max={period.to}
                  onChange={(e) =>
                    e.target.value && period.set({ from: e.target.value, to: period.to })
                  }
                />
                <span className="muted">to</span>
                <input
                  type="date"
                  className="input input--small"
                  aria-label="To"
                  data-testid="period-to"
                  value={period.to}
                  min={period.from}
                  onChange={(e) =>
                    e.target.value && period.set({ from: period.from, to: e.target.value })
                  }
                />
              </span>
            )}
          </span>
        ) : (
          <button
            key={p}
            type="button"
            className="period"
            data-testid={`period-${p}`}
            aria-pressed={!custom && period.preset === p}
            onClick={() => {
              setCustomOpen(false);
              period.set(period.presets[p]);
            }}
          >
            {labels[p]}
          </button>
        ),
      )}
    </div>
  );
}

/** Print / PDF (the server's US Letter PDF of the whole report) and Export Excel. */
export function ExportButtons({ kind, query }: { kind: string; query: string }) {
  const url = (format: 'pdf' | 'xlsx') =>
    `/api/reports/${kind}/export?format=${format}${query ? `&${query}` : ''}`;
  return (
    <span className="row no-print" style={{ gap: 8 }}>
      <a
        className="btn"
        href={url('pdf')}
        target="_blank"
        rel="noreferrer"
        data-testid="export-pdf"
      >
        Print / PDF
      </a>
      <a className="btn" href={url('xlsx')} download data-testid="export-excel">
        Export Excel
      </a>
    </span>
  );
}

export function Kpi({
  label,
  value,
  note,
  testId,
  tone,
}: {
  label: string;
  value: string;
  note?: ReactNode;
  testId?: string;
  tone?: 'ok' | 'danger';
}) {
  return (
    <section className="card stat">
      <p className="muted stat__label">{label}</p>
      <p className={`stat__value${tone ? ` stat__value--${tone}` : ''}`} data-testid={testId}>
        {value}
      </p>
      {note && <p className="muted small stat__note">{note}</p>}
    </section>
  );
}

/** "▲ 8% vs last week"; "New" when there was (almost) nothing to compare with. */
export function Change({
  than,
  ...figures
}: {
  pct: string | null;
  current: string;
  previous?: string;
  than: string;
}) {
  const badge = changeBadge(figures);
  if (!badge) return null;
  return (
    <span
      className={`change change--${badge.tone}`}
      data-testid="change-badge"
      title={badge.tone === 'new' ? `Almost no sales in ${than} to compare with` : undefined}
    >
      {badge.text}
      {badge.tone === 'new' ? '' : ` vs ${than}`}
    </span>
  );
}

/** A simple bar chart: one bar per day / week / month, labelled with its amount. */
export function Bars({
  items,
  label,
  short = true,
}: {
  items: { key: string; label: string; value: string }[];
  label: string;
  short?: boolean;
}) {
  const max = items.reduce(
    (m, i) => (money(i.value).greaterThan(m) ? money(i.value) : m),
    money('0'),
  );
  const shortMoney = (v: string) => {
    const n = money(v);
    return short && n.abs().greaterThanOrEqualTo(1000)
      ? `$${n.dividedBy(1000).toDecimalPlaces(1).toString()}k`
      : formatMoney(v).replace(/\.00$/, '');
  };
  return (
    <div className="bars" role="img" aria-label={label}>
      {items.map((i) => {
        const v = money(i.value);
        const h = max.isZero() || v.isNegative() ? 0 : v.dividedBy(max).times(100).toNumber();
        return (
          <div key={i.key} className="bars__col" data-testid={`bar-${i.key}`}>
            <span className="bars__value small">{shortMoney(i.value)}</span>
            <span className="bars__track">
              <span
                className="bars__bar"
                style={{ height: `${Math.max(h, v.isZero() ? 0 : 2)}%` }}
              />
            </span>
            <span className="bars__label small muted">{i.label}</span>
          </div>
        );
      })}
    </div>
  );
}

export function BackLink() {
  return (
    <p className="no-print" style={{ margin: 0 }}>
      <Link to="/reports">← All reports</Link>
    </p>
  );
}

/** −$1,234.00 for amounts taken away (0.00 stays $0.00). */
export const minus = (v: string) =>
  money(v).isZero() ? formatMoney(v) : formatMoney(money(v).negated().toFixed(2));

export const METHOD_LABEL: Record<string, string> = {
  CARD: 'Card (debit / credit)',
  ETRANSFER: 'Interac e-Transfer',
  CASH: 'Cash',
  STORE_CREDIT: 'Store credit',
};
