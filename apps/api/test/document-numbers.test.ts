/**
 * calculations.md §12 — document numbers, with real commits on several connections at once.
 * Runs on the test database, which is recreated for every test run.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nextNumber } from '../src/db/document-numbers.js';
import { runInTransaction, type Tx } from '../src/db/transaction.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createPrismaClient } from '../src/prisma/create-prisma-client.js';
import { testDatabaseUrl } from './support/test-database.js';

let prisma: PrismaClient;
let customerId: string;
let userId: string;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Invoice 3.1 (1,776.71) with the given number. */
function createInvoice(tx: Tx, number: number) {
  return tx.invoice.create({
    data: {
      number,
      paymentDueDate: new Date('2099-01-01'),
      customerId,
      createdById: userId,
      itemsTotal: '1648.00',
      discountTotal: '34.90',
      deliveryCharge: '79.00',
      subtotal: '1692.10',
      taxRatePct: '5.0000',
      taxTotal: '84.61',
      total: '1776.71',
    },
  });
}

/** One sale: take the next invoice number, hold it a moment (like a real sale), save the invoice. */
function sale(): Promise<number> {
  return runInTransaction(prisma, async (tx) => {
    const { number } = await nextNumber(tx, 'INVOICE');
    await sleep(100);
    await createInvoice(tx, number);
    return number;
  });
}

async function invoiceCounter(): Promise<number> {
  return (await prisma.documentCounter.findUniqueOrThrow({ where: { key: 'INVOICE' } })).nextNumber;
}

beforeAll(async () => {
  prisma = createPrismaClient(testDatabaseUrl());
  const s = randomUUID().slice(0, 8);
  const role = await prisma.role.create({ data: { name: `Numbers ${s}` } });
  userId = (
    await prisma.user.create({
      data: { fullName: 'Till', username: `till_${s}`, passwordHash: 'x', roleId: role.id },
    })
  ).id;
  customerId = (
    await prisma.customer.create({ data: { firstName: 'Sarah', lastName: 'Thompson' } })
  ).id;
  await prisma.documentCounter.upsert({
    where: { key: 'INVOICE' },
    update: { nextNumber: 184 },
    create: { key: 'INVOICE', prefix: '', nextNumber: 184 },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('§12 document numbers (real database, real commits)', () => {
  it('12.1 counter at 184, two invoices at the same time from two connections → 184 and 185, no duplicate, no gap', async () => {
    const numbers = await Promise.all([sale(), sale()]);
    expect(numbers.sort((a, b) => a - b)).toEqual([184, 185]);
    expect(await invoiceCounter()).toBe(186);
    const saved = await prisma.invoice.findMany({ where: { number: { in: [184, 185] } } });
    expect(saved).toHaveLength(2);
  });

  it('12.1 (three PCs at once) → 186, 187, 188 in one sequence', async () => {
    const numbers = await Promise.all([sale(), sale(), sale()]);
    expect(numbers.sort((a, b) => a - b)).toEqual([186, 187, 188]);
    expect(await invoiceCounter()).toBe(189);
  });

  it('12.2 invoice transaction fails after taking a number → number is not used; the next invoice still gets it', async () => {
    const before = await invoiceCounter();
    await expect(
      runInTransaction(prisma, async (tx) => {
        const { number } = await nextNumber(tx, 'INVOICE');
        await createInvoice(tx, number);
        throw new Error('Card declined');
      }),
    ).rejects.toThrow('Card declined');

    expect(await invoiceCounter()).toBe(before);
    expect(await prisma.invoice.count({ where: { number: before } })).toBe(0);

    expect(await sale()).toBe(before);
    expect(await invoiceCounter()).toBe(before + 1);
  });

  it('numbers carry their prefix (Q-41) and a missing counter is reported clearly', async () => {
    await prisma.documentCounter.upsert({
      where: { key: 'QUOTATION' },
      update: { nextNumber: 41 },
      create: { key: 'QUOTATION', prefix: 'Q-', nextNumber: 41 },
    });
    const quote = await runInTransaction(prisma, (tx) => nextNumber(tx, 'QUOTATION'));
    expect(quote).toEqual({ number: 41, prefix: 'Q-', label: 'Q-41' });

    await prisma.$executeRaw`DELETE FROM "DocumentCounter" WHERE key = 'SUPPLIER_RETURN'`;
    await expect(
      runInTransaction(prisma, (tx) => nextNumber(tx, 'SUPPLIER_RETURN')),
    ).rejects.toThrow(/SUPPLIER_RETURN is missing/);
  });
});
