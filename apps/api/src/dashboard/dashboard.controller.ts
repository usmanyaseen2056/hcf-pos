import { Controller, Get } from '@nestjs/common';
import { RequirePermission, SignedIn } from '../auth/access.js';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { Clock } from '../common/clock.js';
import { DEFAULT_TIME_ZONE, localParts, zonedTimeToUtc } from '../common/shop-time.js';
import { RestockService } from '../inventory/restock.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Dashboard figures from real data. Sales figures stay 0.00 until invoices exist (Phase 05). */
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly restock: RestockService,
  ) {}

  private async todayStart(): Promise<Date> {
    const s = await this.prisma.businessSettings.findUnique({
      where: { id: 1 },
      select: { timeZone: true },
    });
    const tz = s?.timeZone ?? DEFAULT_TIME_ZONE;
    const p = localParts(this.clock.now(), tz);
    return zonedTimeToUtc({ year: p.year, month: p.month, day: p.day, hour: 0, minute: 0 }, tz);
  }

  @SignedIn()
  @Get()
  async summary() {
    const since = await this.todayStart();
    const [sales, open, customers, products, lowStock] = await Promise.all([
      this.prisma.$queryRaw<{ total: string; count: bigint }[]>`
        SELECT coalesce(sum(subtotal), 0)::text AS total, count(*) AS count
        FROM "Invoice" WHERE "issuedAt" >= ${since} AND status <> 'CANCELLED'`,
      this.prisma.$queryRaw<{ owed: string; count: bigint }[]>`
        SELECT coalesce(sum(total - "amountPaid" - "amountCredited"), 0)::text AS owed, count(*) AS count
        FROM "Invoice" WHERE total - "amountPaid" - "amountCredited" > 0 AND status <> 'CANCELLED'`,
      this.prisma.customer.count({ where: { isActive: true } }),
      this.prisma.product.count({ where: { isActive: true } }),
      this.prisma.$queryRaw<
        { product: string; variant: string; code: string; available: number }[]
      >`
        SELECT p.name AS product, v.name AS variant, s.code,
               (coalesce(sum(l."onHand"), 0)
                - coalesce((SELECT sum(r.quantity) FROM "StockReservation" r
                            WHERE r."skuId" = s.id AND r.status = 'ACTIVE'), 0))::int AS available
        FROM "Sku" s
        JOIN "Product" p ON p.id = s."productId"
        JOIN "Variant" v ON v.id = s."variantId"
        LEFT JOIN "StockLevel" l ON l."skuId" = s.id
        WHERE s."isActive" AND p."isActive"
        GROUP BY s.id, p.name, v.name, s.code, s."lowStockLevel"
        HAVING (coalesce(sum(l."onHand"), 0)
                - coalesce((SELECT sum(r.quantity) FROM "StockReservation" r
                            WHERE r."skuId" = s.id AND r.status = 'ACTIVE'), 0)) <= s."lowStockLevel"
        ORDER BY available, p.name LIMIT 8`,
    ]);
    return {
      salesToday: sales[0]?.total ?? '0',
      invoicesToday: Number(sales[0]?.count ?? 0),
      customersOwe: open[0]?.owed ?? '0',
      openBalances: Number(open[0]?.count ?? 0),
      customers,
      products,
      lowStock,
    };
  }

  /** Owner-only figures (cost and profit). */
  @RequirePermission('SEE_COST_PROFIT')
  @Get('owner')
  async owner(@Auth() auth: AuthContext) {
    const since = await this.todayStart();
    const [stock, profit, restock] = await Promise.all([
      this.prisma.$queryRaw<{ value: string }[]>`
        SELECT coalesce(sum(l."onHand" * s."avgCost"), 0)::numeric(14,2)::text AS value
        FROM "StockLevel" l JOIN "Sku" s ON s.id = l."skuId"`,
      this.prisma.$queryRaw<{ sales: string; cost: string }[]>`
        SELECT coalesce(sum(i.subtotal), 0)::text AS sales,
               coalesce((SELECT sum(c."unitCost" * c.quantity)
                         FROM "InvoiceLineComponent" c JOIN "InvoiceLine" l ON l.id = c."lineId"
                         JOIN "Invoice" i2 ON i2.id = l."invoiceId"
                         WHERE i2."issuedAt" >= ${since} AND i2.status <> 'CANCELLED'), 0)::numeric(14,2)::text AS cost
        FROM "Invoice" i WHERE i."issuedAt" >= ${since} AND i.status <> 'CANCELLED'`,
      // The Re-stock card links to Inventory → Re-stock, which needs STOCK_MANAGE.
      auth.permissions.has('STOCK_MANAGE') ? this.restock.list(auth) : null,
    ]);
    return {
      stockValueAtCost: stock[0]?.value ?? '0.00',
      salesToday: profit[0]?.sales ?? '0',
      costToday: profit[0]?.cost ?? '0.00',
      ...(restock ? { restockNeeded: restock.count } : {}),
    };
  }
}
