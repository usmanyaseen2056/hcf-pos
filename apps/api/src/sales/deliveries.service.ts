/**
 * Deliveries and customer pickups (SRS 5.5): scheduled per invoice with date, window, address,
 * items, delivery person and driver pay; a day view; statuses with history; and "mark delivered"
 * as ONE transaction: stock out of the chosen location, reservations fulfilled, the balance
 * collected (a payment), and a "Delivery payment" expense for the driver pay, linked to the invoice.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { addDays, money, round2, columnDay, dayColumn, shopDate } from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { nextNumber } from '../db/document-numbers.js';
import { runInTransaction, type Tx } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StockService } from '../stock/stock.service.js';
import { addressText, customerName, invoiceOwing } from './customers.service.js';
import {
  PaymentSchema,
  PaymentsService,
  type PaymentInput,
  type PaymentResult,
  type SplitInput,
} from './payments.service.js';
import { requireBusiness } from '../settings/require-business.js';
import { orderInvoiceIds } from './order-chain.js';
import { LIVE } from './invoice-version.js';

const moneyText = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Use an amount like 60 or 60.00');
const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 10:00')
  .nullish()
  .transform((v) => v || null);
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const items = z
  .array(z.object({ componentId: z.uuid(), quantity: z.number().int().min(1).max(1000) }))
  .min(1, 'Choose at least one item')
  .max(200);

export const ScheduleSchema = z.object({
  type: z.enum(['DELIVERY', 'PICKUP']).default('DELIVERY'),
  date: z.iso.date().nullish(),
  windowStart: time,
  windowEnd: time,
  addressId: z.uuid().nullish(),
  instructions: text(500),
  fromLocationId: z.uuid().nullish(),
  deliveryPersonId: z.uuid().nullish(),
  driverPay: moneyText.nullish(),
  items,
});
export type ScheduleInput = z.output<typeof ScheduleSchema>;

export const UpdateDeliverySchema = z.object({
  date: z.iso.date().nullish(),
  windowStart: time,
  windowEnd: time,
  addressId: z.uuid().nullish(),
  instructions: text(500),
  fromLocationId: z.uuid().nullish(),
  deliveryPersonId: z.uuid().nullish(),
  driverPay: moneyText.nullish(),
  status: z.enum(['SCHEDULED', 'OUT_FOR_DELIVERY', 'FAILED']).nullish(),
  note: text(300),
});

export const DoneSchema = z.object({
  items,
  receivedByName: z.string().trim().min(1, 'Write who received the items').max(80),
  fromLocationId: z.uuid().nullish(),
  deliveryPersonId: z.uuid().nullish(),
  driverPay: moneyText.nullish(),
  /** Save the driver pay as a "Delivery payment" expense (default yes). */
  payDriver: z.boolean().default(true),
  driverPaidWith: z.enum(['CASH', 'ETRANSFER', 'CARD']).default('CASH'),
  /** Balance collected at the door (optional). */
  payment: PaymentSchema.nullish(),
});

const refuse = (code: string, message: string) => new AppError(code, message, HttpStatus.CONFLICT);
const notFound = () => new AppError('NOT_FOUND', 'Delivery not found.', HttpStatus.NOT_FOUND);

/** "To" must be later than "From" (times are "HH:MM", so text order is time order). */
export function checkTimeWindow(from: string | null | undefined, to: string | null | undefined) {
  if (from && to && to <= from)
    throw new AppError(
      'BAD_TIME_WINDOW',
      'The "To" time must be later than the "From" time.',
      HttpStatus.BAD_REQUEST,
    );
}

export const STATUS_LABEL: Record<string, string> = {
  SCHEDULED: 'Scheduled',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DONE: 'Delivered',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};

