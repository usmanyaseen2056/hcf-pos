/**
 * When a backup is due, which files are kept, and their names (Phase 10, SRS 14). No I/O.
 *
 * The shop's PCs are often switched off at night, so the daily backup is made at CLOSING time
 * (Settings → Backup, default 21:00) and, if the main PC was off then, as soon as it is on again
 * ("catch-up"). Kept: the 30 newest daily backups, and the first good backup of every month for
 * 7 years (CRA: six years).
 */
import { localParts, zonedTimeToUtc } from '../common/shop-time.js';
import { BACKUP_EXTENSION } from './backup-file.js';

export const KEEP_DAILY = 30;
export const KEEP_MONTHLY_YEARS = 7;
const DAY = 24 * 3600 * 1000;

const two = (n: number) => String(n).padStart(2, '0');

/** "21:00" → { hour: 21, minute: 0 }. */
export function parseTime(hhmm: string): { hour: number; minute: number } {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) throw new Error(`Not a time: ${hhmm}`);
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

/** The latest closing time at or before `now` (today's, or yesterday's if it is not closing yet). */
export function lastClosing(now: Date, closingTime: string, tz: string): Date {
  const { hour, minute } = parseTime(closingTime);
  const today = localParts(now, tz);
  const t = zonedTimeToUtc({ ...today, hour, minute, second: 0 }, tz);
  if (t.getTime() <= now.getTime()) return t;
  // Yesterday in the shop (from noon, clear of daylight-saving changes).
  const noon = zonedTimeToUtc({ ...today, hour: 12, minute: 0, second: 0 }, tz);
  const y = localParts(new Date(noon.getTime() - DAY), tz);
  return zonedTimeToUtc({ ...y, hour, minute, second: 0 }, tz);
}

/** A backup is due when none was made since the latest closing time. */
export function backupDue(lastOk: Date | null, now: Date, closingTime: string, tz: string) {
  const closing = lastClosing(now, closingTime, tz);
  return { due: !lastOk || lastOk.getTime() < closing.getTime(), closing };
}

/** "HCF-backup-2026-12-03-2100.hcfbak" (shop time). */
export function dailyName(at: Date, tz: string): string {
  const p = localParts(at, tz);
  return `HCF-backup-${p.year}-${two(p.month)}-${two(p.day)}-${two(p.hour)}${two(p.minute)}${BACKUP_EXTENSION}`;
}

/** "HCF-backup-2026-12-monthly.hcfbak" (shop time). */
export function monthlyName(at: Date, tz: string): string {
  const p = localParts(at, tz);
  return `HCF-backup-${p.year}-${two(p.month)}-monthly${BACKUP_EXTENSION}`;
}

const DAILY_RE = /^HCF-backup-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(?:-\d+)?\.hcfbak$/;
const MONTHLY_RE = /^HCF-backup-(\d{4})-(\d{2})-monthly\.hcfbak$/;

/** The daily backups beyond the 30 newest. Other file names are never touched. */
export function dailyToRemove(names: string[], keep = KEEP_DAILY): string[] {
  return names
    .filter((n) => DAILY_RE.test(n))
    .sort()
    .reverse()
    .slice(keep);
}

/** Monthly archives older than 7 years (by their month). */
export function monthlyToRemove(
  names: string[],
  now: Date,
  tz: string,
  years = KEEP_MONTHLY_YEARS,
) {
  const p = localParts(now, tz);
  const oldest = (p.year - years) * 12 + p.month; // keep this month 7 years ago and newer
  return names.filter((n) => {
    const m = MONTHLY_RE.exec(n);
    return m ? Number(m[1]) * 12 + Number(m[2]) < oldest : false;
  });
}

export const isMonthlyName = (n: string) => MONTHLY_RE.test(n);
export const isDailyName = (n: string) => DAILY_RE.test(n);
