/**
 * The screens show Calgary time whatever the computer's own clock setting is (CLAUDE.md rules 12,
 * 16). Alberta keeps UTC−6 all year since 2026, so 20:47 UTC on 20 December 2026 is 14:47 there.
 */
import { shopDate, shopDateTime } from '@hcf/core';
import { afterAll, describe, expect, it } from 'vitest';
import { formatDateTime, formatLongDate, greeting } from './time';

const AFTERNOON = new Date('2026-12-20T20:47:00Z');
/** 11:30 pm in Calgary on Sunday 20 December = Monday 21 December 05:30 UTC. */
const LATE = new Date('2026-12-21T05:30:00Z');
const computerZone = process.env.TZ;

afterAll(() => {
  if (computerZone === undefined) delete process.env.TZ;
  else process.env.TZ = computerZone;
});

describe.each([
  ['Asia/Karachi', -300],
  ['America/Chicago', 360],
])('screen times with the computer set to %s', (zone, offset) => {
  it('really runs in that zone', () => {
    process.env.TZ = zone;
    expect(AFTERNOON.getTimezoneOffset()).toBe(offset);
  });

  it('20:47 UTC on 2026-12-20 shows as 2:47 PM Calgary time', () => {
    process.env.TZ = zone;
    expect(formatDateTime(AFTERNOON)).toBe('Dec 20, 2026, 2:47 PM');
    expect(formatDateTime(AFTERNOON, 'America/Edmonton')).toBe('Dec 20, 2026, 2:47 PM');
    expect(shopDateTime(AFTERNOON, 'America/Edmonton')).toBe('2026-12-20 14:47');
    expect(greeting(AFTERNOON)).toBe('Good afternoon');
  });

  it('11:30 pm Calgary time is still Sunday 20 December', () => {
    process.env.TZ = zone;
    expect(shopDate(LATE, 'America/Edmonton')).toBe('2026-12-20');
    expect(formatLongDate(LATE)).toBe('Sunday, December 20, 2026');
    expect(formatDateTime(LATE)).toBe('Dec 20, 2026, 11:30 PM');
    expect(greeting(LATE)).toBe('Good evening');
  });
});
