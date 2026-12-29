/**
 * The ORDER behind an invoice (owner 2026-12-29): the order's first invoice + every invoice made by
 * an "Edit order" of it. Used by Edit order (pieces of the whole order), the invoice page and the
 * printed invoice ("Order history", "Order change for …"), and the sales list ("edited ×N").
 */
import type { Tx } from '../db/transaction.js';
import type { PrismaService } from '../prisma/prisma.service.js';

type Db = Tx | PrismaService;

/** What an edit stored for the history: the changes, and the credit used per credit note. */
export interface EditChanges {
  items: string[];
  /** "CN-15" → "329.81": part of that credit note that paid the new invoice. */
  creditUsed: Record<string, string>;
}

export function editChanges(value: unknown): EditChanges {
  const v = (value ?? {}) as Partial<EditChanges>;
  return { items: Array.isArray(v.items) ? v.items : [], creditUsed: v.creditUsed ?? {} };
}

export async function orderChain(db: Db, invoiceId: string) {
  const made = await db.orderEdit.findUnique({
    where: { newInvoiceId: invoiceId },
    select: { orderInvoiceId: true },
  });
  const orderInvoiceId = made?.orderInvoiceId ?? invoiceId;
  const edits = await db.orderEdit.findMany({
    where: { orderInvoiceId },
    orderBy: { at: 'asc' },
    include: {
      newInvoice: { select: { id: true, number: true, issuedAt: true, total: true } },
      startedFrom: { select: { id: true, number: true } },
      creditNotes: {
        orderBy: { number: 'asc' },
        select: {
          id: true,
          number: true,
          total: true,
          invoiceId: true,
          invoice: { select: { number: true } },
        },
      },
      createdBy: { select: { fullName: true } },
      approvedBy: { select: { fullName: true } },
    },
  });
  const ids = [orderInvoiceId, ...edits.flatMap((e) => (e.newInvoiceId ? [e.newInvoiceId] : []))];
  return { orderInvoiceId, edits, ids };
}

/** The ids of every invoice of the order an invoice belongs to (the original first). */
export async function orderInvoiceIds(db: Db, invoiceId: string): Promise<string[]> {
  const made = await db.orderEdit.findUnique({
    where: { newInvoiceId: invoiceId },
    select: { orderInvoiceId: true },
  });
  const orderInvoiceId = made?.orderInvoiceId ?? invoiceId;
  const edits = await db.orderEdit.findMany({
    where: { orderInvoiceId, newInvoiceId: { not: null } },
    orderBy: { at: 'asc' },
    select: { newInvoiceId: true },
  });
  return [orderInvoiceId, ...edits.map((e) => e.newInvoiceId!)];
}

/** The "Order history" box: each invoice of the order in turn, what changed, its credit notes. */
export async function orderHistory(db: Db, invoiceId: string) {
  const chain = await orderChain(db, invoiceId);
  if (chain.edits.length === 0) return null;
  const first = await db.invoice.findUniqueOrThrow({
    where: { id: chain.orderInvoiceId },
    select: { id: true, number: true, issuedAt: true, total: true },
  });
  const invoiceNumbers = [first.number, ...chain.edits.flatMap((e) => e.newInvoice?.number ?? [])];
  const latest = Math.max(...invoiceNumbers);
  return {
    orderInvoiceId: chain.orderInvoiceId,
    editedTimes: chain.edits.length,
    entries: [
      {
        invoiceId: first.id,
        number: first.number,
        at: first.issuedAt.toISOString(),
        total: first.total.toFixed(2),
        changes: ['Original order'],
        creditNotes: [] as string[],
        latest: first.number === latest,
        current: first.id === invoiceId,
      },
      ...chain.edits.map((e) => ({
        invoiceId: e.newInvoice?.id ?? null,
        number: e.newInvoice?.number ?? null,
        at: e.at.toISOString(),
        total: e.newInvoice?.total.toFixed(2) ?? null,
        changes: editChanges(e.changes).items,
        creditNotes: e.creditNotes.map((c) => `CN-${c.number} (invoice #${c.invoice.number})`),
        latest: e.newInvoice?.number === latest,
        current: e.newInvoice?.id === invoiceId,
      })),
    ],
  };
}

/** Sales list: how many times the order of each invoice was edited (only those edited). */
export async function editCounts(db: Db, invoiceIds: string[]): Promise<Map<string, number>> {
  if (invoiceIds.length === 0) return new Map();
  const made = await db.orderEdit.findMany({
    where: { newInvoiceId: { in: invoiceIds } },
    select: { newInvoiceId: true, orderInvoiceId: true },
  });
  const orderOf = new Map(invoiceIds.map((id) => [id, id]));
  for (const m of made) orderOf.set(m.newInvoiceId!, m.orderInvoiceId);
  const counts = await db.orderEdit.groupBy({
    by: ['orderInvoiceId'],
    where: { orderInvoiceId: { in: [...new Set(orderOf.values())] } },
    _count: { _all: true },
  });
  const byOrder = new Map(counts.map((c) => [c.orderInvoiceId, c._count._all]));
  const result = new Map<string, number>();
  for (const [id, order] of orderOf) {
    const n = byOrder.get(order) ?? 0;
    if (n > 0) result.set(id, n);
  }
  return result;
}
