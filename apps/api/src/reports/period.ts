/**
 * Report periods in shop days ("YYYY-MM-DD", inclusive), turned into UTC instants with the shop's
 * time zone (CLAUDE.md rule 12). Weeks run Monday–Sunday (WeeklyReport mock-up).
 */
import { HttpStatus } from '@nestjs/common';
import { AppError } from '../common/app-error.js';
import { shopDate, zonedTimeToUtc } from '../common/shop-time.js';

export interface Period {
  /** First shop day, "YYYY-MM-DD". */
  from: string;
  /** Last shop day (inclusive). */
  to: string;
}

const DAY_MS = 24 * 3600 * 1000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-12-03" + 1 → "2026-12-04" (date arithmetic in UTC; no time zone involved). */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** Every day of the period. */
export function eachDay(p: Period): string[] {
  const n = daysBetween(p.from, p.to);
  return Array.from({ length: n + 1 }, (_, i) => addDays(p.from, i));
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(day: string): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function weekOf(day: string): Period {
  const from = addDays(day, -weekdayIndex(day));
  return { from, to: addDays(from, 6) };
}

export function monthOf(day: string): Period {
  const [y, m] = day.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, '0')}` };
}

/** "2026-10" → the month; refuses anything else. */
export function parseMonth(value: string | undefined, today: string): Period {
  if (!value) return monthOf(today);
  if (!/^\d{4}-\d{2}$/.test(value)) throw bad('Choose a month like 2026-10.');
  return monthOf(`${value}-01`);
}

/** The month before. */
export function previousMonth(p: Period): Period {
  return monthOf(addDays(p.from, -1));
}

/** The same number of days just before this period. */
export function previousPeriod(p: Period): Period {
  const n = daysBetween(p.from, p.to);
  return { from: addDays(p.from, -(n + 1)), to: addDays(p.from, -1) };
}

/** Mon–Sun chunks of the period, cut at its ends (Oct 1–4, Oct 5–11 …). */
export function weeksIn(p: Period): Period[] {
  const out: Period[] = [];
  let start = p.from;
  while (start <= p.to) {
    const end = weekOf(start).to;
    out.push({ from: start, to: end < p.to ? end : p.to });
    start = addDays(end, 1);
  }
  return out;
}

const bad = (message: string) => new AppError('BAD_PERIOD', message, HttpStatus.BAD_REQUEST);

/** ?from=&to= from a request; defaults to `fallback`. At most 400 days, from ≤ to. */
export function parsePeriod(query: { from?: string; to?: string }, fallback: Period): Period {
  const from = query.from || fallback.from;
  const to = query.to || fallback.to;
  if (
    !ISO.test(from) ||
    !ISO.test(to) ||
    Number.isNaN(Date.parse(from)) ||
    Number.isNaN(Date.parse(to))
  )
    throw bad('Choose the dates as YYYY-MM-DD.');
  if (from > to) throw bad('The first date must be on or before the last date.');
  if (daysBetween(from, to) > 400) throw bad('Choose at most 400 days.');
  return { from, to };
}

/** UTC instants: [start of `from`, start of the day after `to`). */
export function utcRange(p: Period, timeZone: string): { gte: Date; lt: Date } {
  const at = (day: string) => {
    const [year, month, d] = day.split('-').map(Number) as [number, number, number];
    return zonedTimeToUtc({ year, month, day: d, hour: 0, minute: 0 }, timeZone);
  };
  return { gte: at(p.from), lt: at(addDays(p.to, 1)) };
}

/** The shop day of an instant. */
export const dayOf = (instant: Date, timeZone: string) => shopDate(instant, timeZone);

/** A date-only column (stored as midnight UTC) → "YYYY-MM-DD". */
export const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

/** Date-only range for @db.Date columns (expenses, supplier bills). */
export function dateRange(p: Period): { gte: Date; lte: Date } {
  return { gte: new Date(`${p.from}T00:00:00Z`), lte: new Date(`${p.to}T00:00:00Z`) };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const parts = (day: string) => day.split('-').map(Number) as [number, number, number];

/** "Mon 16" */
export function dayLabel(day: string): string {
  return `${WEEKDAYS[weekdayIndex(day)]} ${parts(day)[2]}`;
}

export function monthLabel(p: Period): string {
  const [y, m] = parts(p.from);
  return `${MONTHS_LONG[m - 1]} ${y}`;
}

/** "Nov 16 – 22, 2026", "Oct 26 – Nov 1, 2026", "Dec 3, 2026", "Dec 28, 2026 – Jan 3, 2027". */
export function periodLabel(p: Period): string {
  const [y1, m1, d1] = parts(p.from);
  const [y2, m2, d2] = parts(p.to);
  if (p.from === p.to) return `${MONTHS[m1 - 1]} ${d1}, ${y1}`;
  if (y1 !== y2) return `${MONTHS[m1 - 1]} ${d1}, ${y1} – ${MONTHS[m2 - 1]} ${d2}, ${y2}`;
  if (m1 !== m2) return `${MONTHS[m1 - 1]} ${d1} – ${MONTHS[m2 - 1]} ${d2}, ${y1}`;
  return `${MONTHS[m1 - 1]} ${d1} – ${d2}, ${y1}`;
}

/** "Oct 5–11" for a week inside a month. */
export function shortRange(p: Period): string {
  const [, m1, d1] = parts(p.from);
  const [, m2, d2] = parts(p.to);
  if (p.from === p.to) return `${MONTHS[m1 - 1]} ${d1}`;
  if (m1 !== m2) return `${MONTHS[m1 - 1]} ${d1} – ${MONTHS[m2 - 1]} ${d2}`;
  return `${MONTHS[m1 - 1]} ${d1}–${d2}`;
}

export const shortMonth = (p: Period) => MONTHS[parts(p.from)[1] - 1]!;
