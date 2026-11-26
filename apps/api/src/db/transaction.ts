import { Prisma, type PrismaClient } from '../generated/prisma/client.js';

/** A Prisma client inside a transaction. Pass it to every write that belongs to the same job. */
export type Tx = Prisma.TransactionClient;

export interface TransactionOptions {
  /** How many times to try again after a collision with another transaction (default 3). */
  maxRetries?: number;
  /** Default SERIALIZABLE (docs/database-rules.md: invoices, deliveries, receipts, transfers …). */
  isolationLevel?: Prisma.TransactionIsolationLevel;
  /** How long one attempt may take, in ms (default 15 s). */
  timeoutMs?: number;
}

/** PostgreSQL codes for "two transactions collided — run it again". */
const RETRYABLE_SQLSTATES = new Set(['40001', '40P01']); // serialization failure, deadlock

/**
 * Run `work` in one database transaction. Everything inside either all happens or none of it does.
 * When PostgreSQL reports that two transactions collided (serialization failure or deadlock), the
 * whole transaction is run again, up to `maxRetries` times, after a short random pause.
 */
export async function runInTransaction<T>(
  prisma: PrismaClient,
  work: (tx: Tx) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  const maxRetries = options.maxRetries ?? 3;
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: options.isolationLevel ?? Prisma.TransactionIsolationLevel.Serializable,
        timeout: options.timeoutMs ?? 15_000,
        maxWait: 10_000,
      });
    } catch (error) {
      if (attempt >= maxRetries || !isRetryable(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20 + Math.random() * 80 * (attempt + 1)));
    }
  }
}

/** True when the error means "collided with another transaction; trying again will work". */
export function isRetryable(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') return true;
  return RETRYABLE_SQLSTATES.has(sqlStateOf(error) ?? '');
}

/** Find the PostgreSQL SQLSTATE code anywhere in an error (Prisma wraps driver errors). */
export function sqlStateOf(error: unknown, depth = 0): string | undefined {
  if (!error || typeof error !== 'object' || depth > 5) return undefined;
  const e = error as Record<string, unknown>;
  for (const key of ['originalCode', 'code']) {
    const value = e[key];
    if (typeof value === 'string' && /^[0-9A-Z]{5}$/.test(value) && !value.startsWith('P')) {
      return value;
    }
  }
  return (
    sqlStateOf(e.cause, depth + 1) ??
    sqlStateOf((e.meta as Record<string, unknown> | undefined)?.driverAdapterError, depth + 1)
  );
}
