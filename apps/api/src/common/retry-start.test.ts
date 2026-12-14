import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { retryStart } from './retry-start.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('retryStart', () => {
  it('tries again every minute until it works, then stops trying', async () => {
    const start = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('database not ready'))
      .mockRejectedValueOnce(new Error('database not ready'))
      .mockResolvedValue();
    const onError = vi.fn();
    await retryStart(start, onError).first;
    expect(start).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(start).toHaveBeenCalledTimes(3);
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('does not try again after stop()', async () => {
    const start = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('no'));
    const r = retryStart(start, () => undefined);
    await r.first;
    r.stop();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(start).toHaveBeenCalledTimes(1);
  });
});
