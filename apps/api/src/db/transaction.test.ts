import { describe, expect, it } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { isRetryable, sqlStateOf } from './transaction.js';

describe('which database errors are worth retrying', () => {
  it('retries serialization failures and deadlocks, however Prisma wraps them', () => {
    expect(
      isRetryable(
        new Prisma.PrismaClientKnownRequestError('conflict', { code: 'P2034', clientVersion: 'x' }),
      ),
    ).toBe(true);
    expect(isRetryable({ cause: { originalCode: '40001' } })).toBe(true);
    expect(
      isRetryable({ meta: { driverAdapterError: { cause: { originalCode: '40P01' } } } }),
    ).toBe(true);
  });

  it('does not retry real problems (rule violations, missing data)', () => {
    expect(isRetryable(new Error('Card declined'))).toBe(false);
    expect(isRetryable({ cause: { originalCode: '23514' } })).toBe(false); // check violation
    expect(
      isRetryable(
        new Prisma.PrismaClientKnownRequestError('missing', { code: 'P2025', clientVersion: 'x' }),
      ),
    ).toBe(false);
    expect(isRetryable(null)).toBe(false);
  });

  it('finds the PostgreSQL code but ignores Prisma P-codes', () => {
    expect(sqlStateOf({ code: 'P2002' })).toBeUndefined();
    expect(sqlStateOf({ code: '23505' })).toBe('23505');
    expect(sqlStateOf('text')).toBeUndefined();
  });
});
