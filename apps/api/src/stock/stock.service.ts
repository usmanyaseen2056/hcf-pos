import { HttpStatus, Injectable } from '@nestjs/common';
import { checkCoversReservations, stockAfterChange } from '@hcf/core';
import { Prisma } from '../generated/prisma/client.js';
import type { StockReason, StockStatus } from '../generated/prisma/enums.js';
import { AppError } from '../common/app-error.js';
import type { Tx } from '../db/transaction.js';

/** One change to one SKU in one location. qty is + for stock coming in, − for going out. */
export interface StockChange {
  skuId: string;
  locationId: string;
  status: StockStatus;
  qty: number;
  reason: StockReason;
  note?: string | null;
  /** Cost per unit written on the movement; default the SKU's average cost. Goods in: the purchase cost. */
  unitCost?: string;
}

/** Who made the change and which document it belongs to (written on every movement). */
export interface StockSource {
  userId: string;
  sourceType: string;
  sourceId: string;
  note?: string | null;
}

/**
 * The ONLY code that changes stock (CLAUDE.md rule 8). Inside the caller's transaction it:
 *  1. locks the StockLevel rows it touches (SELECT … FOR UPDATE, always in the same order, so two
 *     PCs changing the same items wait for each other instead of deadlocking);
 *  2. works out the new quantities with packages/core (never below zero, reserved stock kept);
 *  3. writes the new StockLevel and one append-only StockMovement per change.
 * If anything fails, the caller's transaction rolls everything back.
 */
@Injectable()
export class StockService {
  async apply(tx: Tx, changes: readonly StockChange[], source: StockSource): Promise<void> {
    const real = changes.filter((c) => c.qty !== 0);
    if (real.length === 0) return;
    const keyOf = (c: { skuId: string; locationId: string }) => `${c.skuId}|${c.locationId}`;
    const keys = [...new Set(real.map(keyOf))].sort();

    // 0. A room being counted is locked (owner, 2026-12-22): its counted items may not change until
    //    the count is approved (which is this same service, sourceType COUNT) or cancelled.
    //    Otherwise a chair sold after it was counted would be added back by the approval.
    if (source.sourceType !== 'COUNT') {
      const counted = await tx.stockCountLine.findFirst({
        where: {
          count: {
            status: 'DRAFT',
            locationId: { in: [...new Set(real.map((c) => c.locationId))] },
          },
          OR: real.map((c) => ({ skuId: c.skuId, count: { locationId: c.locationId } })),
        },
        include: { sku: { select: { code: true } }, count: { include: { location: true } } },
      });
      if (counted) {
        throw new AppError(
          'COUNT_IN_PROGRESS',
          `The ${counted.count.location.name} is being counted: ${counted.sku.code} cannot change there until the count is approved or cancelled.`,
          HttpStatus.CONFLICT,
        );
      }
    }

    // 1. Make sure every row exists, then lock them in a fixed order.
    for (const key of keys) {
      const [skuId, locationId] = key.split('|') as [string, string];
      await tx.$executeRaw`
        INSERT INTO "StockLevel" ("skuId", "locationId", "onHand", "damaged", "updatedAt")
        VALUES (${skuId}::uuid, ${locationId}::uuid, 0, 0, now())
        ON CONFLICT ("skuId", "locationId") DO NOTHING`;
    }
    const pairs = keys.map((key) => {
      const [skuId, locationId] = key.split('|') as [string, string];
      return Prisma.sql`(${skuId}::uuid, ${locationId}::uuid)`;
    });
    const locked = await tx.$queryRaw<
      { skuId: string; locationId: string; onHand: number; damaged: number }[]
    >`
      SELECT "skuId", "locationId", "onHand", "damaged" FROM "StockLevel"
      WHERE ("skuId", "locationId") IN (${Prisma.join(pairs)})
      ORDER BY "skuId", "locationId"
      FOR UPDATE`;
    const levels = new Map(locked.map((l) => [keyOf(l), { onHand: l.onHand, damaged: l.damaged }]));

    // 2. New quantities (packages/core refuses anything below zero).
    for (const c of real) {
      const key = keyOf(c);
      const current = levels.get(key) as { onHand: number; damaged: number };
      levels.set(
        key,
        stockAfterChange(current, {
          sellable: c.status === 'SELLABLE' ? c.qty : 0,
          damaged: c.status === 'DAMAGED' ? c.qty : 0,
        }),
      );
    }

    // Stock reserved for customers may not be taken away (only when sellable stock goes down).
    const lowered = [
      ...new Set(real.filter((c) => c.status === 'SELLABLE' && c.qty < 0).map((c) => c.skuId)),
    ];
    for (const skuId of lowered) {
      const reserved = await tx.stockReservation.aggregate({
        where: { skuId, status: 'ACTIVE' },
        _sum: { quantity: true },
      });
      const others = await tx.stockLevel.findMany({ where: { skuId } });
      const onHandAll = others.reduce(
        (total, l) => total + (levels.get(keyOf(l))?.onHand ?? l.onHand),
        0,
      );
      checkCoversReservations(onHandAll, reserved._sum.quantity ?? 0);
    }

    // 3. Write levels and movements.
    for (const key of keys) {
      const [skuId, locationId] = key.split('|') as [string, string];
      const level = levels.get(key) as { onHand: number; damaged: number };
      await tx.stockLevel.update({
        where: { skuId_locationId: { skuId, locationId } },
        data: { onHand: level.onHand, damaged: level.damaged },
      });
    }
    const skus = await tx.sku.findMany({
      where: { id: { in: [...new Set(real.map((c) => c.skuId))] } },
      select: { id: true, avgCost: true },
    });
    const cost = new Map(skus.map((s) => [s.id, s.avgCost]));
    await tx.stockMovement.createMany({
      data: real.map((c) => ({
        skuId: c.skuId,
        locationId: c.locationId,
        status: c.status,
        qtyChange: c.qty,
        reason: c.reason,
        unitCost: c.unitCost ?? cost.get(c.skuId) ?? 0,
        sourceType: source.sourceType,
        sourceId: source.sourceId,
        userId: source.userId,
        note: c.note ?? source.note ?? null,
      })),
    });
  }

  /** Showroom and Warehouse ids by name. */
  async locations(
    tx: Tx,
  ): Promise<{ showroom: string; warehouse: string; byId: Map<string, string> }> {
    const rows = await tx.location.findMany({ where: { isActive: true } });
    const id = (name: string) => {
      const row = rows.find((l) => l.name === name);
      if (!row) throw new Error(`Location ${name} is missing. Run the base seed.`);
      return row.id;
    };
    return {
      showroom: id('Showroom'),
      warehouse: id('Warehouse'),
      byId: new Map(rows.map((l) => [l.id, l.name])),
    };
  }
}
