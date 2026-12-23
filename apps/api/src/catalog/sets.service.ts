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
import type { ProductInput } from './product-input.js';
import { ProductsService } from './products.service.js';
import type { NewSetSku, SetInput } from './set-input.js';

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
    private readonly products: ProductsService,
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

  /** Showroom and Warehouse ids, read once (the stock of each colour is shown per location). */
  private locationIds: { showroom?: string; warehouse?: string } | null = null;
  private async loadLocations() {
    if (this.locationIds) return;
    const rows = await this.prisma.location.findMany({ select: { id: true, name: true } });
    this.locationIds = {
      showroom: rows.find((l) => l.name === 'Showroom')?.id,
      warehouse: rows.find((l) => l.name === 'Warehouse')?.id,
    };
  }

  private async reservedOf(skuIds: string[]) {
    await this.loadLocations();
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
    const at = (locationId: string | undefined) =>
      s.stockLevels.find((l) => l.locationId === locationId)?.onHand ?? 0;
    return {
      skuId: s.id,
      variant: s.variant.name,
      code: s.code,
      price: s.price.toFixed(2),
      isActive: s.isActive,
      showroom: at(this.locationIds?.showroom),
      warehouse: at(this.locationIds?.warehouse),
      available: Math.max(0, onHand - (reserved.get(s.id) ?? 0)),
      lowStockLevel: s.lowStockLevel,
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
        itemActive: i.item.isActive,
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
      const result = await this.saveInTx(tx, id, input, by);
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
  async saveInTx(
    tx: Tx,
    id: string | null,
    input: SetInput,
    by: Pick<AuthContext, 'userId' | 'permissions'>,
  ) {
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

    const newSkus = input.versions.flatMap((v) =>
      Object.values(v.skus).filter((x): x is NewSetSku => typeof x !== 'string'),
    );
    if (!by.permissions.has('SEE_COST_PROFIT') && newSkus.some((x) => x.cost !== undefined)) {
      throw new AppError(
        'COST_NOT_ALLOWED',
        'Only people who may see purchase cost can set it.',
        HttpStatus.FORBIDDEN,
      );
    }

    // ── The pieces: each once, referred to by key ───────────────────────
    const keyOf = (item: SetInput['items'][number]) => item.key ?? item.itemId!;
    const keys = input.items.map(keyOf);
    if (new Set(keys).size !== keys.length) throw invalid('A piece is in the set twice.', 'items');
    const chosen = input.items.flatMap((i) => (i.itemId ? [i.itemId] : []));
    if (new Set(chosen).size !== chosen.length)
      throw invalid('A product is in the set twice: change its quantity instead.', 'items');
    const names = input.versions.map((v) => titleCase(v.name));
    if (new Set(names.map((n) => n.toLowerCase())).size !== names.length)
      throw invalid('Two colour versions have the same name.', 'versions');
    input.versions.forEach((v, vi) => {
      input.items.forEach((item, ii) => {
        const value = v.skus[keyOf(item)];
        if (value === undefined)
          throw invalid(
            `Choose the colour of piece ${ii + 1} for "${names[vi]}".`,
            `versions.${vi}.skus.${ii}`,
          );
        if (item.newItem && typeof value === 'string')
          throw invalid('A new piece has no colours yet.', `versions.${vi}.skus.${ii}`);
      });
    });

    // ── New pieces become single products, in this same transaction ────
    const itemIdOf = new Map<string, string>();
    const skuIdOf = new Map<string, string>(); // `${versionIndex}|${key}` → SKU id
    const madeItems: string[] = [];
    const madeColours: string[] = [];
    let supplierId = input.supplierId ?? null;
    if (input.items.some((i) => i.newItem)) {
      if (input.newSupplierName) {
        const found = await tx.supplier.findFirst({
          where: { name: { equals: input.newSupplierName, mode: 'insensitive' } },
        });
        supplierId =
          found?.id ?? (await tx.supplier.create({ data: { name: input.newSupplierName } })).id;
      } else if (supplierId && !(await tx.supplier.findUnique({ where: { id: supplierId } }))) {
        throw invalid('Choose a supplier.', 'supplierId');
      }
    }
    for (const item of input.items) {
      if (item.itemId) {
        itemIdOf.set(keyOf(item), item.itemId);
        continue;
      }
      const key = keyOf(item);
      const pieceName = item.newItem!.name.trim();
      const productInput: ProductInput = {
        // Named after the set, so two sets may both have a "Sofa" (names are unique per category).
        name: `${input.name.trim()} — ${pieceName}`,
        categoryId: category.id,
        supplierId,
        newSupplierName: null,
        taxCategoryId: tax.id,
        description: pieceName,
        sellAs: 'SINGLE',
        attributes: input.attributes,
        isActive: true,
        // A piece made here is sold in its set: the sale screen shows the set, not the piece,
        // until "Also sell on its own" is ticked on the item (owner 2026-12-22).
        sellOnItsOwn: false,
        pieces: [{ key: 'piece', name: pieceName, dimensions: item.newItem!.dimensions }],
        variants: input.versions.map((_, vi) => ({
          key: `v${vi}`,
          name: names[vi]!,
          isActive: true,
        })),
        skus: input.versions.map((v, vi) => {
          const x = v.skus[key] as NewSetSku;
          return {
            variantKey: `v${vi}`,
            pieceKey: 'piece',
            code: x.code,
            price: x.price,
            ...(x.cost !== undefined ? { cost: x.cost } : {}),
            lowStockLevel: x.lowStockLevel,
            restockLevel: x.restockLevel,
            isActive: true,
            openingShowroom: x.openingShowroom,
            openingWarehouse: x.openingWarehouse,
          };
        }),
      };
      const made = await this.products.saveInTx(tx, null, productInput, by);
      itemIdOf.set(key, made.id);
      madeItems.push(productInput.name);
      const madeSkus = await tx.sku.findMany({
        where: { productId: made.id },
        include: { variant: true },
      });
      names.forEach((name, vi) => {
        const sku = madeSkus.find((x) => x.variant.name.toLowerCase() === name.toLowerCase());
        if (sku) skuIdOf.set(`${vi}|${key}`, sku.id);
      });
    }
    // New colours of pieces the shop already has.
    for (const [vi, v] of input.versions.entries()) {
      for (const item of input.items) {
        const key = keyOf(item);
        const value = v.skus[key]!;
        if (typeof value === 'string') {
          skuIdOf.set(`${vi}|${key}`, value);
        } else if (item.itemId) {
          skuIdOf.set(
            `${vi}|${key}`,
            await this.products.addColourInTx(tx, item.itemId, { name: names[vi]!, ...value }, by),
          );
          madeColours.push(`${names[vi]} (piece ${input.items.indexOf(item) + 1})`);
        }
      }
    }

    // ── The items: single products ──────────────────────────────────────
    const itemIds = input.items.map((i) => itemIdOf.get(keyOf(i))!);
    const products = await tx.product.findMany({
      where: { id: { in: itemIds } },
      include: { skus: { include: skuInclude } },
    });
    input.items.forEach((item, i) => {
      const product = products.find((x) => x.id === itemIds[i]);
      if (!product) throw invalid('One of the products does not exist.', `items.${i}.itemId`);
      if (product.sellAs !== 'SINGLE')
        throw invalid(
          `${product.name} is a set: a set is built from single items.`,
          `items.${i}.itemId`,
        );
      const old = item.id && existing?.setItems.find((x) => x.id === item.id);
      if (item.id && (!old || old.itemId !== itemIds[i]))
        throw invalid('A piece of another set was sent.', `items.${i}`);
      if (!product.isActive && !old)
        throw invalid(`${product.name} is not for sale any more.`, `items.${i}.itemId`);
    });

    // ── The colour versions: one SKU of every item, and the set price ──────
    const versions = input.versions.map((v, vi) => {
      const old = v.id && existing?.variants.find((x) => x.id === v.id);
      if (v.id && !old)
        throw invalid('A colour version of another set was sent.', `versions.${vi}`);
      const parts = input.items.map((item, ii) => {
        const skuId = skuIdOf.get(`${vi}|${keyOf(item)}`);
        const product = products.find((x) => x.id === itemIds[ii])!;
        const sku = product.skus.find((s) => s.id === skuId);
        if (!sku)
          throw invalid(
            `Choose the colour of ${product.name} for "${names[vi]}".`,
            `versions.${vi}.skus.${ii}`,
          );
        return { item: { ...item, itemId: itemIds[ii]! }, sku };
      });
      const pieces = parts.map((x) => ({
        price: x.sku.price.toFixed(2),
        quantity: x.item.quantity,
        discount: x.item.discount,
      }));
      let figures;
      try {
        figures = setFromPieces({ pieces, setDiscount: v.setPrice ? null : input.setDiscount });
        if (v.setPrice) {
          // This colour's own set price (owner, 2026-12-22): exactly what was typed is saved.
          const own = money(v.setPrice);
          if (own.greaterThan(figures.piecesTotal))
            throw invalid(
              `The set price of "${names[vi]}" ($${own.toFixed(2)}) is more than its pieces cost one by one in the set ($${figures.piecesTotal.toFixed(2)}).`,
              `versions.${vi}.setPrice`,
            );
          const off = figures.piecesTotal.minus(own);
          figures = setFromPieces({
            pieces,
            setDiscount: off.greaterThan(0) ? { type: 'AMOUNT', value: off.toFixed(2) } : null,
          });
        }
      } catch (e) {
        if (e instanceof CalculationError) throw invalid(e.message, `versions.${vi}.setPrice`);
        throw e;
      }
      return { input: v, name: names[vi]!, old, parts, figures };
    });
    // The discount kept on the set: the one typed, or the first colour's when prices are per colour.
    const firstOff = versions[0]!.figures.setDiscountAmount;
    const setDiscount: SetInput['setDiscount'] = input.versions[0]!.setPrice
      ? firstOff.greaterThan(0)
        ? { type: 'AMOUNT', value: firstOff.toFixed(2) }
        : null
      : input.setDiscount;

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
      setDiscountType: setDiscount?.type ?? null,
      setDiscountValue: setDiscount ? money(setDiscount.value).toFixed(2) : null,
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
      const itemId = itemIds[sortOrder]!;
      const itemData = {
        quantity: item.quantity,
        discountType: item.discount?.type ?? null,
        discountValue: item.discount ? money(item.discount.value).toFixed(2) : null,
        sortOrder,
      };
      const row = item.id
        ? await tx.setItem.update({ where: { id: item.id }, data: itemData })
        : await tx.setItem.create({ data: { ...itemData, setId: set.id, itemId } });
      setItemIds.set(itemId, row.id);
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
        pieces: input.items.map((i, ii) => {
          const product = products.find((x) => x.id === itemIds[ii])!;
          return `${i.quantity} × ${product.name}${i.discount ? ` (−${i.discount.type === 'PERCENT' ? `${i.discount.value}%` : `$${i.discount.value}`} each)` : ''}`;
        }),
        setDiscount,
        versions: versions.map((v) => ({ name: v.name, setPrice: v.figures.setPrice.toFixed(2) })),
        ...(madeItems.length ? { newPieces: madeItems } : {}),
        ...(madeColours.length ? { newColours: madeColours } : {}),
      },
    };
  }
}
