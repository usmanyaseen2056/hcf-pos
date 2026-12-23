import { HttpStatus, Injectable } from '@nestjs/common';
import { money, round2, sum, shopDate } from '@hcf/core';
import { ActivityService } from '../activity/activity.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { nextNumber } from '../db/document-numbers.js';
import { runInTransaction, type Tx } from '../db/transaction.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { DamageDecision } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StockService, type StockChange } from '../stock/stock.service.js';
import { loadInventory, type InventoryRow } from './stock-view.js';

/** Products on the Inventory list at once (A–Z); the rest are found by searching. */
export const LIST_LIMIT = 1000;

export type InventoryFilter = 'all' | 'low' | 'out' | 'damaged' | 'inactive';
export type AdjustmentType = 'ADD' | 'REMOVE' | 'TO_DAMAGED';

export const ADJUSTMENT_REASONS = [
  'Display in showroom',
  'Damaged',
  'Count correction',
  'Lost / stolen',
  'Found',
  'Other',
] as const;

export interface PinInput {
  approverId?: string | null | undefined;
  pin?: string | null | undefined;
}

const DECISION_LABEL: Record<DamageDecision, string> = {
  BACK_TO_SELLABLE: 'back to sellable',
  CLEARANCE: 'sell as clearance',
  RETURN_TO_SUPPLIER: 'return to supplier',
  WRITE_OFF: 'write off',
};

const notFound = (what: string) =>
  new AppError('NOT_FOUND', `${what} not found.`, HttpStatus.NOT_FOUND);
const refuse = (code: string, message: string) => new AppError(code, message, HttpStatus.CONFLICT);

/**
 * The rows the Inventory list shows for a filter (owner 2026-12-22): a piece sold only in its set
 * ("Also sell on its own" off) is never a row of its own; when it matches, the set colour versions
 * that use it are shown instead, opened on their pieces. Keeps the input's order.
 */
export function visibleRows(rows: InventoryRow[], passes: (row: InventoryRow) => boolean) {
  const viaPiece = new Set(
    rows
      .filter((r) => r.onlyInSet && passes(r))
      .flatMap((r) => r.skus.flatMap((s) => s.inSets.map((x) => `${x.setId}|${x.variantId}`))),
  );
  const out: { row: InventoryRow; openPieces: boolean }[] = [];
  for (const row of rows) {
    if (row.onlyInSet) continue;
    const own = passes(row);
    const piece = row.sellAs === 'SET' && viaPiece.has(`${row.productId}|${row.variantId}`);
    // Opened only when the set is listed because of a piece, not for its own name.
    if (own || piece) out.push({ row, openPieces: piece && !own });
  }
  return out;
}

