import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CalculationError,
  money,
  round2,
  setAvailableQuantity,
  setFromPieces,
  setSummary,
  sum,
  titleCase,
  type Discount,
} from '@hcf/core';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { runInTransaction, type Tx } from '../db/transaction.js';
import type { Prisma } from '../generated/prisma/client.js';
import { priceInSetNow } from '../inventory/stock-view.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { checkAttributes } from './attributes.js';
import type { SetInput } from './set-input.js';

const invalid = (message: string, path?: string) =>
  new AppError(
    'INVALID_SET',
    message,
    HttpStatus.BAD_REQUEST,
    path ? [{ path, message }] : undefined,
  );

const discountOf = (
  type: 'PERCENT' | 'AMOUNT' | null,
  value: { toFixed(n: number): string } | null,
) => (type && value ? ({ type, value: value.toFixed(2) } as Discount) : null);

const skuInclude = {
  variant: true,
  product: true,
  stockLevels: true,
} satisfies Prisma.SkuInclude;
type ItemSku = Prisma.SkuGetPayload<{ include: typeof skuInclude }>;

/**
 * Sets built from products that already exist (Inventory → Add set; calculations.md §18).
 * A set has no SKUs or stock: selling it takes stock from its items, which stay sellable alone.
 */
@Injectable()
export class SetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  /** Single products to pick for a set, with each colour's price and stock (cost for the Owner). */
  async searchItems(search: string, viewer: AuthContext) {
    const seeCost = viewer.permissions.has('SEE_COST_PROFIT');
    const q = search.trim();
    const products = await this.prisma.product.findMany({
      where: {
        sellAs: 'SINGLE',
        isActive: true,
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { skus: { some: { code: { contains: q, mode: 'insensitive' } } } },
              ],
            }
          : {}),
      },
      include: { category: true, skus: { where: { isActive: true }, include: skuInclude } },
      orderBy: { name: 'asc' },
      take: 30,
    });
    const reserved = await this.reservedOf(products.flatMap((p) => p.skus.map((s) => s.id)));
    return products
      .filter((p) => p.skus.length > 0)
      .map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category.name,
        hasPhoto: p.mainImageId !== null,
        colours: p.skus
          .sort((a, b) => a.variant.name.localeCompare(b.variant.name))
          .map((s) => this.colour(s, reserved, seeCost)),
      }));
  }

  private async reservedOf(skuIds: string[]) {
    const rows = skuIds.length
      ? await this.prisma.stockReservation.groupBy({
          by: ['skuId'],
          where: { skuId: { in: skuIds }, status: 'ACTIVE' },
          _sum: { quantity: true },
        })
      : [];
    return new Map(rows.map((r) => [r.skuId, r._sum.quantity ?? 0]));
  }

  private colour(s: ItemSku, reserved: Map<string, number>, seeCost: boolean) {
    const onHand = s.stockLevels.reduce((t, l) => t + l.onHand, 0);
    return {
      skuId: s.id,
      variant: s.variant.name,
      code: s.code,
      price: s.price.toFixed(2),
      available: Math.max(0, onHand - (reserved.get(s.id) ?? 0)),
      ...(seeCost ? { cost: s.avgCost.toFixed(2) } : {}),
    };
  }

  /** The set for the builder: items, colour versions and their figures. */
  async get(id: string, viewer: AuthContext) {
    const seeCost = viewer.permissions.has('SEE_COST_PROFIT');
    const p = await this.prisma.product.findUnique({
      where: { id },
      include: {
        category: true,
        variants: { orderBy: { name: 'asc' } },
        setItems: {
          orderBy: { sortOrder: 'asc' },
          include: {
            item: { include: { skus: { include: skuInclude } } },
            skus: true,
          },
        },
      },
    });
    if (!p || p.sellAs !== 'SET')
      throw new AppError('NOT_FOUND', 'This set does not exist.', HttpStatus.NOT_FOUND);
    const reserved = await this.reservedOf(p.setItems.flatMap((i) => i.item.skus.map((s) => s.id)));
    const setDiscount = discountOf(p.setDiscountType, p.setDiscountValue);
    return {
      id: p.id,
      name: p.name,
      categoryId: p.categoryId,
      categoryName: p.category.name,
      taxCategoryId: p.taxCategoryId,
      description: p.description,
      attributes: p.attributes as Record<string, string | number>,
      isActive: p.isActive,
      hasPhoto: p.mainImageId !== null,
      allowPieceRemoval: p.allowPieceRemoval,
      pieceRemovalRule: p.pieceRemovalRule,
      setDiscount,
      items: p.setItems.map((i) => ({
        id: i.id,
        itemId: i.itemId,
        name: i.item.name,
        quantity: i.quantity,
        discount: discountOf(i.discountType, i.discountValue),
        colours: i.item.skus
          .filter((s) => s.isActive || i.skus.some((x) => x.skuId === s.id))
          .sort((a, b) => a.variant.name.localeCompare(b.variant.name))
          .map((s) => this.colour(s, reserved, seeCost)),
      })),
      versions: p.variants.map((v) => {
        const parts = p.setItems.flatMap((i) => {
          const link = i.skus.find((x) => x.variantId === v.id);
          const sku = link && i.item.skus.find((s) => s.id === link.skuId);
          return link && sku ? [{ i, link, sku }] : [];
        });
        const savedF = round2(
          sum(parts.map((x) => money(x.link.priceInSet.toString()).times(x.i.quantity))),
        );
        const nowF = round2(
          sum(parts.map((x) => priceInSetNow(x.sku.price.toFixed(2), x.i).times(x.i.quantity))),
        );
        const S = v.setPrice ?? savedF;
        const owner = parts.length
          ? setSummary({
              setPrice: S.toString(),
              pieces: parts.map((x) => ({
                individualPrice: x.link.priceInSet.toString(),
                cost: x.sku.avgCost.toString(),
                quantity: x.i.quantity,
              })),
            })
          : null;
        return {
          id: v.id,
          name: v.name,
          isActive: v.isActive,
          skus: Object.fromEntries(parts.map((x) => [x.i.itemId, x.sku.id])),
          setPrice: S.toFixed(2),
          /** "Pieces now add up to $X; set price is still $Y" when the items' prices changed. */
          piecesNow: nowF.equals(savedF) ? null : nowF.toFixed(2),
          available: parts.length
            ? setAvailableQuantity(
                parts.map((x) => ({
                  available: this.colour(x.sku, reserved, false).available,
                  quantity: x.i.quantity,
                })),
              )
            : 0,
          ...(seeCost && owner
            ? { cost: owner.cost.toFixed(2), profit: owner.profit.toFixed(2) }
            : {}),
        };
      }),
    };
  }

  /** Create (id = null) or update a set. The set price of each version is fixed here. */
  async save(id: string | null, input: SetInput, by: AuthContext): Promise<{ id: string }> {
    return runInTransaction(this.prisma, async (tx) => {
      const result = await this.saveInTx(tx, id, input);
      await this.activity.log(
        {
          action: id ? 'PRODUCT_UPDATED' : 'PRODUCT_CREATED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Product',
          entityId: result.id,
          details: result.details,
        },
        tx,
      );
      return { id: result.id };
    });
  }

  /** The whole save inside the caller's transaction (also used by the Excel import). */
  async saveInTx(tx: Tx, id: string | null, input: SetInput) {
    const existing = id
      ? await tx.product.findUnique({
          where: { id },
          include: { variants: true, setItems: true },
        })
      : null;
    if (id && (!existing || existing.sellAs !== 'SET'))
      throw new AppError('NOT_FOUND', 'This set does not exist.', HttpStatus.NOT_FOUND);

    const category = await tx.category.findUnique({
      where: { id: input.categoryId },
      include: { attributes: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!category || (!category.isActive && category.id !== existing?.categoryId))
      throw invalid('Choose a category.', 'categoryId');
    const tax = await tx.taxCategory.findUnique({ where: { id: input.taxCategoryId } });
    if (!tax) throw invalid('Choose the tax.', 'taxCategoryId');
    const twin = await tx.product.findFirst({
      where: {
        categoryId: category.id,
        name: { equals: input.name.trim(), mode: 'insensitive' },
        ...(id ? { id: { not: id } } : {}),
      },
    });
    if (twin) throw invalid(`"${twin.name}" already exists in ${category.name}.`, 'name');
    const attributes = checkAttributes(category.name, category.attributes, input.attributes);
    if (attributes.problems.length) throw invalid(attributes.problems.join('. '), 'attributes');

    // ── The items: single products, each once ───────────────────────────
    const itemIds = input.items.map((i) => i.itemId);
    if (new Set(itemIds).size !== itemIds.length)
      throw invalid('A product is in the set twice: change its quantity instead.', 'items');
    const products = await tx.product.findMany({
      where: { id: { in: itemIds } },
      include: { skus: { include: skuInclude } },
    });
    input.items.forEach((item, i) => {
      const product = products.find((x) => x.id === item.itemId);
      if (!product) throw invalid('One of the products does not exist.', `items.${i}.itemId`);
      if (product.sellAs !== 'SINGLE')
        throw invalid(
          `${product.name} is a set: a set is built from single items.`,
          `items.${i}.itemId`,
        );
      const old = item.id && existing?.setItems.find((x) => x.id === item.id);
      if (item.id && (!old || old.itemId !== item.itemId))
        throw invalid('A piece of another set was sent.', `items.${i}`);
      if (!product.isActive && !old)
        throw invalid(`${product.name} is not for sale any more.`, `items.${i}.itemId`);
    });

    // ── The colour versions: one SKU of every item, and the set price ──────
    const names = input.versions.map((v) => titleCase(v.name));
    if (new Set(names.map((n) => n.toLowerCase())).size !== names.length)
      throw invalid('Two colour versions have the same name.', 'versions');
    const versions = input.versions.map((v, vi) => {
      const old = v.id && existing?.variants.find((x) => x.id === v.id);
      if (v.id && !old)
        throw invalid('A colour version of another set was sent.', `versions.${vi}`);
      const parts = input.items.map((item, ii) => {
        const skuId = v.skus[item.itemId];
        const product = products.find((x) => x.id === item.itemId)!;
        const sku = product.skus.find((s) => s.id === skuId);
        if (!sku)
          throw invalid(
            `Choose the colour of ${product.name} for "${names[vi]}".`,
            `versions.${vi}.skus.${ii}`,
          );
        return { item, sku };
      });
      let figures;
      try {
        figures = setFromPieces({
          pieces: parts.map((x) => ({
            price: x.sku.price.toFixed(2),
            quantity: x.item.quantity,
            discount: x.item.discount,
          })),
          setDiscount: input.setDiscount,
        });
      } catch (e) {
        if (e instanceof CalculationError) throw invalid(e.message, 'setDiscount');
        throw e;
      }
      return { input: v, name: names[vi]!, old, parts, figures };
    });

    // ── Write ────────────────────────────────────────────────────────────
    const data = {
      name: input.name.trim(),
      categoryId: category.id,
      taxCategoryId: tax.id,
      description: input.description,
      attributes: attributes.values,
      isActive: input.isActive,
      allowPieceRemoval: input.allowPieceRemoval,
      pieceRemovalRule: input.pieceRemovalRule,
      setDiscountType: input.setDiscount?.type ?? null,
      setDiscountValue: input.setDiscount ? money(input.setDiscount.value).toFixed(2) : null,
    };
    const set = existing
      ? await tx.product.update({ where: { id: existing.id }, data })
      : await tx.product.create({ data: { ...data, sellAs: 'SET' } });

    // Pieces taken out of the set: their links go (a set item is not a financial record).
    const keptItems = input.items.flatMap((i) => (i.id ? [i.id] : []));
    const dropped = existing?.setItems.filter((x) => !keptItems.includes(x.id)) ?? [];
    if (dropped.length) {
      await tx.setItemSku.deleteMany({ where: { setItemId: { in: dropped.map((x) => x.id) } } });
      await tx.setItem.deleteMany({ where: { id: { in: dropped.map((x) => x.id) } } });
    }
    const setItemIds = new Map<string, string>();
    for (const [sortOrder, item] of input.items.entries()) {
      const itemData = {
        quantity: item.quantity,
        discountType: item.discount?.type ?? null,
        discountValue: item.discount ? money(item.discount.value).toFixed(2) : null,
        sortOrder,
      };
      const row = item.id
        ? await tx.setItem.update({ where: { id: item.id }, data: itemData })
        : await tx.setItem.create({ data: { ...itemData, setId: set.id, itemId: item.itemId } });
      setItemIds.set(item.itemId, row.id);
    }

    for (const v of versions) {
      const variantData = {
        name: v.name,
        isActive: v.input.isActive,
        setPrice: v.figures.setPrice.toFixed(2),
      };
      const variant = v.old
        ? await tx.variant.update({ where: { id: v.old.id }, data: variantData })
        : await tx.variant.create({ data: { ...variantData, productId: set.id } });
      await tx.setItemSku.deleteMany({ where: { variantId: variant.id } });
      await tx.setItemSku.createMany({
        data: v.parts.map((x, i) => ({
          setItemId: setItemIds.get(x.item.itemId)!,
          variantId: variant.id,
          skuId: x.sku.id,
          priceInSet: v.figures.pieces[i]!.priceInSet.toFixed(2),
        })),
      });
    }
    // Colour versions left out of the form are made inactive, never deleted (old sales use them).
    if (existing) {
      const kept = versions.flatMap((v) => (v.old ? [v.old.id] : []));
      await tx.variant.updateMany({
        where: { productId: set.id, id: { notIn: kept } },
        data: { isActive: false },
      });
    }

    return {
      id: set.id,
      details: {
        name: set.name,
        sellAs: 'SET',
        pieces: input.items.map((i) => {
          const product = products.find((x) => x.id === i.itemId)!;
          return `${i.quantity} × ${product.name}${i.discount ? ` (−${i.discount.type === 'PERCENT' ? `${i.discount.value}%` : `$${i.discount.value}`} each)` : ''}`;
        }),
        setDiscount: input.setDiscount,
        versions: versions.map((v) => ({ name: v.name, setPrice: v.figures.setPrice.toFixed(2) })),
      },
    };
  }
}
