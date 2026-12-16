/**
 * Customers (SRS 4): search, add (also from the sale screen), duplicate warning, Canadian
 * addresses, and the profile with history, balance owed and store credit.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { formatPhone, money, normalizePostalCode, phoneDigits, round2, sum } from '@hcf/core';
import { z } from 'zod';
import { ActivityService, changedFields } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { quoteLabel, quoteName } from './doc-labels.js';
import { AppError } from '../common/app-error.js';
import { runInTransaction, type Tx } from '../db/transaction.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const AddressSchema = z.object({
  id: z.uuid().optional(),
  label: z.string().trim().min(1).max(40).default('Home'),
  line1: z.string().trim().min(1, 'Write the street address').max(120),
  line2: text(120),
  city: z.string().trim().min(1, 'Write the city').max(60),
  province: z.string().trim().length(2).default('AB'),
  postalCode: z.string().trim().max(10),
  isDefault: z.boolean().default(false),
});

export const CustomerSchema = z.object({
  firstName: z.string().trim().min(1, 'Write the first name').max(60),
  lastName: text(60),
  phone: text(30),
  email: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .transform((v) => (v ? v.toLowerCase() : null))
    .refine((v) => v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Write a valid email'),
  type: z.enum(['WALK_IN', 'REGULAR', 'CREDIT']).default('REGULAR'),
  creditLimit: z
    .string()
    .trim()
    .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Use an amount like 2000.00')
    .nullish()
    .transform((v) => v || null),
  marketingConsent: z.boolean().default(false),
  notes: text(1000),
  isActive: z.boolean().default(true),
  addresses: z.array(AddressSchema).max(10).default([]),
});
export type CustomerInput = z.output<typeof CustomerSchema>;

const invalid = (message: string, path?: string) =>
  new AppError(
    'VALIDATION_FAILED',
    message,
    HttpStatus.BAD_REQUEST,
    path ? [{ path, message }] : undefined,
  );

export const customerName = (c: { firstName: string; lastName: string | null }) =>
  [c.firstName, c.lastName].filter(Boolean).join(' ');

/** What is still owed on an invoice (never below 0): total − credited − paid. */
export const invoiceOwing = (i: {
  total: Prisma.Decimal;
  amountCredited: Prisma.Decimal;
  amountPaid: Prisma.Decimal;
}) => {
  const owing = round2(
    money(i.total.toString()).minus(i.amountCredited.toString()).minus(i.amountPaid.toString()),
  );
  return owing.isNegative() ? round2('0') : owing;
};

