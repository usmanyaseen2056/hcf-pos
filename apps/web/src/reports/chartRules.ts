/**
 * The rules of the "Sales by day" chart (2026-12-13), without a browser: which bars, which labels,
 * which gridlines. It only groups the report's own figures; no total is worked out here.
 */
import { formatMoney, money, sum } from '@hcf/core';

export interface ChartDay {
  day: string;
  sales: string;
  invoices: number;
}
export interface ChartBar {
  key: string;
  value: string;
  invoices: number;
  /** Under the bar; null = only the small tick. */
  label: string | null;
  /** "Sat, Dec 12 · $6,120.45 · 8 sales" */
  tooltip: string;
}
export type Grouping = 'day' | 'week' | 'month';

export const groupingOf = (days: number): Grouping =>
  days <= 31 ? 'day' : days <= 90 ? 'week' : 'month';

const text = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );
const shortDay = (day: string) => text(day, { month: 'short', day: 'numeric' });
const dayNumber = (day: string) => Number(day.slice(8));

const endOfMonth = (day: string) => {
  const [y, m] = day.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** Up to 31 days: which bars have a number: every 5th, the first and the last (never 30 and 31). */
function numbered(days: ChartDay[], k: number): boolean {
  const last = days.length - 1;
  if (k === 0 || k === last) return true;
  return dayNumber(days[k]!.day) % 5 === 0 && k > 1 && k < last - 1;
}

/** The bars for a period: per day (up to 31), per 7 days from its first day (up to 90), per month. */
export function chartBars(days: ChartDay[]): ChartBar[] {
  const grouping = groupingOf(days.length);
  const groups: ChartDay[][] = [];
  days.forEach((d, k) => {
    const starts =
      grouping === 'day' || k === 0 || (grouping === 'week' ? k % 7 === 0 : d.day.endsWith('-01'));
    if (starts) groups.push([d]);
    else groups[groups.length - 1]!.push(d);
  });
  return groups.map((g, k) => {
    const first = g[0]!.day;
    const last = g[g.length - 1]!.day;
    const value = sum(g.map((d) => d.sales)).toFixed(2);
    const invoices = g.reduce((t, d) => t + d.invoices, 0);
    let label: string | null;
    let when: string;
    if (grouping === 'day') {
      label =
        days.length <= 7
          ? `${text(first, { weekday: 'short' })} ${dayNumber(first)}`
          : numbered(days, k)
            ? String(dayNumber(first))
            : null;
      when = `${text(first, { weekday: 'short' })}, ${shortDay(first)}`;
    } else {
      const wholeMonth = dayNumber(first) === 1 && dayNumber(last) === endOfMonth(first);
      label = grouping === 'week' ? shortDay(first) : text(first, { month: 'short' });
      when =
        grouping === 'month' && wholeMonth
          ? text(first, { month: 'short', year: 'numeric' })
          : first === last
            ? shortDay(first)
            : `${shortDay(first)} – ${shortDay(last)}`;
    }
    return {
      key: first,
      value,
      invoices,
      label,
      tooltip: `${when} · ${formatMoney(value)} · ${invoices} ${invoices === 1 ? 'sale' : 'sales'}`,
    };
  });
}

/** The gridlines: $0 and 3–4 round steps that cover every bar (below $0 too, after returns). */
export function axisTicks(values: string[]): number[] {
  const numbers = values.map((v) => money(v).toNumber());
  const high = Math.max(0, ...numbers);
  const low = Math.min(0, ...numbers);
  const size = Math.max(high, -low);
  if (size === 0) return [0];
  const fits = (step: number) => Math.ceil(size / step) <= 4;
  let step = 1;
  for (let power = 1; !fits(step); power *= 10)
    step = [1, 2, 2.5, 5].map((n) => n * power).find((s) => s >= 1 && fits(s)) ?? step;
  // 2.5 dollars is not a round step.
  if (step === 2.5) step = 5;
  const ticks: number[] = [];
  for (let n = Math.floor(low / step); n <= Math.ceil(high / step); n++) ticks.push(n * step || 0);
  return ticks;
}

/** 2000 → "$2k", 2500 → "$2.5k", 500 → "$500", −1000 → "-$1k" (same signs as formatMoney). */
export function compactMoney(value: number): string {
  const size = Math.abs(value);
  const [n, unit] =
    size >= 1_000_000 ? [size / 1_000_000, 'M'] : size >= 1000 ? [size / 1000, 'k'] : [size, ''];
  return `${value < 0 ? '-' : ''}$${Number(n.toFixed(2))}${unit}`;
}

const CHARACTER_PX = 7.5;
const LABEL_GAP_PX = 8;

/**
 * The bars whose label is shown in a chart this many pixels wide. While two labels would touch,
 * every other one is hidden.
 */
export function shownLabels(labels: (string | null)[], width: number): Set<number> {
  let shown = labels.flatMap((l, k) => (l === null ? [] : [k]));
  const slot = width / Math.max(1, labels.length);
  const half = (k: number) => (labels[k]!.length * CHARACTER_PX) / 2;
  const touching = () =>
    shown.some(
      (k, n) => n > 0 && (k - shown[n - 1]!) * slot < half(k) + half(shown[n - 1]!) + LABEL_GAP_PX,
    );
  while (shown.length > 1 && touching()) shown = shown.filter((_, n) => n % 2 === 0);
  return new Set(shown);
}

/**
 * "▲ 8%" against the period before. Nothing (or under 5% of this period) before → "New", because
 * the percentage would say nothing; never more than ">999%". Null = nothing to say.
 */
export function changeBadge({
  pct,
  current,
  previous,
}: {
  pct: string | null;
  current: string;
  /** When the screen does not have it, the percentage tells: under 5% before = over +1,900%. */
  previous?: string;
}): { text: string; tone: 'up' | 'down' | 'new' } | null {
  const now = money(current);
  const tooSmall =
    previous !== undefined
      ? money(previous).lessThanOrEqualTo(0) || money(previous).lessThan(now.times('0.05'))
      : pct === null || Number(pct) > 1900;
  if (now.greaterThan(0) && tooSmall) return { text: 'New', tone: 'new' };
  if (pct === null) return null;
  const n = Number(pct);
  const size = Math.abs(n) > 999 ? '>999' : String(Math.abs(n));
  return { text: `${n >= 0 ? '▲' : '▼'} ${size}%`, tone: n >= 0 ? 'up' : 'down' };
}
