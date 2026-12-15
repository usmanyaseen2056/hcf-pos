/**
 * Services (client 2026-12-13): Assembly, Price adjustment … sold without stock and without cost.
 * Settings → Services keeps the list; the sale screen offers the active ones (calculations §20).
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { formatMoney, money, round2, servicesKept, sum } from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { runInTransaction } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const ServiceSchema = z.object({
  name: z.string().trim().min(1, 'Write the service name').max(80),
  defaultPrice: z
    .string()
    .trim()
    .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Use an amount like 75 or 75.00'),
  isTaxable: z.boolean(),
  isActive: z.boolean().default(true),
});

@Injectable()
export class ServicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  /** All services (Settings); `activeOnly` for the sale screen. */
  async list(activeOnly: boolean) {
    const rows = await this.prisma.service.findMany({
      where: activeOnly ? { isActive: true } : {},
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    return rows.map((s) => ({
      id: s.id,
      name: s.name,
      defaultPrice: s.defaultPrice.toFixed(2),
      isTaxable: s.isTaxable,
      allowNegative: s.allowNegative,
      isActive: s.isActive,
    }));
  }

  async save(id: string | null, input: z.output<typeof ServiceSchema>, by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const same = await tx.service.findFirst({
        where: {
          name: { equals: input.name, mode: 'insensitive' },
          ...(id ? { id: { not: id } } : {}),
        },
      });
      if (same)
        throw new AppError(
          'DUPLICATE_NAME',
          `"${same.name}" is already in the list.`,
          HttpStatus.CONFLICT,
        );
      const before = id ? await tx.service.findUnique({ where: { id } }) : null;
      if (id && !before)
        throw new AppError('NOT_FOUND', 'Service not found.', HttpStatus.NOT_FOUND);
      const service = before
        ? await tx.service.update({ where: { id: before.id }, data: input })
        : await tx.service.create({ data: input });
      const values = (s: typeof service) => ({
        name: s.name,
        defaultPrice: s.defaultPrice.toFixed(2),
        taxable: s.isTaxable,
        active: s.isActive,
      });
      await this.activity.log(
        {
          action: before ? 'SERVICE_CHANGED' : 'SERVICE_ADDED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Service',
          entityId: service.id,
          details: before
            ? { name: service.name, before: values(before), after: values(service) }
            : values(service),
        },
        tx,
      );
      return { id: service.id };
    });
  }
}

interface InvoiceWithLines {
  lines: {
    lineType: string;
    description: string;
    isTaxable: boolean;
    lineTotal: { toString(): string };
    components: { allocatedAmount: { toString(): string } }[];
  }[];
}

/**
 * The invoice's service lines for a credit note (§20): what they are worth after a price taken off
 * was shared over the products (that share is already missing from the pieces' allocatedAmount).
 * Undefined when the invoice has no services.
 */
export function invoiceServices(i: InvoiceWithLines) {
  const lines = i.lines.filter((l) => l.lineType === 'SERVICE');
  if (!lines.length) return undefined;
  const products = i.lines.filter((l) => l.lineType !== 'SERVICE');
  const absorbed = sum(products.map((l) => l.lineTotal.toString())).minus(
    sum(products.flatMap((l) => l.components.map((c) => c.allocatedAmount.toString()))),
  );
  return servicesKept(
    lines.map((l) => ({ amount: l.lineTotal.toString(), taxable: l.isTaxable })),
    absorbed,
  );
}

/** Credit-note lines of a service start with this, so they are never taken for the delivery charge. */
export const SERVICE_PREFIX = 'Service: ';
const TAKEN_OFF = `${SERVICE_PREFIX}price taken off`;
const isTakenOff = (l: { lineType: string; lineTotal: { toString(): string } }) =>
  l.lineType === 'SERVICE' && money(l.lineTotal.toString()).isNegative();

type ServiceRow = InvoiceWithLines['lines'][number] & { note: string | null };

/**
 * For print: the note and GST of a cancelled order's service rows, read from the invoice, and a 0.00
 * row for a price taken off that is already inside the items' amounts (§20).
 */
export function serviceRowsForPrint(lines: ServiceRow[], rows: { description: string }[]) {
  const services = lines.filter((l) => l.lineType === 'SERVICE' && !isTakenOff(l));
  const off = lines.filter(isTakenOff);
  const details = rows.map((r) => {
    if (r.description === TAKEN_OFF)
      return {
        note: off
          .map((l) => l.note)
          .filter(Boolean)
          .join(' · '),
        taxable: off.some((l) => l.isTaxable),
      };
    const at = services.findIndex((l) => r.description === `${SERVICE_PREFIX}${l.description}`);
    if (at < 0) return { note: '', taxable: true };
    const [line] = services.splice(at, 1);
    return {
      note: [line!.note, line!.isTaxable ? null : 'No GST'].filter(Boolean).join(' · '),
      taxable: line!.isTaxable,
    };
  });
  const extra = rows.some((r) => r.description === TAKEN_OFF)
    ? []
    : off.map((l) => ({
        description: `${SERVICE_PREFIX}${l.description}`,
        note: [
          l.note,
          `${formatMoney(money(l.lineTotal.toString()).negated())} off, already taken from the items above`,
        ]
          .filter(Boolean)
          .join(' · '),
      }));
  return { details, extra };
}

/** The services' lines on the credit note of a cancelled order; they add up to `amount`. */
export function serviceCreditLines(i: InvoiceWithLines, amount: string) {
  const positive = i.lines.filter(
    (l) => l.lineType === 'SERVICE' && money(l.lineTotal.toString()).greaterThan(0),
  );
  const rows = positive.map((l) => ({
    description: `${SERVICE_PREFIX}${l.description}`,
    quantity: 1,
    amount: round2(l.lineTotal.toString()).toFixed(2),
    taxable: l.isTaxable,
  }));
  const rest = round2(money(amount).minus(sum(rows.map((r) => r.amount))));
  if (!rest.isZero())
    rows.push({
      description: TAKEN_OFF,
      quantity: 1,
      amount: rest.toFixed(2),
      taxable: i.lines.some((l) => isTakenOff(l) && l.isTaxable),
    });
  return rows;
}