/** The most customers a search shows. */
const SEARCH_LIMIT = 100;

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  /**
   * Search (client 2026-12-11): A→Z by name. "M" finds customers whose first OR last name starts
   * with M; name matches first, then phone / email, then (3+ letters) names containing it or
   * spelled closely (pg_trgm, similarity 0.3). Active only; old walk-in records are hidden.
   *
   * Asked in those three steps, and a later step only while the list has room: customers of an
   * earlier step always come first, so the answer is the same as asking everything at once. Each
   * step uses an index (migration customer_search_indexes), so keep the expressions as they are.
   */
  async search(q: string, options: { addresses?: boolean } = {}) {
    const term = q.trim().toLowerCase();
    const digits = phoneDigits(term);
    const like = term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
    const fullName = Prisma.sql`lower("firstName" || ' ' || coalesce("lastName", ''))`;
    const startsWith = term
      ? Prisma.sql`lower("firstName") LIKE ${`${like}%`} OR lower("lastName") LIKE ${`${like}%`}
          OR ${fullName} LIKE ${`${like}%`}`
      : Prisma.sql`true`;
    const phoneOrEmail: Prisma.Sql[] = [];
    if (digits.length >= 3)
      phoneOrEmail.push(
        Prisma.sql`regexp_replace(coalesce(phone, ''), '\\D', '', 'g') LIKE ${`%${digits}%`}`,
      );
    if (term.length >= 3)
      phoneOrEmail.push(Prisma.sql`lower(coalesce(email, '')) LIKE ${`%${like}%`}`);
    const similar = Prisma.sql`${fullName} LIKE ${`%${like}%`} OR ${fullName} % ${term}
      OR lower("firstName") % ${term} OR lower(coalesce("lastName", '')) % ${term}`;

    const shown = Prisma.sql`"isActive" AND "mergedIntoId" IS NULL AND type <> 'WALK_IN'`;
    const byName = Prisma.sql`lower("firstName"), lower(coalesce("lastName", '')), id`;
    const ask = (matches: Prisma.Sql) => this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Customer" WHERE ${shown} AND (${matches})
      ORDER BY ${byName} LIMIT ${SEARCH_LIMIT}`;
    /**
     * "Contains / spelled closely" matches either thousands or a handful, and PostgreSQL cannot tell
     * which. Thousands: the start of the list already fills the answer. A handful: the text index
     * finds them all (MATERIALIZED = find first, sort after; not a walk through every customer).
     */
    const askLoosely = async (matches: Prisma.Sql): Promise<{ id: string }[]> => {
      const start = await this.prisma.$queryRaw<{ id: string }[]>`
        WITH start AS MATERIALIZED (
          SELECT id, "firstName", "lastName" FROM "Customer" WHERE ${shown}
          ORDER BY ${byName} LIMIT 2000)
        SELECT id FROM start WHERE ${matches} ORDER BY ${byName} LIMIT ${SEARCH_LIMIT}`;
      if (start.length === SEARCH_LIMIT) return start;
      return this.prisma.$queryRaw<{ id: string }[]>`
        WITH found AS MATERIALIZED (
          SELECT id, "firstName", "lastName" FROM "Customer" WHERE ${shown} AND (${matches}))
        SELECT id FROM found ORDER BY ${byName} LIMIT ${SEARCH_LIMIT}`;
    };

    const steps: (() => Promise<{ id: string }[]>)[] = [() => ask(startsWith)];
    if (phoneOrEmail.length) steps.push(() => ask(Prisma.join(phoneOrEmail, ' OR ')));
    if (term.length >= 3) steps.push(() => askLoosely(similar));
    // The Customers page also finds a street, city or postal code (owner 2026-12-16), after the
    // matches above, so the sale screen's search is unchanged.
    if (options.addresses && term.length >= 3) {
      const compact = like.replace(/\s+/g, '');
      steps.push(
        () => this.prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Customer" c WHERE ${shown} AND EXISTS (
          SELECT 1 FROM "CustomerAddress" a WHERE a."customerId" = c.id AND (
            lower(a.line1 || ' ' || coalesce(a.line2, '') || ' ' || a.city || ' ' || a."postalCode") LIKE ${`%${like}%`}
            OR replace(lower(a."postalCode"), ' ', '') LIKE ${`%${compact}%`}))
        ORDER BY ${byName} LIMIT ${SEARCH_LIMIT}`,
      );
    }
    // Each step gives a full list: at most `found.size` of them are repeats of earlier steps.
    const found = new Set<string>();
    for (const step of steps) {
      if (found.size >= SEARCH_LIMIT) break;
      for (const r of await step()) found.add(r.id);
    }
    const ids = [...found].slice(0, SEARCH_LIMIT);
    const customers = await this.prisma.customer.findMany({
      where: { id: { in: ids } },
      include: { addresses: { orderBy: { isDefault: 'desc' } } },
    });
    const byId = new Map(customers.map((c) => [c.id, c]));
    return ids.flatMap((id) => {
      const c = byId.get(id);
      return c ? [this.summary(c)] : [];
    });
  }

  private summary(c: Prisma.CustomerGetPayload<{ include: { addresses: true } }>) {
    return {
      id: c.id,
      name: customerName(c),
      firstName: c.firstName,
      lastName: c.lastName,
      phone: c.phone,
      email: c.email,
      type: c.type,
      creditLimit: c.creditLimit?.toFixed(2) ?? null,
      isActive: c.isActive,
      addresses: c.addresses.map((a) => ({
        id: a.id,
        label: a.label,
        line1: a.line1,
        line2: a.line2,
        city: a.city,
        province: a.province,
        postalCode: a.postalCode,
        isDefault: a.isDefault,
        text: addressText(a),
      })),
    };
  }

  /** Customers with the same phone number or email (the "already exists" warning). */
  async duplicates(phone: string | null, email: string | null, exceptId?: string) {
    const digits = phone ? phoneDigits(phone) : '';
    if (digits.length < 7 && !email) return [];
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Customer"
      WHERE "isActive" AND "mergedIntoId" IS NULL AND type <> 'WALK_IN' AND id::text <> ${exceptId ?? ''}
        AND ((${digits.length >= 7} AND regexp_replace(coalesce(phone,''), '\\D', '', 'g') LIKE ${`%${digits}`})
          OR (${!!email} AND lower(coalesce(email,'')) = ${email ?? ''}))
      LIMIT 5`;
    const list = await this.prisma.customer.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      include: { addresses: true },
    });
    return list.map((c) => this.summary(c));
  }

  /** The profile: details, balance owed, store credit, total purchases and history. */
  async profile(id: string) {
    const c = await this.prisma.customer.findUnique({
      where: { id },
      include: { addresses: { orderBy: { isDefault: 'desc' } } },
    });
    if (!c) throw new AppError('NOT_FOUND', 'Customer not found.', HttpStatus.NOT_FOUND);
    const [invoices, payments, credit, estimates, quotations] = await Promise.all([
      this.prisma.invoice.findMany({ where: { customerId: id }, orderBy: { issuedAt: 'desc' } }),
      this.prisma.payment.findMany({ where: { customerId: id }, orderBy: { receivedAt: 'desc' } }),
      this.prisma.storeCreditTransaction.aggregate({
        where: { customerId: id },
        _sum: { amount: true },
      }),
      this.prisma.estimate.findMany({ where: { customerId: id }, orderBy: { issuedAt: 'desc' } }),
      this.prisma.quotation.findMany({ where: { customerId: id }, orderBy: { issuedAt: 'desc' } }),
    ]);
    const open = invoices.filter((i) => i.status !== 'CANCELLED');
    const owing = open.map(invoiceOwing);
    const history = [
      ...invoices.map((i) => ({
        at: i.issuedAt.toISOString(),
        kind: 'INVOICE' as const,
        id: i.id,
        label: `#${i.number}`,
        amount: i.total.toFixed(2),
        status:
          i.status === 'CANCELLED'
            ? 'Cancelled'
            : invoiceOwing(i).isZero()
              ? 'Paid'
              : `Balance ${invoiceOwing(i).toFixed(2)}`,
      })),
      ...payments.map((p) => ({
        at: p.receivedAt.toISOString(),
        kind: 'PAYMENT' as const,
        id: p.id,
        label: `Payment R-${p.number} · ${methodLabel(p.method)}`,
        amount: p.amount.negated().toFixed(2),
        status:
          p.status === 'PENDING_VERIFICATION'
            ? 'Pending'
            : p.status === 'VOID'
              ? 'Void'
              : 'Received',
      })),
      ...estimates.map((e) => ({
        at: e.issuedAt.toISOString(),
        kind: 'ESTIMATE' as const,
        id: e.id,
        label: `Old estimate E-${e.number}`,
        amount: e.estTotal.toFixed(2),
        status: e.status,
      })),
      ...quotations.map((q) => ({
        at: q.issuedAt.toISOString(),
        kind: 'QUOTATION' as const,
        id: q.id,
        label: `${quoteName(q)} ${quoteLabel(q)}`,
        amount: q.total.toFixed(2),
        status: q.status,
      })),
    ].sort((a, b) => b.at.localeCompare(a.at));
    return {
      ...this.summary(c),
      marketingConsent: c.marketingConsent,
      notes: c.notes,
      since: c.createdAt.toISOString(),
      balanceOwed: round2(sum(owing)).toFixed(2),
      openInvoices: owing.filter((o) => o.greaterThan(0)).length,
      storeCredit: round2(credit._sum.amount?.toString() ?? '0').toFixed(2),
      totalPurchases: round2(sum(open.map((i) => i.total.toString()))).toFixed(2),
      history,
    };
  }

  /** Store credit the customer can spend (Σ of their store-credit transactions). */
  async storeCredit(tx: Tx, customerId: string) {
    const r = await tx.storeCreditTransaction.aggregate({
      where: { customerId },
      _sum: { amount: true },
    });
    return round2(r._sum.amount?.toString() ?? '0');
  }

  async save(id: string | null, input: CustomerInput, by: AuthContext) {
    const addresses = input.addresses.map((a, i) => {
      const postal = normalizePostalCode(a.postalCode);
      if (!postal)
        throw invalid(
          `Postal code "${a.postalCode}" must look like A1A 1A1 (e.g. T2X 0A1).`,
          `addresses.${i}.postalCode`,
        );
      return { ...a, postalCode: postal };
    });
    if (addresses.length && !addresses.some((a) => a.isDefault)) addresses[0]!.isDefault = true;
    // Client 2026-12-11: no walk-ins; every new customer has a name and a phone number.
    if (!id && input.type === 'WALK_IN')
      throw invalid('Choose Regular or Credit: walk-in customers are no longer used.', 'type');
    if (!id && phoneDigits(input.phone ?? '').length < 7)
      throw invalid('Write the phone number (at least 7 digits).', 'phone');
    if (input.type === 'CREDIT' && !input.creditLimit) {
      // A credit customer without a limit is allowed: the limit is only a warning (Phase 05 decision).
    }
    const data = {
      firstName: input.firstName,
      lastName: input.lastName,
      phone: input.phone ? formatPhone(input.phone) : null,
      email: input.email,
      type: input.type,
      creditLimit: input.type === 'CREDIT' ? input.creditLimit : null,
      marketingConsent: input.marketingConsent,
      notes: input.notes,
      isActive: input.isActive,
    };
    return runInTransaction(this.prisma, async (tx) => {
      const before = id ? await tx.customer.findUnique({ where: { id } }) : null;
      if (id && !before)
        throw new AppError('NOT_FOUND', 'Customer not found.', HttpStatus.NOT_FOUND);
      // Old walk-in records keep their type; nobody else becomes one.
      if (before && input.type === 'WALK_IN' && before.type !== 'WALK_IN')
        throw invalid('Choose Regular or Credit: walk-in customers are no longer used.', 'type');
      const customer = before
        ? await tx.customer.update({
            where: { id: before.id },
            data: {
              ...data,
              consentAt:
                data.marketingConsent && !before.marketingConsent ? new Date() : before.consentAt,
            },
          })
        : await tx.customer.create({
            data: { ...data, consentAt: data.marketingConsent ? new Date() : null },
          });
      // Addresses: update the ones sent with an id, add new ones. Addresses used by a delivery stay.
      const existing = await tx.customerAddress.findMany({ where: { customerId: customer.id } });
      for (const a of addresses) {
        const row = {
          label: a.label,
          line1: a.line1,
          line2: a.line2,
          city: a.city,
          province: a.province.toUpperCase(),
          postalCode: a.postalCode,
          isDefault: a.isDefault,
        };
        if (a.id && existing.some((e) => e.id === a.id)) {
          await tx.customerAddress.update({ where: { id: a.id }, data: row });
        } else {
          await tx.customerAddress.create({ data: { ...row, customerId: customer.id } });
        }
      }
      await this.activity.log(
        {
          action: before ? 'CUSTOMER_UPDATED' : 'CUSTOMER_CREATED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Customer',
          entityId: customer.id,
          details: before
            ? {
                customer: customerName(customer),
                changes: changedFields(before, data) as Prisma.InputJsonValue,
              }
            : { customer: customerName(customer), type: customer.type },
        },
        tx,
      );
      return { id: customer.id };
    });
  }
}

export function methodLabel(method: string): string {
  return (
    {
      CARD: 'Card',
      ETRANSFER: 'e-Transfer',
      CASH: 'Cash',
      STORE_CREDIT: 'Store credit',
      FINANCE: 'Finance',
    }[method] ?? method
  );
}

export function addressText(a: {
  line1: string;
  line2: string | null;
  city: string;
  province: string;
  postalCode: string;
}): string {
  return [a.line1, a.line2, `${a.city}, ${a.province} ${a.postalCode}`].filter(Boolean).join(', ');
}
