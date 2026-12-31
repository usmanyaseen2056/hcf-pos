import { HttpStatus, Injectable } from '@nestjs/common';
import {
  availableQuantity,
  normalizeSkuCode,
  pieceDetail,
  pieceDetailProblem,
  restockLevelProblem,
  SKU_CODE_PATTERN,
  suggestSkuCode,
  titleCase,
} from '@hcf/core';
import { ActivityService } from '../activity/activity.service.js';
import { readAssetIfPresent, saveAsset } from '../assets/asset-store.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { AppConfigService } from '../config.service.js';
import { runInTransaction, type Tx } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StockService } from '../stock/stock.service.js';
import { checkAttributes } from './attributes.js';
import { checkPhoto, MAX_PHOTO_BYTES } from './photo.js';
import type { ProductInput } from './product-input.js';

export { MAX_PHOTO_BYTES };

const invalid = (message: string, path?: string) =>
  new AppError(
    'INVALID_PRODUCT',
    message,
    HttpStatus.BAD_REQUEST,
    path ? [{ path, message }] : undefined,
  );

/**
 * Add / edit single items (ProductEdit, AddProductDining mock-ups). Sets are built from these
 * items in SetsService (calculations.md §18).
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly stock: StockService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * The product form's "Generate" button (client 2026-12-31): the usual PRODUCT-COLOUR code, not
   * used by any other product in the shop nor by another row of the form (`taken`).
   */
  async suggestCode(input: {
    product: string;
    variant: string;
    productId?: string | undefined;
    taken: string[];
  }): Promise<{ code: string }> {
    const used = new Set(
      (
        await this.prisma.sku.findMany({
          where: input.productId ? { productId: { not: input.productId } } : {},
          select: { code: true },
        })
      ).map((s) => s.code),
    );
    input.taken.forEach((c) => used.add(normalizeSkuCode(c)));
    return {
      code: suggestSkuCode({ product: input.product, piece: null, variant: input.variant }, used),
    };
  }

  /** Everything the form needs. Purchase cost and profit only with SEE_COST_PROFIT. */
  async get(id: string, viewer: AuthContext) {
    const seeCost = viewer.permissions.has('SEE_COST_PROFIT');
    const p = await this.prisma.product.findUnique({
      where: { id },
      include: {
        category: true,
        supplier: true,
        pieces: { orderBy: { sortOrder: 'asc' } },
        variants: { orderBy: { name: 'asc' } },
        skus: { include: { stockLevels: { include: { location: true } } } },
        inSets: { include: { set: { select: { id: true, name: true, isActive: true } } } },
      },
    });
    if (!p) throw new AppError('NOT_FOUND', 'This product does not exist.', HttpStatus.NOT_FOUND);
    // A set is edited in the set builder (GET /sets/:id); here only what tells the screen so.
    if (p.sellAs === 'SET') return { id: p.id, name: p.name, sellAs: 'SET' as const };

    const reserved = await this.prisma.stockReservation.groupBy({
      by: ['skuId'],
      where: { skuId: { in: p.skus.map((s) => s.id) }, status: 'ACTIVE' },
      _sum: { quantity: true },
    });
    const reservedBy = new Map(reserved.map((r) => [r.skuId, r._sum.quantity ?? 0]));
    const skus = p.skus.map((s) => {
      const at = (name: string) => s.stockLevels.find((l) => l.location.name === name);
      const showroom = at('Showroom')?.onHand ?? 0;
      const warehouse = at('Warehouse')?.onHand ?? 0;
      const r = reservedBy.get(s.id) ?? 0;
      return {
        id: s.id,
        variantKey: s.variantId,
        pieceKey: s.pieceId,
        code: s.code,
        price: s.price.toFixed(2),
        ...(seeCost ? { cost: s.avgCost.toFixed(2) } : {}),
        lowStockLevel: s.lowStockLevel,
        restockLevel: s.restockLevel,
        isActive: s.isActive,
        stock: {
          showroom,
          warehouse,
          reserved: r,
          available: availableQuantity([showroom, warehouse], r),
          damaged: s.stockLevels.reduce((t, l) => t + l.damaged, 0),
        },
      };
    });
    return {
      id: p.id,
      name: p.name,
      categoryId: p.categoryId,
      categoryName: p.category.name,
      supplierId: p.supplierId,
      supplierName: p.supplier?.name ?? null,
      taxCategoryId: p.taxCategoryId,
      description: p.description,
      sellAs: 'SINGLE' as const,
      attributes: p.attributes as Record<string, string | number>,
      isActive: p.isActive,
      sellOnItsOwn: p.sellOnItsOwn,
      hasPhoto: !!p.mainImageId,
      pieces: p.pieces.map((x) => ({
        id: x.id,
        key: x.id,
        name: x.name,
        dimensions: x.dimensions,
      })),
      variants: p.variants.map((v) => ({
        id: v.id,
        key: v.id,
        name: v.name,
        isActive: v.isActive,
      })),
      skus,
      /** The sets this item is a piece of ("Part of: Modern Sofa Set"). */
      inSets: p.inSets.map((x) => ({ id: x.set.id, name: x.set.name, isActive: x.set.isActive })),
    };
  }

  /** Create (id = null) or update a single item, its colours and SKUs. */
  async save(id: string | null, input: ProductInput, by: AuthContext): Promise<{ id: string }> {
    const seeCost = by.permissions.has('SEE_COST_PROFIT');
    if (!seeCost && input.skus.some((s) => s.cost !== undefined)) {
      throw new AppError(
        'COST_NOT_ALLOWED',
        'Only people who may see purchase cost can set it.',
        HttpStatus.FORBIDDEN,
      );
    }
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
    input: ProductInput,
    by: Pick<AuthContext, 'userId' | 'permissions'>,
    options: {
      openingNote?: string;
      sourceType?: string;
      /** New products only: codes already used in the shop, shared across a whole import. */
      takenCodes?: Set<string>;
    } = {},
  ) {
    const seeCost = by.permissions.has('SEE_COST_PROFIT');
    // Finish names in Title Case ("grey" → "Grey").
    input = { ...input, variants: input.variants.map((v) => ({ ...v, name: titleCase(v.name) })) };
    const existing = id
      ? await tx.product.findUnique({
          where: { id },
          include: { pieces: true, variants: true, skus: true },
        })
      : null;
    if (id && !existing) {
      throw new AppError('NOT_FOUND', 'This product does not exist.', HttpStatus.NOT_FOUND);
    }
    if (existing && existing.sellAs !== 'SINGLE') {
      throw invalid('This is a set: change it in the set builder.');
    }

    // ── Product ──────────────────────────────────────────────────────────
    const category = await tx.category.findUnique({
      where: { id: input.categoryId },
      include: { attributes: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!category || (!category.isActive && category.id !== existing?.categoryId)) {
      throw invalid('Choose a category.', 'categoryId');
    }
    // Each piece: "W × D × H in", or the category's size (Beds: Single, Double, Queen, King/Master).
    input = {
      ...input,
      pieces: input.pieces.map((p, i) => {
        const detail = pieceDetail(p.dimensions, category);
        if (detail === undefined)
          throw invalid(
            `${pieceDetailProblem(p.dimensions ?? '', category)}.`,
            `pieces.${i}.dimensions`,
          );
        return { ...p, dimensions: detail };
      }),
    };
    const tax = await tx.taxCategory.findUnique({ where: { id: input.taxCategoryId } });
    if (!tax) throw invalid('Choose the tax.', 'taxCategoryId');
    const twin = await tx.product.findFirst({
      where: {
        categoryId: category.id,
        name: { equals: input.name.trim(), mode: 'insensitive' },
        ...(id ? { id: { not: id } } : {}),
      },
    });
    if (twin) {
      throw invalid(`"${twin.name}" already exists in ${category.name}.`, 'name');
    }
    const attributes = checkAttributes(category.name, category.attributes, input.attributes);
    if (attributes.problems.length) throw invalid(attributes.problems.join('. '), 'attributes');

    let supplierId = input.supplierId ?? null;
    if (input.newSupplierName) {
      const found = await tx.supplier.findFirst({
        where: { name: { equals: input.newSupplierName, mode: 'insensitive' } },
      });
      supplierId =
        found?.id ?? (await tx.supplier.create({ data: { name: input.newSupplierName } })).id;
    } else if (supplierId && !(await tx.supplier.findUnique({ where: { id: supplierId } }))) {
      throw invalid('Choose a supplier.', 'supplierId');
    }

    // ── Shape checks ─────────────────────────────────────────────────────
    const pieces = [{ ...input.pieces[0]!, name: input.name.trim() }];
    unique(
      input.variants.map((v) => v.name),
      'Two colours / finishes have the same name',
    );
    const pieceKeys = new Set(pieces.map((x) => x.key));
    const variantKeys = new Set(input.variants.map((v) => v.key));

    for (const s of input.skus) {
      if (!pieceKeys.has(s.pieceKey) || !variantKeys.has(s.variantKey)) {
        throw invalid('Every SKU must belong to a colour and a piece of this product.');
      }
    }
    for (const v of input.variants) {
      for (const piece of pieces) {
        const n = input.skus.filter((s) => s.variantKey === v.key && s.pieceKey === piece.key);
        if (n.length !== 1) {
          throw invalid(`"${v.name}" needs one SKU for the item.`);
        }
      }
    }
    if (existing) {
      for (const piece of existing.pieces) {
        if (!pieces.some((x) => x.id === piece.id)) {
          throw invalid(
            `The piece "${piece.name}" cannot be removed. Make its SKUs inactive instead.`,
          );
        }
      }
      for (const s of input.skus) {
        const old = s.id && existing.skus.find((x) => x.id === s.id);
        if (s.id && !old) throw invalid('An SKU of another product was sent.');
        if (old && (old.variantId !== s.variantKey || old.pieceId !== s.pieceKey)) {
          throw invalid(`SKU ${old.code} cannot move to another colour or piece.`);
        }
        if (old && (s.openingShowroom || s.openingWarehouse)) {
          throw invalid(
            `Opening stock is only for new SKUs. Use a stock adjustment for ${old.code}.`,
          );
        }
      }
    }

    // ── SKU codes: typed ones must be valid and unique; empty ones are made up ─
    const taken =
      !existing && options.takenCodes
        ? options.takenCodes
        : new Set(
            (
              await tx.sku.findMany({
                where: existing ? { productId: { not: existing.id } } : {},
                select: { code: true },
              })
            ).map((s) => s.code),
          );
    const typed = input.skus.filter((s) => s.code !== '').map((s) => normalizeSkuCode(s.code));
    for (const code of typed) {
      if (!SKU_CODE_PATTERN.test(code)) {
        throw invalid(`SKU "${code}": use 2–40 letters, digits and dashes.`, 'skus');
      }
      if (taken.has(code)) throw invalid(`SKU ${code} is already used by another product.`, 'skus');
    }
    unique(typed, 'Two SKUs have the same code');
    typed.forEach((c) => taken.add(c));
    const variantName = (k: string) => input.variants.find((v) => v.key === k)!.name;
    const codes = input.skus.map((s) => {
      if (s.code !== '') return normalizeSkuCode(s.code);
      const code = suggestSkuCode(
        {
          product: input.name,
          piece: null,
          variant: variantName(s.variantKey),
        },
        taken,
      );
      taken.add(code);
      return code;
    });

    // ── Write ────────────────────────────────────────────────────────────
    const productData = {
      name: input.name.trim(),
      categoryId: category.id,
      supplierId,
      taxCategoryId: tax.id,
      description: input.description,
      attributes: attributes.values,
      isActive: input.isActive,
      ...(input.sellOnItsOwn === undefined ? {} : { sellOnItsOwn: input.sellOnItsOwn }),
    };
    const product = existing
      ? await tx.product.update({ where: { id: existing.id }, data: productData })
      : await tx.product.create({ data: { ...productData, sellAs: 'SINGLE' } });

    const pieceIds = new Map<string, string>();
    for (const [sortOrder, piece] of pieces.entries()) {
      const data = {
        name: piece.name,
        dimensions: piece.dimensions,
        sortOrder,
      };
      const row = piece.id
        ? await tx.piece.update({ where: { id: piece.id, productId: product.id }, data })
        : await tx.piece.create({ data: { ...data, productId: product.id } });
      pieceIds.set(piece.key, row.id);
    }

    const variantIds = new Map<string, string>();
    for (const v of input.variants) {
      const row = v.id
        ? await tx.variant.update({
            where: { id: v.id, productId: product.id },
            data: { name: v.name, isActive: v.isActive },
          })
        : await tx.variant.create({
            data: { productId: product.id, name: v.name, isActive: v.isActive },
          });
      variantIds.set(v.key, row.id);
    }
    // Colours and SKUs left out of the form are made inactive, never deleted.
    if (existing) {
      const keptVariants = input.variants.flatMap((v) => (v.id ? [v.id] : []));
      await tx.variant.updateMany({
        where: { productId: product.id, id: { notIn: keptVariants } },
        data: { isActive: false },
      });
      const keptSkus = input.skus.flatMap((s) => (s.id ? [s.id] : []));
      await tx.sku.updateMany({
        where: { productId: product.id, id: { notIn: keptSkus } },
        data: { isActive: false },
      });
    }

    const locations = await this.stock.locations(tx);
    const opening: Parameters<StockService['apply']>[1][number][] = [];
    let created = 0;
    for (const [i, s] of input.skus.entries()) {
      const code = codes[i]!;
      const old = s.id ? existing?.skus.find((x) => x.id === s.id) : undefined;
      const data = {
        code,
        price: s.price,
        lowStockLevel: s.lowStockLevel,
        restockLevel: s.restockLevel,
        isActive: s.isActive,
        ...(seeCost && s.cost !== undefined ? { avgCost: s.cost } : {}),
      };
      const row = old
        ? await tx.sku.update({ where: { id: old.id }, data })
        : await tx.sku.create({
            data: {
              ...data,
              productId: product.id,
              variantId: variantIds.get(s.variantKey)!,
              pieceId: pieceIds.get(s.pieceKey)!,
            },
          });
      if (!old) {
        created += 1;
        for (const [locationId, qty] of [
          [locations.showroom, s.openingShowroom ?? 0],
          [locations.warehouse, s.openingWarehouse ?? 0],
        ] as const) {
          if (qty > 0) {
            opening.push({
              skuId: row.id,
              locationId,
              status: 'SELLABLE',
              qty,
              reason: 'OPENING',
              note: options.openingNote ?? 'Opening stock',
            });
          }
        }
      }
    }
    // Opening stock goes through the one stock service, like every other change (rule 8).
    for (const change of opening) {
      await this.stock.apply(tx, [change], {
        userId: by.userId,
        sourceType: options.sourceType ?? 'OPENING',
        sourceId: change.skuId,
      });
    }

    return {
      id: product.id,
      details: {
        name: product.name,
        sellAs: product.sellAs,
        sellOnItsOwn: product.sellOnItsOwn,
        colours: input.variants.length,
        skus: input.skus.length,
        newSkus: created,
        openingStock: opening.reduce((t, c) => t + c.qty, 0),
      },
    };
  }

  /**
   * Add one colour to a single item that exists (Add / Edit set: "a new colour of this piece"),
   * inside the caller's transaction. Nothing else of the item changes; its cost is only set when
   * the person may see costs. Returns the new SKU's id.
   */
  async addColourInTx(
    tx: Tx,
    productId: string,
    colour: {
      name: string;
      code: string;
      price: string;
      cost?: string | undefined;
      lowStockLevel: number;
      restockLevel: number;
      openingShowroom: number;
      openingWarehouse: number;
    },
    by: Pick<AuthContext, 'userId' | 'permissions'>,
    options: { openingNote?: string } = {},
  ): Promise<string> {
    const name = titleCase(colour.name);
    const product = await tx.product.findUnique({
      where: { id: productId },
      include: { pieces: true, variants: true, skus: true },
    });
    if (!product || product.sellAs !== 'SINGLE')
      throw invalid('One of the products does not exist.');
    const piece = product.pieces[0];
    if (!piece) throw invalid(`${product.name} has no piece.`);
    const twin = product.variants.find((v) => v.name.toLowerCase() === name.toLowerCase());
    if (twin && product.skus.some((s) => s.variantId === twin.id)) {
      throw invalid(`${product.name} already comes in ${name}: choose that colour.`);
    }
    const problem = restockLevelProblem(colour.lowStockLevel, colour.restockLevel);
    if (problem) throw invalid(problem);
    const taken = new Set((await tx.sku.findMany({ select: { code: true } })).map((s) => s.code));
    let code: string;
    if (colour.code !== '') {
      code = normalizeSkuCode(colour.code);
      if (!SKU_CODE_PATTERN.test(code))
        throw invalid(`SKU "${code}": use 2–40 letters, digits and dashes.`, 'skus');
      if (taken.has(code)) throw invalid(`SKU ${code} is already used by another product.`, 'skus');
    } else {
      code = suggestSkuCode({ product: product.name, piece: null, variant: name }, taken);
    }
    const variant =
      twin ?? (await tx.variant.create({ data: { productId: product.id, name, isActive: true } }));
    if (twin && !twin.isActive) {
      await tx.variant.update({ where: { id: twin.id }, data: { isActive: true } });
    }
    const sku = await tx.sku.create({
      data: {
        productId: product.id,
        variantId: variant.id,
        pieceId: piece.id,
        code,
        price: colour.price,
        lowStockLevel: colour.lowStockLevel,
        restockLevel: colour.restockLevel,
        isActive: true,
        ...(by.permissions.has('SEE_COST_PROFIT') && colour.cost !== undefined
          ? { avgCost: colour.cost }
          : {}),
      },
    });
    const locations = await this.stock.locations(tx);
    for (const [locationId, qty] of [
      [locations.showroom, colour.openingShowroom],
      [locations.warehouse, colour.openingWarehouse],
    ] as const) {
      if (qty > 0) {
        await this.stock.apply(
          tx,
          [
            {
              skuId: sku.id,
              locationId,
              status: 'SELLABLE',
              qty,
              reason: 'OPENING',
              note: options.openingNote ?? 'Opening stock',
            },
          ],
          { userId: by.userId, sourceType: 'OPENING', sourceId: sku.id },
        );
      }
    }
    return sku.id;
  }

  async uploadPhoto(id: string, bytes: Buffer, by: AuthContext) {
    const type = checkPhoto(bytes);
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product)
      throw new AppError('NOT_FOUND', 'This product does not exist.', HttpStatus.NOT_FOUND);
    await this.prisma.$transaction(async (tx) => {
      const asset = await saveAsset(tx, this.config.values.DATA_DIR, bytes, type, 'product');
      await tx.product.update({ where: { id }, data: { mainImageId: asset.id } });
      await this.activity.log(
        {
          action: 'PRODUCT_UPDATED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Product',
          entityId: id,
          details: { name: product.name, photo: { type: type.mimeType, bytes: bytes.length } },
        },
        tx,
      );
    });
  }

  async photo(id: string) {
    const p = await this.prisma.product.findUnique({ where: { id }, include: { mainImage: true } });
    if (!p?.mainImage) return null;
    const bytes = await readAssetIfPresent(this.config.values.DATA_DIR, p.mainImage.storagePath);
    return bytes ? { bytes, mimeType: p.mainImage.mimeType } : null;
  }
}

function unique(values: readonly string[], message: string) {
  const seen = new Set<string>();
  for (const value of values) {
    const k = value.trim().toLowerCase();
    if (seen.has(k)) throw invalid(`${message}: "${value}".`);
    seen.add(k);
  }
}