@Injectable()
export class DeliveriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly stock: StockService,
    private readonly payments: PaymentsService,
    private readonly clock: Clock,
  ) {}

  /**
   * Units of each sold piece not yet delivered nor on another open delivery — of one invoice, or of
   * every invoice of an edited order (one delivery may carry them all: owner 2026-12-29).
   */
  private async openQuantities(tx: Tx, invoiceIds: string | string[], exceptDeliveryId?: string) {
    const components = await tx.invoiceLineComponent.findMany({
      where: { ...LIVE, line: { ...LIVE, invoiceId: { in: [invoiceIds].flat() } } },
      include: {
        line: true,
        sku: { include: { variant: true } },
        deliveryItems: { include: { delivery: true } },
      },
    });
    return components.map((c) => {
      const planned = c.deliveryItems
        .filter(
          (d) =>
            d.deliveryId !== exceptDeliveryId &&
            ['SCHEDULED', 'OUT_FOR_DELIVERY'].includes(d.delivery.status),
        )
        .reduce((t, d) => t + d.quantity, 0);
      return {
        c,
        open: c.quantity - c.deliveredQty - c.returnedQty - c.cancelledQty - planned,
        notDelivered: c.quantity - c.deliveredQty - c.returnedQty - c.cancelledQty,
      };
    });
  }

  schedule(invoiceId: string, input: ScheduleInput, by: AuthContext) {
    return runInTransaction(this.prisma, (tx) => this.scheduleInTx(tx, invoiceId, input, by));
  }

  async scheduleInTx(tx: Tx, invoiceId: string, input: ScheduleInput, by: AuthContext) {
    const invoice = await tx.invoice.findUnique({
      where: { id: invoiceId },
      include: { customer: { include: { addresses: true } } },
    });
    if (!invoice) throw new AppError('NOT_FOUND', 'Invoice not found.', HttpStatus.NOT_FOUND);
    if (invoice.status === 'CANCELLED')
      throw refuse('INVOICE_CANCELLED', 'This invoice is cancelled.');
    checkTimeWindow(input.windowStart, input.windowEnd);
    const open = await this.openQuantities(tx, invoiceId);
    for (const item of input.items) {
      const o = open.find((x) => x.c.id === item.componentId);
      if (!o) throw refuse('BAD_ITEM', 'An item is not on this invoice.');
      if (item.quantity > o.open)
        throw refuse(
          'TOO_MANY',
          `${o.c.pieceName}: only ${Math.max(0, o.open)} left to ${input.type === 'PICKUP' ? 'pick up' : 'deliver'}.`,
        );
    }
    let address = null;
    if (input.type === 'DELIVERY') {
      address = input.addressId
        ? invoice.customer.addresses.find((a) => a.id === input.addressId)
        : (invoice.customer.addresses.find((a) => a.isDefault) ?? invoice.customer.addresses[0]);
      if (!address) throw refuse('NO_ADDRESS', 'Add the customer’s address first (Customers).');
    }
    const locations = await this.stock.locations(tx);
    const person = input.deliveryPersonId
      ? await tx.deliveryPerson.findUnique({ where: { id: input.deliveryPersonId } })
      : null;
    if (input.deliveryPersonId && !person?.isActive)
      throw refuse('NO_DRIVER', 'Choose an active delivery person.');
    const num = await nextNumber(tx, 'DELIVERY_NOTE');
    const delivery = await tx.delivery.create({
      data: {
        number: num.number,
        invoiceId,
        type: input.type,
        scheduledDate: dayColumn(input.date),
        windowStart: input.windowStart,
        windowEnd: input.windowEnd,
        addressId: address?.id ?? null,
        addressText: address ? addressText(address) : null,
        instructions: input.instructions,
        fromLocationId: input.fromLocationId ?? locations.warehouse,
        deliveryPersonId: person?.id ?? null,
        driverPay: input.driverPay ?? person?.defaultPay?.toFixed(2) ?? null,
        items: { create: input.items },
        history: {
          create: {
            status: 'SCHEDULED',
            userId: by.userId,
            note: input.date ? `For ${input.date}` : null,
          },
        },
      },
    });
    await this.activity.log(
      {
        action: input.type === 'PICKUP' ? 'PICKUP_SCHEDULED' : 'DELIVERY_SCHEDULED',
        userId: by.userId,
        workstationId: by.workstationId,
        entityType: 'Delivery',
        entityId: delivery.id,
        details: {
          note: num.label,
          invoice: invoice.number,
          date: input.date ?? null,
          window: input.windowStart ? `${input.windowStart}–${input.windowEnd ?? ''}` : null,
          driver: person?.name ?? null,
        },
      },
      tx,
    );
    return { id: delivery.id, number: num.number, label: num.label };
  }

  /** The schedule from `from` to `to` (shop dates, inclusive) and everything not dated yet. */
  async list(from: string, to: string) {
    const rows = await this.prisma.delivery.findMany({
      where: {
        OR: [
          {
            scheduledDate: { gte: dayColumn(from), lte: dayColumn(to) },
          },
          { scheduledDate: null, status: { in: ['SCHEDULED', 'OUT_FOR_DELIVERY'] } },
        ],
      },
      include: {
        invoice: { include: { customer: true } },
        deliveryPerson: true,
        items: {
          include: {
            component: {
              include: {
                sku: { include: { variant: true } },
                line: { include: { invoice: true } },
              },
            },
          },
        },
      },
      orderBy: [{ scheduledDate: 'asc' }, { windowStart: 'asc' }, { number: 'asc' }],
    });
    return rows.map((d) => this.row(d));
  }

  /**
   * The Deliveries box on the Dashboard (owner 2026-12-16): today's deliveries and pickups, late ones
   * (date passed, not delivered), how many are booked tomorrow and how many sales have no date yet.
   */
  async board(today: string) {
    const include = {
      invoice: { include: { customer: true } },
      deliveryPerson: true,
      items: {
        include: {
          component: {
            include: { sku: { include: { variant: true } }, line: { include: { invoice: true } } },
          },
        },
      },
    } as const;
    const [todays, late, tomorrow, waiting] = await Promise.all([
      this.prisma.delivery.findMany({
        where: { scheduledDate: dayColumn(today), status: { not: 'CANCELLED' } },
        include,
        orderBy: [{ windowStart: 'asc' }, { number: 'asc' }],
      }),
      this.prisma.delivery.findMany({
        where: {
          scheduledDate: { lt: dayColumn(today) },
          status: { in: ['SCHEDULED', 'OUT_FOR_DELIVERY', 'FAILED'] },
        },
        include,
        orderBy: [{ scheduledDate: 'asc' }, { windowStart: 'asc' }, { number: 'asc' }],
        take: 20,
      }),
      this.prisma.delivery.count({
        where: {
          scheduledDate: dayColumn(addDays(today, 1)),
          status: { in: ['SCHEDULED', 'OUT_FOR_DELIVERY'] },
        },
      }),
      // Sales still to hand over with no delivery or pickup booked for a date.
      this.prisma.invoice.count({
        where: {
          status: { in: ['ISSUED', 'PARTIALLY_FULFILLED'] },
          deliveries: {
            none: {
              status: { in: ['SCHEDULED', 'OUT_FOR_DELIVERY'] },
              scheduledDate: { not: null },
            },
          },
          // An edited order's new items on the order's delivery count as booked (owner 2026-12-29).
          lines: {
            none: {
              components: {
                some: {
                  deliveryItems: {
                    some: {
                      delivery: {
                        status: { in: ['SCHEDULED', 'OUT_FOR_DELIVERY'] },
                        scheduledDate: { not: null },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      }),
    ]);
    return {
      today,
      toGo: todays.filter((d) => d.status !== 'DONE').length,
      tomorrow,
      notScheduled: waiting,
      late: late.map((d) => this.row(d)),
      todays: todays.map((d) => this.row(d)),
    };
  }

  private row(
    d: Awaited<ReturnType<PrismaService['delivery']['findMany']>>[number] & {
      invoice: {
        id: string;
        number: number;
        customer: { firstName: string; lastName: string | null; phone: string | null };
      } & Parameters<typeof invoiceOwing>[0];
      deliveryPerson: { id: string; name: string; kind: string } | null;
      items: {
        quantity: number;
        componentId: string;
        component: {
          pieceName: string;
          sku: { code: string; variant: { name: string } };
          line: { invoice: { id: string; number: number } & Parameters<typeof invoiceOwing>[0] };
        };
      }[];
    },
  ) {
    return {
      id: d.id,
      number: d.number,
      label: `DN-${d.number}`,
      type: d.type,
      status: d.status,
      statusLabel: STATUS_LABEL[d.status],
      date: columnDay(d.scheduledDate),
      windowStart: d.windowStart,
      windowEnd: d.windowEnd,
      invoiceId: d.invoice.id,
      invoiceNumber: d.invoice.number,
      customer: customerName(d.invoice.customer),
      phone: d.invoice.customer.phone,
      address: d.addressText,
      instructions: d.instructions,
      deliveryPerson: d.deliveryPerson
        ? { id: d.deliveryPerson.id, name: d.deliveryPerson.name, kind: d.deliveryPerson.kind }
        : null,
      driverPay: d.driverPay?.toFixed(2) ?? null,
      fromLocationId: d.fromLocationId,
      balanceDue: invoiceOwing(d.invoice).toFixed(2),
      /** Pieces of other invoices of the same edited order on this delivery (owner 2026-12-29). */
      alsoInvoices: [
        ...new Map(
          d.items
            .map((i) => i.component.line.invoice)
            .filter((x) => x.id !== d.invoice.id)
            .map((x) => [
              x.id,
              { invoiceId: x.id, invoiceNumber: x.number, balanceDue: invoiceOwing(x).toFixed(2) },
            ]),
        ).values(),
      ].sort((a, b) => a.invoiceNumber - b.invoiceNumber),
      items: d.items.map((i) => ({
        componentId: i.componentId,
        quantity: i.quantity,
        name: `${i.component.pieceName} — ${i.component.sku.variant.name}`,
        code: i.component.sku.code,
      })),
      doneAt: d.doneAt?.toISOString() ?? null,
      receivedByName: d.receivedByName,
    };
  }

  async get(id: string) {
    const d = await this.prisma.delivery.findUnique({
      where: { id },
      include: {
        invoice: { include: { customer: true } },
        deliveryPerson: true,
        items: {
          include: {
            component: {
              include: {
                sku: { include: { variant: true } },
                line: { include: { invoice: true } },
              },
            },
          },
        },
        history: { orderBy: { at: 'asc' }, include: { user: { select: { fullName: true } } } },
      },
    });
    if (!d) throw notFound();
    return {
      ...this.row(d),
      history: d.history.map((h) => ({
        at: h.at.toISOString(),
        status: STATUS_LABEL[h.status],
        by: h.user.fullName,
        note: h.note,
      })),
    };
  }

  async update(id: string, input: z.output<typeof UpdateDeliverySchema>, by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const d = await tx.delivery.findUnique({
        where: { id },
        include: { invoice: { include: { customer: { include: { addresses: true } } } } },
      });
      if (!d) throw notFound();
      if (['DONE', 'CANCELLED'].includes(d.status))
        throw refuse('CLOSED', `DN-${d.number} is ${STATUS_LABEL[d.status]!.toLowerCase()}.`);
      checkTimeWindow(
        input.windowStart === undefined ? d.windowStart : input.windowStart,
        input.windowEnd === undefined ? d.windowEnd : input.windowEnd,
      );
      const person =
        input.deliveryPersonId === undefined
          ? undefined
          : input.deliveryPersonId
            ? await tx.deliveryPerson.findUnique({ where: { id: input.deliveryPersonId } })
            : null;
      const address = input.addressId
        ? d.invoice.customer.addresses.find((a) => a.id === input.addressId)
        : undefined;
      if (input.addressId && !address)
        throw refuse('NO_ADDRESS', 'Choose one of the customer’s addresses.');
      const data = {
        ...(input.date !== undefined ? { scheduledDate: dayColumn(input.date) } : {}),
        ...(input.windowStart !== undefined ? { windowStart: input.windowStart } : {}),
        ...(input.windowEnd !== undefined ? { windowEnd: input.windowEnd } : {}),
        ...(address ? { addressId: address.id, addressText: addressText(address) } : {}),
        ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
        ...(input.fromLocationId ? { fromLocationId: input.fromLocationId } : {}),
        ...(person !== undefined
          ? {
              deliveryPersonId: person?.id ?? null,
              ...(input.driverPay === undefined && person?.defaultPay
                ? { driverPay: person.defaultPay.toFixed(2) }
                : {}),
            }
          : {}),
        ...(input.driverPay !== undefined ? { driverPay: input.driverPay } : {}),
        ...(input.status ? { status: input.status } : {}),
      };
      await tx.delivery.update({ where: { id }, data });
      if (input.status && input.status !== d.status) {
        await tx.deliveryStatusHistory.create({
          data: { deliveryId: id, status: input.status, userId: by.userId, note: input.note },
        });
      } else if (input.date !== undefined || person !== undefined) {
        await tx.deliveryStatusHistory.create({
          data: {
            deliveryId: id,
            status: d.status,
            userId: by.userId,
            note: [
              input.date !== undefined ? `Rescheduled to ${input.date ?? 'no date'}` : null,
              person !== undefined ? `Delivered by ${person?.name ?? 'nobody yet'}` : null,
            ]
              .filter(Boolean)
              .join(' · '),
          },
        });
      }
      await this.activity.log(
        {
          action: 'DELIVERY_UPDATED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Delivery',
          entityId: id,
          details: {
            note: `DN-${d.number}`,
            invoice: d.invoice.number,
            ...(input.status ? { status: STATUS_LABEL[input.status] } : {}),
            ...(input.date !== undefined ? { date: input.date } : {}),
            ...(person !== undefined ? { driver: person?.name ?? null } : {}),
          },
        },
        tx,
      );
      return { ok: true };
    });
  }

  /**
   * Mark delivered (or picked up) — one transaction:
   *  1. the delivered units leave the chosen location (StockService, never below zero);
   *  2. their reservations are fulfilled (before the stock goes down, so reserved stock is not
   *     counted twice);
   *  3. the balance collected becomes a payment;
   *  4. the driver pay becomes a "Delivery payment" expense linked to the invoice.
   */
  markDone(id: string, input: z.output<typeof DoneSchema>, by: AuthContext) {
    return runInTransaction(this.prisma, (tx) => this.markDoneInTx(tx, id, input, by));
  }

  /**
   * Take a payment and, when it settles the invoice and "Customer takes it now" is ticked, hand
   * over every "Customer pickup" piece that is not on a pickup yet — all in one transaction, as
   * "Mark picked up" would (stock out, reservations fulfilled, DN-… done). Owner testing A1.
   */
  payAndTakeNow(
    invoiceId: string,
    input: PaymentInput | SplitInput,
    takeNow: boolean,
    by: AuthContext,
  ): Promise<PaymentResult & { pickedUp: string | null }> {
    return runInTransaction(this.prisma, async (tx) => {
      // One payment, or a split payment (calculations §19) — same transaction as the pickup.
      const payment =
        'rows' in input
          ? await this.payments.splitInTx(tx, invoiceId, input, by)
          : await this.payments.takeInTx(tx, invoiceId, input, by);
      if (!takeNow || payment.pending || money(payment.balanceAfter).greaterThan(0))
        return { ...payment, pickedUp: null };
      if (!by.permissions.has('DELIVERY_MANAGE'))
        throw refuse(
          'NO_PERMISSION_PICKUP',
          'You may not mark items as picked up. Untick "Customer takes it now".',
        );
      const open = (await this.openQuantities(tx, invoiceId)).filter(
        (o) => o.c.line.fulfilment === 'PICKUP' && o.open > 0,
      );
      if (open.length === 0) return { ...payment, pickedUp: null };
      // Showroom first; what is not there comes from the Warehouse (one pickup note for each place).
      const locations = await this.stock.locations(tx);
      const left = new Map<string, number>(); // `${skuId}|${locationId}` → units still there
      const unitsAt = async (skuId: string, locationId: string) => {
        const key = `${skuId}|${locationId}`;
        if (!left.has(key)) {
          const level = await tx.stockLevel.findUnique({
            where: { skuId_locationId: { skuId, locationId } },
          });
          left.set(key, level?.onHand ?? 0);
        }
        return left.get(key)!;
      };
      const plan = new Map<string, { componentId: string; quantity: number }[]>([
        [locations.showroom, []],
        [locations.warehouse, []],
      ]);
      for (const o of open) {
        const there = await unitsAt(o.c.skuId, locations.showroom);
        const here = Math.min(o.open, there);
        left.set(`${o.c.skuId}|${locations.showroom}`, there - here);
        if (here > 0) plan.get(locations.showroom)!.push({ componentId: o.c.id, quantity: here });
        // The rest from the Warehouse (if it is not there either, the stock check refuses it).
        if (o.open - here > 0)
          plan.get(locations.warehouse)!.push({ componentId: o.c.id, quantity: o.open - here });
      }
      const invoice = await tx.invoice.findUniqueOrThrow({
        where: { id: invoiceId },
        include: { customer: true },
      });
      const settings = await requireBusiness(tx);
      const labels: string[] = [];
      for (const [fromLocationId, items] of plan) {
        if (items.length === 0) continue;
        const pickup = await this.scheduleInTx(
          tx,
          invoiceId,
          {
            type: 'PICKUP',
            date: shopDate(this.clock.now(), settings.timeZone),
            windowStart: null,
            windowEnd: null,
            addressId: null,
            instructions: 'Customer took it at the counter',
            fromLocationId,
            deliveryPersonId: null,
            driverPay: null,
            items,
          },
          by,
        );
        await this.markDoneInTx(
          tx,
          pickup.id,
          {
            items,
            receivedByName:
              invoice.customer.type === 'WALK_IN'
                ? 'Walk-in customer'
                : `${invoice.customer.firstName} ${invoice.customer.lastName ?? ''}`.trim(),
            fromLocationId,
            deliveryPersonId: null,
            driverPay: null,
            payDriver: false,
            driverPaidWith: 'CASH',
            payment: null,
          },
          by,
        );
        labels.push(pickup.label);
      }
      return { ...payment, pickedUp: labels.join(', ') };
    });
  }

  async markDoneInTx(tx: Tx, id: string, input: z.output<typeof DoneSchema>, by: AuthContext) {
    {
      await tx.$queryRaw`SELECT id FROM "Delivery" WHERE id = ${id}::uuid FOR UPDATE`;
      const d = await tx.delivery.findUnique({
        where: { id },
        include: { items: true, invoice: true, deliveryPerson: true },
      });
      if (!d) throw notFound();
      if (['DONE', 'CANCELLED'].includes(d.status))
        throw refuse(
          'CLOSED',
          `DN-${d.number} is already ${STATUS_LABEL[d.status]!.toLowerCase()}.`,
        );
      if (d.invoice.status === 'CANCELLED')
        throw refuse('INVOICE_CANCELLED', 'This invoice is cancelled.');
      // Pieces of any invoice of the order (an edit's new items join the order's delivery).
      const orderIds = await orderInvoiceIds(tx, d.invoiceId);
      const open = await this.openQuantities(tx, orderIds, d.id);
      for (const item of input.items) {
        const o = open.find((x) => x.c.id === item.componentId);
        if (!o) throw refuse('BAD_ITEM', 'An item is not on this order.');
        if (o.c.line.invoiceId !== d.invoiceId) {
          const other = await tx.invoice.findUniqueOrThrow({ where: { id: o.c.line.invoiceId } });
          if (other.status === 'CANCELLED')
            throw refuse('INVOICE_CANCELLED', `Invoice #${other.number} is cancelled.`);
        }
        if (item.quantity > o.notDelivered)
          throw refuse('TOO_MANY', `${o.c.pieceName}: only ${o.notDelivered} not delivered yet.`);
      }
      const locationId = input.fromLocationId ?? d.fromLocationId;
      const locations = await this.stock.locations(tx);
      if (!locations.byId.has(locationId))
        throw refuse('BAD_LOCATION', 'Choose Showroom or Warehouse.');

      // 2. Reservations first: the delivered units are no longer "reserved".
      for (const item of input.items) {
        let left = item.quantity;
        const active = await tx.stockReservation.findMany({
          where: { componentId: item.componentId, status: 'ACTIVE' },
          orderBy: { createdAt: 'asc' },
        });
        for (const r of active) {
          if (left === 0) break;
          if (r.quantity <= left) {
            await tx.stockReservation.update({
              where: { id: r.id },
              data: { status: 'FULFILLED', closedAt: this.clock.now() },
            });
            left -= r.quantity;
          } else {
            await tx.stockReservation.update({
              where: { id: r.id },
              data: { quantity: r.quantity - left },
            });
            await tx.stockReservation.create({
              data: {
                componentId: r.componentId,
                skuId: r.skuId,
                quantity: left,
                status: 'FULFILLED',
                closedAt: this.clock.now(),
              },
            });
            left = 0;
          }
        }
      }
      // 1. Stock out.
      const comps = await tx.invoiceLineComponent.findMany({
        where: { id: { in: input.items.map((i) => i.componentId) } },
      });
      await this.stock.apply(
        tx,
        input.items.map((i) => ({
          skuId: comps.find((c) => c.id === i.componentId)!.skuId,
          locationId,
          status: 'SELLABLE' as const,
          qty: -i.quantity,
          reason: d.type === 'PICKUP' ? ('PICKUP' as const) : ('DELIVERY' as const),
        })),
        {
          userId: by.userId,
          sourceType: 'DELIVERY',
          sourceId: d.id,
          note: `Invoice #${d.invoice.number} · DN-${d.number}`,
        },
      );
      for (const i of input.items) {
        await tx.invoiceLineComponent.update({
          where: { id: i.componentId },
          data: { deliveredQty: { increment: i.quantity } },
        });
      }
      // Items of this delivery that were not delivered now are simply no longer on it.
      for (const item of d.items) {
        const done = input.items.find((i) => i.componentId === item.componentId);
        if (!done) {
          await tx.deliveryItem.delete({
            where: { deliveryId_componentId: { deliveryId: d.id, componentId: item.componentId } },
          });
        } else if (done.quantity !== item.quantity) {
          await tx.deliveryItem.update({
            where: { deliveryId_componentId: { deliveryId: d.id, componentId: item.componentId } },
            data: { quantity: done.quantity },
          });
        }
      }
      for (const done of input.items) {
        if (!d.items.some((i) => i.componentId === done.componentId))
          await tx.deliveryItem.create({ data: { deliveryId: d.id, ...done } });
      }

      // 3. Balance collected.
      let payment = null;
      // One payment for every invoice of the order on this delivery, oldest first (§24).
      if (input.payment)
        payment = await this.payments.takeForInvoicesInTx(
          tx,
          [
            ...new Set([
              d.invoiceId,
              ...d.items
                .map((x) => open.find((o) => o.c.id === x.componentId)?.c.line.invoiceId)
                .filter((x): x is string => !!x),
              ...input.items.map(
                (x) => open.find((o) => o.c.id === x.componentId)!.c.line.invoiceId,
              ),
            ]),
          ],
          input.payment,
          by,
        );

      // 4. Driver pay → "Delivery payment" expense, linked to the invoice.
      const person = input.deliveryPersonId
        ? await tx.deliveryPerson.findUnique({ where: { id: input.deliveryPersonId } })
        : d.deliveryPerson;
      const pay = input.driverPay ?? d.driverPay?.toFixed(2) ?? null;
      let expenseId: string | null = null;
      if (input.payDriver && pay && money(pay).greaterThan(0)) {
        const category = await tx.expenseCategory.findUnique({
          where: { name: 'Delivery payment' },
        });
        if (!category)
          throw new Error('Expense category "Delivery payment" is missing. Run the base seed.');
        const settings = await requireBusiness(tx);
        const expense = await tx.expense.create({
          data: {
            date: dayColumn(shopDate(this.clock.now(), settings.timeZone)),
            categoryId: category.id,
            amountTotal: round2(pay).toFixed(2),
            gstAmount: '0',
            paidWith: input.driverPaidWith,
            note: `Delivery DN-${d.number} · invoice #${d.invoice.number}${person ? ` · ${person.name}` : ''}`,
            invoiceId: d.invoiceId,
            createdById: by.userId,
          },
        });
        expenseId = expense.id;
      }
      const now = this.clock.now();
      await tx.delivery.update({
        where: { id: d.id },
        data: {
          status: 'DONE',
          doneAt: now,
          receivedByName: input.receivedByName,
          fromLocationId: locationId,
          deliveryPersonId: person?.id ?? null,
          driverPay: pay,
          expenseId,
        },
      });
      await tx.deliveryStatusHistory.create({
        data: {
          deliveryId: d.id,
          status: 'DONE',
          userId: by.userId,
          note: `Received by ${input.receivedByName}`,
        },
      });

      // Each invoice with pieces on it: completed when every piece is delivered (or returned, or
      // cancelled). The delivery's own invoice first.
      const touched = [
        ...new Set([
          d.invoiceId,
          ...input.items.map((i) => open.find((x) => x.c.id === i.componentId)!.c.line.invoiceId),
        ]),
      ];
      let complete = false;
      for (const invoiceId of touched) {
        const all = await tx.invoiceLineComponent.findMany({
          where: { ...LIVE, line: { ...LIVE, invoiceId } },
        });
        const done = all.every(
          (c) => c.deliveredQty + c.returnedQty + c.cancelledQty >= c.quantity,
        );
        const delivered = all.some((c) => c.deliveredQty > 0);
        if (invoiceId === d.invoiceId) complete = done;
        else if (!delivered) continue;
        await tx.invoice.update({
          where: { id: invoiceId },
          data: { status: done ? 'COMPLETED' : 'PARTIALLY_FULFILLED' },
        });
      }
      await this.activity.log(
        {
          action: d.type === 'PICKUP' ? 'PICKED_UP' : 'DELIVERED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Delivery',
          entityId: d.id,
          details: {
            note: `DN-${d.number}`,
            invoice: d.invoice.number,
            receivedBy: input.receivedByName,
            location: locations.byId.get(locationId) ?? null,
            items: input.items.map(
              (i) => `${i.quantity} × ${comps.find((c) => c.id === i.componentId)!.pieceName}`,
            ),
            ...(payment ? { collected: `${payment.amount} (${payment.receipt})` } : {}),
            ...(expenseId ? { driverPay: pay } : {}),
          },
        },
        tx,
      );
      return {
        ok: true,
        payment,
        expenseId,
        invoiceStatus: complete ? 'COMPLETED' : 'PARTIALLY_FULFILLED',
      };
    }
  }

  /**
   * Close the open deliveries of a cancelled invoice (inside the cancellation). Its pieces on a
   * delivery of another invoice of the order come off it; that delivery is cancelled only when
   * nothing is left on it.
   */
  async cancelOpen(tx: Tx, invoiceId: string, by: AuthContext) {
    const OPEN = ['SCHEDULED', 'OUT_FOR_DELIVERY', 'FAILED'] as const;
    const open = await tx.delivery.findMany({
      where: { invoiceId, status: { in: [...OPEN] } },
    });
    for (const d of open) {
      await tx.delivery.update({ where: { id: d.id }, data: { status: 'CANCELLED' } });
      await tx.deliveryStatusHistory.create({
        data: { deliveryId: d.id, status: 'CANCELLED', userId: by.userId, note: 'Order cancelled' },
      });
    }
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    const shared = await tx.deliveryItem.findMany({
      where: {
        component: { line: { invoiceId } },
        delivery: { invoiceId: { not: invoiceId }, status: { in: [...OPEN] } },
      },
      include: { delivery: true },
    });
    const deliveries = new Map(shared.map((x) => [x.deliveryId, x.delivery]));
    for (const x of shared)
      await tx.deliveryItem.delete({
        where: { deliveryId_componentId: { deliveryId: x.deliveryId, componentId: x.componentId } },
      });
    for (const [deliveryId, d] of deliveries) {
      const left = await tx.deliveryItem.count({ where: { deliveryId } });
      if (left === 0)
        await tx.delivery.update({ where: { id: deliveryId }, data: { status: 'CANCELLED' } });
      await tx.deliveryStatusHistory.create({
        data: {
          deliveryId,
          status: left === 0 ? 'CANCELLED' : d.status,
          userId: by.userId,
          note:
            left === 0
              ? `Invoice #${invoice.number} cancelled: nothing left to deliver`
              : `Invoice #${invoice.number} cancelled: its pieces removed from it`,
        },
      });
    }
  }

  /**
   * "Edit order" (owner 2026-12-29): the new invoice's pieces join the order's scheduled delivery
   * (or pickup) — same note, day, time, address and driver — instead of a new one.
   */
  async addItemsInTx(
    tx: Tx,
    deliveryId: string,
    items: { componentId: string; quantity: number }[],
    note: string,
    by: AuthContext,
  ) {
    await tx.$queryRaw`SELECT id FROM "Delivery" WHERE id = ${deliveryId}::uuid FOR UPDATE`;
    const d = await tx.delivery.findUniqueOrThrow({ where: { id: deliveryId } });
    if (d.status !== 'SCHEDULED')
      throw refuse('CLOSED', `DN-${d.number} is ${STATUS_LABEL[d.status]!.toLowerCase()}.`);
    for (const it of items)
      await tx.deliveryItem.upsert({
        where: { deliveryId_componentId: { deliveryId, componentId: it.componentId } },
        create: { deliveryId, ...it },
        update: { quantity: { increment: it.quantity } },
      });
    await tx.deliveryStatusHistory.create({
      data: { deliveryId, status: 'SCHEDULED', userId: by.userId, note },
    });
    return { id: d.id, number: d.number, label: `DN-${d.number}` };
  }

  async people() {
    const rows = await this.prisma.deliveryPerson.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, kind: true, phone: true, address: true, defaultPay: true },
    });
    return rows.map((p) => ({ ...p, defaultPay: p.defaultPay?.toFixed(2) ?? null }));
  }

  today(timeZone: string) {
    return shopDate(this.clock.now(), timeZone);
  }
}
