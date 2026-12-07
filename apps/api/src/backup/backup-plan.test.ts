import { describe, expect, it } from 'vitest';
import {
  backupDue,
  dailyName,
  dailyToRemove,
  lastClosing,
  monthlyName,
  monthlyToRemove,
} from './backup-plan.js';
import { backoffMs } from './drive.service.js';
import { formatBytes } from './format.js';

const TZ = 'America/Edmonton'; // UTC−6 (Alberta keeps one time all year)

describe('when a backup is due (closing time 21:00, Calgary)', () => {
  it('the latest closing: today after 21:00, yesterday before', () => {
    expect(lastClosing(new Date('2026-12-04T04:30:00Z'), '21:00', TZ).toISOString()).toBe(
      '2026-12-04T03:00:00.000Z',
    ); // 22:30 → Dec 3 21:00
    expect(lastClosing(new Date('2026-12-03T16:00:00Z'), '21:00', TZ).toISOString()).toBe(
      '2026-12-03T03:00:00.000Z',
    ); // Dec 3 10:00 → Dec 2 21:00
  });

  it('due when nothing was made since the latest closing (PC off at closing → catch-up next morning)', () => {
    const morning = new Date('2026-12-03T16:00:00Z'); // Dec 3 10:00
    expect(backupDue(null, morning, '21:00', TZ).due).toBe(true);
    expect(backupDue(new Date('2026-12-02T03:00:00Z'), morning, '21:00', TZ).due).toBe(true); // Dec 1 21:00
    expect(backupDue(new Date('2026-12-03T04:01:00Z'), morning, '21:00', TZ).due).toBe(false); // Dec 2 22:01
  });
});

describe('names and what is kept (30 daily, monthly for 7 years)', () => {
  it('names in shop time', () => {
    expect(dailyName(new Date('2026-12-04T03:05:00Z'), TZ)).toBe(
      'HCF-backup-2026-12-03-2105.hcfbak',
    );
    expect(monthlyName(new Date('2026-12-01T05:00:00Z'), TZ)).toBe(
      'HCF-backup-2026-11-monthly.hcfbak',
    );
  });

  it('keeps the 30 newest daily backups; other files are never touched', () => {
    const names = Array.from({ length: 33 }, (_, i) =>
      `HCF-backup-2026-11-${String(i + 1).padStart(2, '0')}-2100.hcfbak`
        .replace('-11-31', '-12-01')
        .replace('-11-32', '-12-02')
        .replace('-11-33', '-12-03'),
    );
    names.push('notes.txt', 'HCF-backup-2026-11-30-2100-2.hcfbak');
    const gone = dailyToRemove(names);
    expect(gone).toEqual([
      'HCF-backup-2026-11-04-2100.hcfbak',
      'HCF-backup-2026-11-03-2100.hcfbak',
      'HCF-backup-2026-11-02-2100.hcfbak',
      'HCF-backup-2026-11-01-2100.hcfbak',
    ]);
  });

  it('monthly archives older than 7 years go', () => {
    const now = new Date('2026-12-03T18:00:00Z');
    expect(
      monthlyToRemove(
        [
          'HCF-backup-2019-11-monthly.hcfbak',
          'HCF-backup-2019-12-monthly.hcfbak',
          'HCF-backup-2026-11-monthly.hcfbak',
          'x.hcfbak',
        ],
        now,
        TZ,
      ),
    ).toEqual(['HCF-backup-2019-11-monthly.hcfbak']);
  });
});

describe('uploads wait longer after each failure', () => {
  it('1, 2, 4, 8, 16, 30, 30 minutes', () => {
    expect([1, 2, 3, 4, 5, 6, 9].map((a) => backoffMs(a) / 60_000)).toEqual([
      1, 2, 4, 8, 16, 30, 30,
    ]);
  });
  it('sizes for people', () => {
    expect([0, 2048, 48 * 1024 ** 2, 1.25 * 1024 ** 3].map(formatBytes)).toEqual([
      '0 bytes',
      '2 KB',
      '48 MB',
      '1.3 GB',
    ]);
  });
});
