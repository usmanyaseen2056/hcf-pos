/**
 * DEMO seed, part 4 (Phase 09) — sample expenses and tasks so the Expenses, Reports and Tasks
 * screens are not empty. All dated TODAY (shop time), so "Today", "This week" and "This month"
 * always show them, whatever day "pnpm db:seed" runs:
 *  - Store purchase "Light bulbs & extension cords" 46.80 (GST 2.23), card, by the Owner;
 *  - Fuel "Delivery van" 84.20 (GST 4.01), card, by Maria;
 *  - Repairs & maintenance "Fix showroom door" 260.00 (GST 12.38), e-Transfer, by the Owner.
 *    Together 391.00, GST 18.62 → 372.38 lowers net profit (calculations.md §14, §17).
 *  - Tasks: Maria → Ayesha "Call Sarah Thompson to confirm Tuesday delivery" (#183, due today);
 *    Owner → Maria "Check the scratch on the returned Aria chair" (in progress, due tomorrow);
 *    Maria → Bilal "Count dining chairs in back room" (done).
 * Only "pnpm db:seed" runs it. Runs once.
 */
import { gstIncluded } from '@hcf/core';
import { DEFAULT_TIME_ZONE, shopDate } from '../common/shop-time.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { DemoSeedRefusedError } from './demo.js';

const NOTE = '(sample)';

export const DEMO_EXPENSES = [
  {
    category: 'Store purchase',
    note: 'Light bulbs & extension cords',
    amount: '46.80',
    paidWith: 'CARD',
    by: 'owner',
  },
  { category: 'Fuel', note: 'Delivery van', amount: '84.20', paidWith: 'CARD', by: 'maria' },
  {
    category: 'Repairs & maintenance',
    note: 'Fix showroom door',
    amount: '260.00',
    paidWith: 'ETRANSFER',
    by: 'owner',
  },
] as const;

export async function seedDemoOffice(prisma: PrismaClient, env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV === 'production') throw new DemoSeedRefusedError();
  if (await prisma.expense.findFirst({ where: { note: { endsWith: NOTE } } })) return;
  const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
  const today = shopDate(new Date(), settings?.timeZone || DEFAULT_TIME_ZONE);
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 24 * 3600 * 1000);
  const user = (username: string) => prisma.user.findUniqueOrThrow({ where: { username } });
  const [owner, maria, ayesha, bilal] = await Promise.all(
    ['owner', 'maria', 'ayesha', 'bilal'].map(user),
  );
  const sample183 = await prisma.invoice.findFirst({
    where: { notes: { startsWith: 'Sample sale' }, customer: { firstName: 'Sarah' } },
  });
  const byName = { owner: owner!.id, maria: maria!.id };
  await prisma.$transaction(async (tx) => {
    for (const e of DEMO_EXPENSES) {
      const category = await tx.expenseCategory.findUniqueOrThrow({ where: { name: e.category } });
      await tx.expense.create({
        data: {
          date: new Date(`${today}T00:00:00Z`),
          categoryId: category.id,
          amountTotal: e.amount,
          gstAmount: gstIncluded(e.amount, '5').toFixed(2),
          paidWith: e.paidWith,
          note: `${e.note} ${NOTE}`,
          createdById: byName[e.by],
        },
      });
    }
    await tx.task.create({
      data: {
        title: 'Call Sarah Thompson to confirm Tuesday delivery',
        createdById: maria!.id,
        assigneeId: ayesha!.id,
        dueDate: new Date(`${today}T00:00:00Z`),
        invoiceId: sample183?.id ?? null,
        customerId: sample183?.customerId ?? null,
      },
    });
    await tx.task.create({
      data: {
        title: 'Check the scratch on the returned Aria chair',
        details: 'Decide: back to sellable or clearance.',
        status: 'IN_PROGRESS',
        createdById: owner!.id,
        assigneeId: maria!.id,
        dueDate: tomorrow,
      },
    });
    await tx.task.create({
      data: {
        title: 'Count dining chairs in back room',
        status: 'DONE',
        completedAt: new Date(),
        createdById: maria!.id,
        assigneeId: bilal!.id,
        dueDate: new Date(`${today}T00:00:00Z`),
      },
    });
  });
}
