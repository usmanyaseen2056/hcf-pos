import { describe, expect, it } from 'vitest';
import { FixedWindowRateLimiter } from './rate-limit.js';

describe('fixed-window rate limiter', () => {
  it('limits a key for the window and allows it again after expiry', () => {
    let now = 1_000;
    const limiter = new FixedWindowRateLimiter(2, 60_000, () => now);
    expect(limiter.allow('192.168.1.20')).toBe(true);
    expect(limiter.allow('192.168.1.20')).toBe(true);
    expect(limiter.allow('192.168.1.20')).toBe(false);
    expect(limiter.allow('192.168.1.21')).toBe(true);
    now += 60_000;
    expect(limiter.allow('192.168.1.20')).toBe(true);
  });
});
