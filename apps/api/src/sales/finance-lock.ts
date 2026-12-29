/**
 * Finance sales (client 2026-12-11, calculations §19): no returns or refunds; only the Owner (PIN)
 * may allow one, as store credit only.
 *
 * Owner 2026-12-29 (Q5): an invoice paid with value that came from a Finance sale — the credit of an
 * exchange or of an "Edit order" used on the new invoice — is treated as a Finance sale too, so the
 * money of a Finance sale can never come back as card or cash by going through a new invoice.
 */
import type { Tx } from '../db/transaction.js';
import type { PrismaService } from '../prisma/prisma.service.js';

type Db = Tx | PrismaService;

/** The invoices whose credit paid this one (exchange, or an order edit's credit used on it). */
async function creditFrom(db: Db, invoiceId: string): Promise<string[]> {
  const [exchanges, edit] = await Promise.all([
    db.exchange.findMany({
      where: { newInvoiceId: invoiceId },
      select: { creditNote: { select: { invoiceId: true } } },
    }),
    db.orderEdit.findUnique({
      where: { newInvoiceId: invoiceId },
      select: { creditPaymentId: true, creditNotes: { select: { invoiceId: true } } },
    }),
  ]);
  return [
    ...exchanges.map((e) => e.creditNote.invoiceId),
    ...(edit?.creditPaymentId ? edit.creditNotes.map((c) => c.invoiceId) : []),
  ];
}

/** True when the invoice has a confirmed Finance payment, or was paid with a Finance sale's value. */
export async function isFinanceLocked(
  db: Db,
  invoiceId: string,
  seen: Set<string> = new Set(),
): Promise<boolean> {
  if (seen.has(invoiceId)) return false;
  seen.add(invoiceId);
  const finance = await db.paymentAllocation.count({
    where: { invoiceId, payment: { method: 'FINANCE', status: 'CONFIRMED' } },
  });
  if (finance > 0) return true;
  for (const from of await creditFrom(db, invoiceId))
    if (await isFinanceLocked(db, from, seen)) return true;
  return false;
}