/** Inventory (Products & Stock mock-ups). All stock changes go through StockService. */
@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly activity: ActivityService,
    private readonly approvals: ApprovalsService,
    private readonly clock: Clock,
  ) {}

  // ── Reading ────────────────────────────────────────────────────────────

  /** The list: one row per product colour. Purchase cost only with SEE_COST_PROFIT. */
  async list(query: { search?: string; filter?: InventoryFilter }, viewer: AuthContext) {
    const search = query.search?.trim();
    const filter = query.filter ?? 'all';
    const where: Prisma.ProductWhereInput = search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { skus: { some: { code: { contains: search, mode: 'insensitive' } } } },
            // A set is found by its pieces' SKUs too (it has none of its own).
            {
              setItems: {
                some: {
                  skus: {
                    some: { sku: { code: { contains: search, mode: 'insensitive' } } },
                  },
                },
              },
            },
            { variants: { some: { name: { contains: search, mode: 'insensitive' } } } },
          ],
        }
      : {};
    const [all, total] = await Promise.all([
      loadInventory(this.prisma, where, LIST_LIMIT),
      this.prisma.product.count({ where }),
    ]);
    // More products than one screen holds: the first LIST_LIMIT (A–Z) and a note to search.
    const limited = total > LIST_LIMIT;
    const passes = (row: InventoryRow) => {
      const variantMatches =
        !search ||
        row.product.toLowerCase().includes(search.toLowerCase()) ||
        row.variant.toLowerCase().includes(search.toLowerCase()) ||
        row.skus.some((s) => s.code.toLowerCase().includes(search.toLowerCase())) ||
        row.pieces.some((s) => s.code.toLowerCase().includes(search.toLowerCase()));
      if (!variantMatches) return false;
      if (filter === 'inactive') return !row.active;
      if (!row.active) return false;
      if (filter === 'low') return row.state === 'low';
      if (filter === 'out') return row.state === 'out';
      if (filter === 'damaged') return row.damaged > 0;
      return true;
    };
    // A piece sold only in its set is listed under the set: a set it matched is added (opened).
    const missing = [
      ...new Set(
        all
          .filter((r) => r.onlyInSet && passes(r))
          .flatMap((r) => r.skus.flatMap((s) => s.inSets.map((x) => x.setId)))
          .filter((setId) => !all.some((r) => r.productId === setId)),
      ),
    ];
    const sets = missing.length
      ? await loadInventory(this.prisma, { id: { in: missing } }, missing.length)
      : [];
    // Sets found only through a piece go in their A–Z place.
    const loaded = sets.length
      ? [...all, ...sets].sort((x, y) =>
          x.product === y.product
            ? x.variant.localeCompare(y.variant)
            : x.product.localeCompare(y.product),
        )
      : all;
    const wanted = visibleRows(loaded, passes);
    // The cards above the list (whole-shop counts and stock value) come from GET /inventory/summary,
    // once per screen: recounting all 10,000 products on every search was too slow (SRS §15).
    return {
      rows: wanted.map(({ row, openPieces }) => ({ ...this.forViewer(row, viewer), openPieces })),
      limited,
    };
  }

  private forViewer(row: InventoryRow, viewer: AuthContext) {
    const seeCost = viewer.permissions.has('SEE_COST_PROFIT');
    const { cost, pieces, skus, ...rest } = row;
    return {
      ...rest,
      ...(seeCost ? { cost } : {}),
      pieces: pieces.map(({ avgCost, ...x }) => (seeCost ? { ...x, cost: avgCost } : x)),
      skus: skus.map(({ avgCost, ...s }) => (seeCost ? { ...s, cost: avgCost } : s)),
    };
  }

  /** The four cards above the list. Stock value only with SEE_COST_PROFIT. */
  async summary(viewer: AuthContext) {
    const rows = await loadInventory(this.prisma, { isActive: true }, 100_000);
    const active = rows.filter((r) => r.active);
    const skus = active.flatMap((r) => r.skus.filter((s) => s.isActive));
    const [damaged, undecided] = await Promise.all([
      this.prisma.damagedItem.aggregate({ where: { closedAt: null }, _sum: { quantity: true } }),
      // "Return to supplier" is decided: it only waits for the supplier return.
      this.prisma.damagedItem.aggregate({
        where: { closedAt: null, decision: null },
        _sum: { quantity: true },
      }),
    ]);
    const value = round2(sum(skus.map((s) => money(s.avgCost).times(s.showroom + s.warehouse))));
    // The rows the list shows: pieces sold only in their set are under the set, not counted alone.
    const listed = active.filter((r) => !r.onlyInSet);
    return {
      products: new Set(listed.map((r) => r.productId)).size,
      variants: listed.length,
      // The same rows as the "Low stock" and "Out of stock" buttons show (sets included).
      lowStock: visibleRows(active, (r) => r.state === 'low').length,
      outOfStock: visibleRows(active, (r) => r.state === 'out').length,
      damaged: damaged._sum.quantity ?? 0,
      damagedUndecided: undecided._sum.quantity ?? 0,
      ...(viewer.permissions.has('SEE_COST_PROFIT') ? { stockValue: value.toFixed(2) } : {}),
    };
  }

  /** One SKU: stock per location and its movement history (newest first). */
  async skuHistory(id: string, viewer: AuthContext) {
    const sku = await this.prisma.sku.findUnique({
      where: { id },
      include: {
        product: true,
        variant: true,
        piece: true,
        stockLevels: { include: { location: true } },
      },
    });
    if (!sku) throw notFound('SKU');
    const movements = await this.prisma.stockMovement.findMany({
      where: { skuId: id },
      orderBy: { id: 'desc' },
      take: 200,
      include: { location: true, user: { select: { fullName: true } } },
    });
    const transferIds = movements.filter((m) => m.sourceType === 'TRANSFER').map((m) => m.sourceId);
    const transfers = transferIds.length
      ? await this.prisma.stockTransfer.findMany({ where: { id: { in: transferIds } } })
      : [];
    const reserved = await this.prisma.stockReservation.aggregate({
      where: { skuId: id, status: 'ACTIVE' },
      _sum: { quantity: true },
    });
    const at = (name: string) => sku.stockLevels.find((l) => l.location.name === name);
    return {
      id: sku.id,
      code: sku.code,
      productId: sku.productId,
      product: sku.product.name,
      variant: sku.variant.name,
      piece: null,
      showroom: at('Showroom')?.onHand ?? 0,
      warehouse: at('Warehouse')?.onHand ?? 0,
      damaged: sku.stockLevels.reduce((t, l) => t + l.damaged, 0),
      reserved: reserved._sum.quantity ?? 0,
      movements: movements.map((m) => ({
        id: m.id.toString(),
        at: m.at.toISOString(),
        location: m.location.name,
        status: m.status,
        qtyChange: m.qtyChange,
        reason: m.reason,
        document:
          m.sourceType === 'TRANSFER'
            ? `TR-${transfers.find((t) => t.id === m.sourceId)?.number ?? '?'}`
            : m.sourceType,
        note: m.note,
        by: m.user.fullName,
        ...(viewer.permissions.has('SEE_COST_PROFIT') ? { unitCost: m.unitCost.toFixed(2) } : {}),
      })),
    };
  }

  // ── Transfers (no PIN: stock only moves between our own rooms) ─────────

  async transfer(
    input: {
      fromLocationId: string;
      toLocationId: string;
      lines: { skuId: string; quantity: number }[];
      note: string | null;
    },
    by: AuthContext,
  ) {
    if (input.fromLocationId === input.toLocationId) {
      throw refuse('SAME_LOCATION', 'Choose two different locations.');
    }
    return runInTransaction(this.prisma, async (tx) => {
      const locations = await this.stock.locations(tx);
      const from = locations.byId.get(input.fromLocationId);
      const to = locations.byId.get(input.toLocationId);
      if (!from || !to) throw notFound('Location');
      const number = await nextNumber(tx, 'STOCK_TRANSFER');
      const transfer = await tx.stockTransfer.create({
        data: {
          number: number.number,
          fromLocationId: input.fromLocationId,
          toLocationId: input.toLocationId,
          userId: by.userId,
          note: input.note,
          lines: { create: input.lines.map((l) => ({ skuId: l.skuId, quantity: l.quantity })) },
        },
      });
      await this.stock.apply(
        tx,
        input.lines.flatMap((l): StockChange[] => [
          {
            skuId: l.skuId,
            locationId: input.fromLocationId,
            status: 'SELLABLE',
            qty: -l.quantity,
            reason: 'TRANSFER_OUT',
          },
          {
            skuId: l.skuId,
            locationId: input.toLocationId,
            status: 'SELLABLE',
            qty: l.quantity,
            reason: 'TRANSFER_IN',
          },
        ]),
        { userId: by.userId, sourceType: 'TRANSFER', sourceId: transfer.id, note: input.note },
      );
      const codes = await this.codes(
        tx,
        input.lines.map((l) => l.skuId),
      );
      await this.activity.log(
        {
          action: 'STOCK_TRANSFERRED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'StockTransfer',
          entityId: transfer.id,
          details: {
            number: number.label,
            from,
            to,
            items: input.lines.map((l) => `${l.quantity} × ${codes.get(l.skuId)}`),
          },
        },
        tx,
      );
      return { id: transfer.id, number: number.label };
    });
  }

  // ── Adjustments (reason + Manager/Owner PIN) ───────────────────────────

  async adjust(
    input: {
      skuId: string;
      locationId: string;
      type: AdjustmentType;
      quantity: number;
      reason: string;
      note: string | null;
    } & PinInput,
    by: AuthContext,
  ) {
    const approvedBy = await this.approvals.verifyPin(
      input,
      'STOCK_MANAGE',
      'STOCK_ADJUSTMENT',
      { skuId: input.skuId, type: input.type, quantity: input.quantity },
      by,
    );
    return runInTransaction(this.prisma, async (tx) => {
      const locations = await this.stock.locations(tx);
      const locationName = locations.byId.get(input.locationId);
      if (!locationName) throw notFound('Location');
      const sku = await tx.sku.findUnique({ where: { id: input.skuId } });
      if (!sku) throw notFound('SKU');
      const q = input.quantity;
      const lines =
        input.type === 'ADD'
          ? [{ fromStatus: 'SELLABLE', toStatus: 'SELLABLE', qtyChange: q }]
          : input.type === 'REMOVE'
            ? [{ fromStatus: 'SELLABLE', toStatus: 'SELLABLE', qtyChange: -q }]
            : [{ fromStatus: 'SELLABLE', toStatus: 'DAMAGED', qtyChange: q }];
      const adjustment = await tx.stockAdjustment.create({
        data: {
          reason: input.reason,
          note: input.note,
          createdById: by.userId,
          approvedById: approvedBy,
          lines: {
            create: lines.map((l) => ({
              skuId: sku.id,
              locationId: input.locationId,
              fromStatus: l.fromStatus as 'SELLABLE',
              toStatus: l.toStatus as 'SELLABLE' | 'DAMAGED',
              qtyChange: l.qtyChange,
            })),
          },
        },
      });
      const changes: StockChange[] =
        input.type === 'TO_DAMAGED'
          ? [
              {
                skuId: sku.id,
                locationId: input.locationId,
                status: 'SELLABLE',
                qty: -q,
                reason: 'DAMAGE',
              },
              {
                skuId: sku.id,
                locationId: input.locationId,
                status: 'DAMAGED',
                qty: q,
                reason: 'DAMAGE',
              },
            ]
          : [
              {
                skuId: sku.id,
                locationId: input.locationId,
                status: 'SELLABLE',
                qty: input.type === 'ADD' ? q : -q,
                reason: 'ADJUSTMENT',
              },
            ];
      await this.stock.apply(tx, changes, {
        userId: by.userId,
        sourceType: 'ADJUSTMENT',
        sourceId: adjustment.id,
        note: [input.reason, input.note].filter(Boolean).join(' — '),
      });
      if (input.type === 'TO_DAMAGED') {
        await tx.damagedItem.create({
          data: {
            skuId: sku.id,
            locationId: input.locationId,
            quantity: q,
            source: locationName,
            note: input.note ?? input.reason,
            createdById: by.userId,
          },
        });
      }
      await this.activity.log(
        {
          action: 'STOCK_ADJUSTED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'StockAdjustment',
          entityId: adjustment.id,
          details: {
            sku: sku.code,
            location: locationName,
            change:
              input.type === 'TO_DAMAGED'
                ? `${q} moved to damaged`
                : `${input.type === 'ADD' ? '+' : '−'}${q}`,
            reason: input.reason,
            note: input.note,
            approvedBy,
          },
        },
        tx,
      );
      return { id: adjustment.id };
    });
  }

  // ── Damaged stock (the Owner decides) ──────────────────────────────────

  async damaged() {
    const items = await this.prisma.damagedItem.findMany({
      where: { closedAt: null },
      orderBy: { createdAt: 'desc' },
      include: {
        sku: { include: { product: true, variant: true, piece: true } },
        location: true,
        decidedBy: { select: { fullName: true } },
      },
    });
    return items.map((d) => ({
      id: d.id,
      skuId: d.skuId,
      code: d.sku.code,
      product: d.sku.product.name,
      variant: d.sku.variant.name,
      piece: d.sku.product.sellAs === 'SET' ? d.sku.piece.name : null,
      quantity: d.quantity,
      location: d.location.name,
      source: d.source,
      note: d.note,
      date: d.createdAt.toISOString(),
      decision: d.decision,
      decidedBy: d.decidedBy?.fullName ?? null,
    }));
  }

  /**
   * Back to sellable / clearance → stock is for sale again; write off → stock leaves;
   * return to supplier → recorded as waiting: the stock leaves with the supplier return (Phase 08).
   */
  async decideDamaged(
    input: { decisions: { id: string; decision: DamageDecision }[] } & PinInput,
    by: AuthContext,
  ) {
    const approvedBy = await this.approvals.verifyPin(
      input,
      'STOCK_MANAGE',
      'DAMAGE_DECISION',
      { items: input.decisions.length },
      by,
    );
    return runInTransaction(this.prisma, async (tx) => {
      const now = this.clock.now();
      const done: string[] = [];
      for (const { id, decision } of input.decisions) {
        const item = await tx.damagedItem.findUnique({ where: { id }, include: { sku: true } });
        if (!item || item.closedAt) throw notFound('Damaged item');
        const label = DECISION_LABEL[decision];
        const leaves = decision !== 'RETURN_TO_SUPPLIER';
        if (leaves) {
          const sellable = decision === 'BACK_TO_SELLABLE' || decision === 'CLEARANCE';
          const adjustment = await tx.stockAdjustment.create({
            data: {
              reason: `Owner decision: ${label}`,
              note: item.note,
              createdById: by.userId,
              approvedById: approvedBy,
              lines: {
                create: {
                  skuId: item.skuId,
                  locationId: item.locationId,
                  fromStatus: 'DAMAGED',
                  toStatus: sellable ? 'SELLABLE' : 'DAMAGED',
                  qtyChange: -item.quantity,
                },
              },
            },
          });
          const changes: StockChange[] = [
            {
              skuId: item.skuId,
              locationId: item.locationId,
              status: 'DAMAGED',
              qty: -item.quantity,
              reason: sellable ? 'UNDAMAGE' : 'ADJUSTMENT',
            },
          ];
          if (sellable) {
            changes.push({
              skuId: item.skuId,
              locationId: item.locationId,
              status: 'SELLABLE',
              qty: item.quantity,
              reason: 'UNDAMAGE',
            });
          }
          await this.stock.apply(tx, changes, {
            userId: by.userId,
            sourceType: 'ADJUSTMENT',
            sourceId: adjustment.id,
            note:
              decision === 'CLEARANCE'
                ? 'Owner decision: clearance — sell with a discount at the POS'
                : `Owner decision: ${label}`,
          });
        }
        await tx.damagedItem.update({
          where: { id },
          data: {
            decision,
            decidedAt: now,
            decidedById: approvedBy,
            closedAt: leaves ? now : null,
          },
        });
        done.push(`${item.quantity} × ${item.sku.code}: ${label}`);
      }
      await this.activity.log(
        {
          action: 'DAMAGE_DECIDED',
          userId: by.userId,
          workstationId: by.workstationId,
          details: { decisions: done, approvedBy },
        },
        tx,
      );
      return { saved: done.length };
    });
  }

  // ── Stock count (per location, approved with a PIN) ────────────────────

  /** The open count for a location, or null. */
  async currentCount(locationId: string) {
    const count = await this.prisma.stockCount.findFirst({
      where: { locationId, status: 'DRAFT' },
      include: {
        location: true,
        createdBy: { select: { fullName: true } },
        lines: {
          include: {
            sku: {
              include: { product: { include: { category: true } }, variant: true, piece: true },
            },
          },
        },
      },
    });
    if (!count) return null;
    const levels = await this.prisma.stockLevel.findMany({
      where: { locationId, skuId: { in: count.lines.map((l) => l.skuId) } },
    });
    const nowQty = new Map(levels.map((l) => [l.skuId, l.onHand]));
    return {
      id: count.id,
      locationId: count.locationId,
      location: count.location.name,
      createdAt: count.createdAt.toISOString(),
      createdBy: count.createdBy.fullName,
      lines: count.lines
        .map((l) => ({
          skuId: l.skuId,
          code: l.sku.code,
          product: l.sku.product.name,
          category: l.sku.product.category.name,
          variant: l.sku.variant.name,
          piece: l.sku.product.sellAs === 'SET' ? l.sku.piece.name : null,
          // What the system says now (it may have changed since the count began).
          systemQty: nowQty.get(l.skuId) ?? 0,
          countedQty: l.countedQty,
        }))
        .sort((a, b) => a.product.localeCompare(b.product) || a.code.localeCompare(b.code)),
    };
  }

  /**
   * Start a count: every active SKU (optionally of some categories) and every inactive one that still
   * has units there; counted = system to begin. While it is open, those items are locked in that
   * room (StockService), so the approval only corrects what was really miscounted.
   */
  async startCount(input: { locationId: string; categoryIds: string[] }, by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const locations = await this.stock.locations(tx);
      const location = locations.byId.get(input.locationId);
      if (!location) throw notFound('Location');
      if (
        await tx.stockCount.findFirst({ where: { locationId: input.locationId, status: 'DRAFT' } })
      ) {
        throw refuse(
          'COUNT_OPEN',
          `A count of the ${location} is already open. Finish or cancel it first.`,
        );
      }
      const skus = await tx.sku.findMany({
        where: {
          ...(input.categoryIds.length
            ? { product: { categoryId: { in: input.categoryIds } } }
            : {}),
          // Everything for sale, and anything switched off that still has units here: those are
          // on the shelf too and must be counted.
          OR: [
            { isActive: true, product: { isActive: true } },
            { stockLevels: { some: { locationId: input.locationId, onHand: { gt: 0 } } } },
          ],
        },
        include: { stockLevels: { where: { locationId: input.locationId } } },
      });
      const count = await tx.stockCount.create({
        data: {
          locationId: input.locationId,
          createdById: by.userId,
          lines: {
            create: skus.map((s) => {
              const qty = s.stockLevels[0]?.onHand ?? 0;
              return { skuId: s.id, systemQty: qty, countedQty: qty };
            }),
          },
        },
      });
      await this.activity.log(
        {
          action: 'STOCK_COUNT_STARTED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'StockCount',
          entityId: count.id,
          details: { location, items: skus.length },
        },
        tx,
      );
      return { id: count.id };
    });
  }

  async saveCount(
    id: string,
    lines: { skuId: string; countedQty: number }[],
    tx: Tx = this.prisma,
  ) {
    const count = await tx.stockCount.findUnique({ where: { id } });
    if (!count) throw notFound('Stock count');
    if (count.status !== 'DRAFT') throw refuse('COUNT_CLOSED', 'This count is already finished.');
    for (const line of lines) {
      const updated = await tx.stockCountLine.updateMany({
        where: { countId: id, skuId: line.skuId },
        data: { countedQty: line.countedQty },
      });
      if (updated.count !== 1) throw refuse('NOT_IN_COUNT', 'An item is not part of this count.');
    }
    return { saved: true };
  }

  /** Approve: each difference (counted − what the system says now) becomes an adjustment. */
  async approveCount(
    id: string,
    input: { lines: { skuId: string; countedQty: number }[] } & PinInput,
    by: AuthContext,
  ) {
    const approvedBy = await this.approvals.verifyPin(
      input,
      'STOCK_MANAGE',
      'STOCK_COUNT',
      { count: id },
      by,
    );
    return runInTransaction(this.prisma, async (tx) => {
      await this.saveCount(id, input.lines, tx);
      const count = await tx.stockCount.findUniqueOrThrow({
        where: { id },
        include: { lines: true, location: true },
      });
      const levels = await tx.stockLevel.findMany({
        where: { locationId: count.locationId, skuId: { in: count.lines.map((l) => l.skuId) } },
      });
      const nowQty = new Map(levels.map((l) => [l.skuId, l.onHand]));
      const diffs = count.lines
        .map((l) => ({
          skuId: l.skuId,
          systemQty: nowQty.get(l.skuId) ?? 0,
          countedQty: l.countedQty,
        }))
        .filter((l) => l.countedQty !== l.systemQty);
      const settings = await tx.businessSettings.findUnique({ where: { id: 1 } });
      const reason = `Stock count ${shopDate(this.clock.now(), settings?.timeZone)}`;
      let adjustmentId: string | null = null;
      if (diffs.length) {
        const adjustment = await tx.stockAdjustment.create({
          data: {
            reason,
            note: count.location.name,
            createdById: by.userId,
            approvedById: approvedBy,
            lines: {
              create: diffs.map((d) => ({
                skuId: d.skuId,
                locationId: count.locationId,
                fromStatus: 'SELLABLE',
                toStatus: 'SELLABLE',
                qtyChange: d.countedQty - d.systemQty,
              })),
            },
          },
        });
        adjustmentId = adjustment.id;
        await this.stock.apply(
          tx,
          diffs.map((d) => ({
            skuId: d.skuId,
            locationId: count.locationId,
            status: 'SELLABLE' as const,
            qty: d.countedQty - d.systemQty,
            reason: 'COUNT' as const,
          })),
          { userId: by.userId, sourceType: 'COUNT', sourceId: count.id, note: reason },
        );
      }
      for (const d of diffs) {
        await tx.stockCountLine.updateMany({
          where: { countId: id, skuId: d.skuId },
          data: { systemQty: d.systemQty },
        });
      }
      await tx.stockCount.update({
        where: { id },
        data: { status: 'APPROVED', approvedById: approvedBy, approvedAt: this.clock.now() },
      });
      const codes = await this.codes(
        tx,
        diffs.map((d) => d.skuId),
      );
      await this.activity.log(
        {
          action: 'STOCK_COUNT_APPROVED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'StockCount',
          entityId: id,
          details: {
            location: count.location.name,
            reason,
            differences: diffs.map(
              (d) => `${codes.get(d.skuId)}: ${d.systemQty} → ${d.countedQty}`,
            ),
            approvedBy,
            adjustmentId,
          },
        },
        tx,
      );
      return { differences: diffs.length };
    });
  }

  async cancelCount(id: string, by: AuthContext) {
    const count = await this.prisma.stockCount.findUnique({
      where: { id },
      include: { location: true },
    });
    if (!count) throw notFound('Stock count');
    if (count.status !== 'DRAFT') throw refuse('COUNT_CLOSED', 'This count is already finished.');
    await this.prisma.$transaction(async (tx) => {
      await tx.stockCount.update({ where: { id }, data: { status: 'CANCELLED' } });
      await this.activity.log(
        {
          action: 'STOCK_COUNT_CANCELLED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'StockCount',
          entityId: id,
          details: { location: count.location.name },
        },
        tx,
      );
    });
    return { saved: true };
  }

  private async codes(tx: Tx, skuIds: string[]) {
    const rows = await tx.sku.findMany({
      where: { id: { in: skuIds } },
      select: { id: true, code: true },
    });
    return new Map(rows.map((r) => [r.id, r.code]));
  }
}
