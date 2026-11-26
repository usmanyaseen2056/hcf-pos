import type { CounterKey } from '../generated/prisma/enums.js';
import type { Tx } from './transaction.js';

export interface DocumentNumber {
  /** The plain number stored on the document, e.g. 184. */
  number: number;
  /** "" for invoices, "Q-", "E-", "CN-" … */
  prefix: string;
  /** What people see: "184", "Q-41". */
  label: string;
}

/**
 * Take the next number for a document type (calculations.md §12, CLAUDE.md rule 5).
 *
 * Must be called with the SAME transaction that creates the document. The UPDATE locks the
 * counter row until that transaction ends, so two PCs can never get the same number; and if the
 * transaction fails, the counter goes back too, so a number is never skipped.
 */
export async function nextNumber(tx: Tx, key: CounterKey): Promise<DocumentNumber> {
  const rows = await tx.$queryRaw<{ number: number; prefix: string }[]>`
    UPDATE "DocumentCounter"
    SET "nextNumber" = "nextNumber" + 1
    WHERE "key" = ${key}::"CounterKey"
    RETURNING "nextNumber" - 1 AS "number", "prefix"`;
  const row = rows[0];
  if (!row)
    throw new Error(`Document counter ${key} is missing. Run the base seed (pnpm db:seed).`);
  return { number: row.number, prefix: row.prefix, label: `${row.prefix}${row.number}` };
}
