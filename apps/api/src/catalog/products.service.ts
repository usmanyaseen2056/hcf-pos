import { HttpStatus, Injectable } from '@nestjs/common';
import {
  availableQuantity,
  normalizeSkuCode,
  pieceDetail,
  pieceDetailProblem,
  setAvailableQuantity,
  setSummary,
  SKU_CODE_PATTERN,
  suggestSkuCode,
  titleCase,
} from '@hcf/core';
import { ActivityService } from '../activity/activity.service.js';
import { readAsset, saveAsset } from '../assets/asset-store.js';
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

/** Add / edit products (ProductEdit, AddProductSet, AddProductDining mock-ups). */
@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly stock: StockService,
    private readonly config: AppConfigService,
  ) {}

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
        setSizes: { orderBy: { sortOrder: 'asc' }, include: { components: true } },
      },
    });
    if (!p) throw new AppError('NOT_FOUND', 'This product does not exist.', HttpStatus.NOT_FOUND);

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
    const skuOf = (variantId: string, pieceId: string) =>
      skus.find((s) => s.variantKey === variantId && s.pieceKey === pieceId);

    const setSizes = p.setSizes.map((size) => {
      const pieces = size.components.map((c) => {
        const piece = p.pieces.find((x) => x.id === c.pieceId);
        const any = p.skus.find((s) => s.pieceId === c.pieceId && s.isActive);
        return { piece, quantity: c.quantity, any };
      });
      const summary =
        pieces.every((x) => x.any) && pieces.length > 0
          ? setSummary({
              setPrice: size.price,
              pieces: pieces.map((x) => ({
                individualPrice: x.any!.price,
                cost: x.any!.avgCost,
                quantity: x.quantity,
              })),
            })
          : null;
      return {
        id: size.id,
        name: size.name,
        price: size.price.toFixed(2),
        isActive: size.isActive,
        components: size.components.map((c) => ({ pieceKey: c.pieceId, quantity: c.quantity })),
        individualTotal: summary?.individualTotal.toFixed(2) ?? null,
        savings: summary?.savings.toFixed(2) ?? null,
        savingsPct: summary?.savingsPct?.toFixed(2) ?? null,
        ...(seeCost && summary
          ? {
              cost: summary.cost.toFixed(2),
              profit: summary.profit.toFixed(2),
              profitPct: summary.profitPct?.toFixed(2) ?? null,
            }
          : {}),
        /** Complete sets per colour, from the pieces' available stock (calculations.md §11). */
        availableByVariant: Object.fromEntries(
          p.variants.map((v) => {
            const parts = size.components.map((c) => ({
              available: skuOf(v.id, c.pieceId)?.stock.available ?? 0,
              quantity: c.quantity,
            }));
            return [v.id, parts.length ? setAvailableQuantity(parts) : 0];
          }),
        ),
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
      sellAs: p.sellAs,
      attributes: p.attributes as Record<string, string | number>,
      allowPieceRemoval: p.allowPieceRemoval,
      pieceRemovalRule: p.pieceRemovalRule,
      isActive: p.isActive,
      hasPhoto: !!p.mainImageId,
      pieces: p.pieces.map((x) => ({
        id: x.id,
        key: x.id,
        name: x.name,
        dimensions: x.dimensions,
        sellSeparately: x.sellSeparately,
      })),
      variants: p.variants.map((v) => ({
        id: v.id,
        key: v.id,
        name: v.name,
        isActive: v.isActive,
      })),
      skus,
      setSizes,
    };
  }

  /** Create (id = null) or update a product, its colours, pieces, SKUs and set sizes. */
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
          include: { pieces: true, variants: true, skus: true, setSizes: true },
        })
      : null;
    if (id && !existing) {
      throw new AppError('NOT_FOUND', 'This product does not exist.', HttpStatus.NOT_FOUND);
    }
    if (existing && existing.sellAs !== input.sellAs) {
      throw invalid('A product cannot change between single item and set after it is saved.');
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
    const isSet = input.sellAs === 'SET';
    const pieces = isSet
      ? input.pieces
      : [{ ...input.pieces[0]!, name: input.name.trim(), sellSeparately: true }];
    if (!isSet && input.pieces.length !== 1) throw invalid('A single item has exactly one piece.');
    if (!isSet && input.setSizes.length > 0) throw invalid('Only sets have set sizes.');
    if (isSet && !input.setSizes.some((s) => s.isActive)) {
      throw invalid('A set needs at least one set size with a price.', 'setSizes');
    }
    unique(
      pieces.map((x) => x.name),
      'Two pieces have the same name',
    );
    unique(
      input.variants.map((v) => v.name),
      'Two colours / finishes have the same name',
    );
    unique(
      input.setSizes.map((s) => s.name),
      'Two set sizes have the same name',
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
          throw invalid(`"${v.name}" needs one SKU for ${isSet ? piece.name : 'the item'}.`);
        }
      }
    }
    for (const size of input.setSizes) {
      for (const c of size.components) {
        if (!pieceKeys.has(c.pieceKey))
          throw invalid(`Set size "${size.name}" uses an unknown piece.`);
      }
      unique(
        size.components.map((c) => c.pieceKey),
        `Set size "${size.name}" lists a piece twice`,
      );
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
    const pieceName = (k: string) => pieces.find((x) => x.key === k)!.name;
    const variantName = (k: string) => input.variants.find((v) => v.key === k)!.name;
    const codes = input.skus.map((s) => {
      if (s.code !== '') return normalizeSkuCode(s.code);
      const code = suggestSkuCode(
        {
          product: input.name,
          piece: isSet ? pieceName(s.pieceKey) : null,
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
      allowPieceRemoval: isSet && input.allowPieceRemoval,
      pieceRemovalRule: input.pieceRemovalRule,
      isActive: input.isActive,
    };
    const product = existing
      ? await tx.product.update({ where: { id: existing.id }, data: productData })
      : await tx.product.create({ data: { ...productData, sellAs: input.sellAs } });

    const pieceIds = new Map<string, string>();
    for (const [sortOrder, piece] of pieces.entries()) {
      const data = {
        name: piece.name,
        dimensions: piece.dimensions,
        sellSeparately: isSet ? piece.sellSeparately : true,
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
    // Colours, SKUs and set sizes left out of the form are made inactive, never deleted.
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
      const keptSizes = input.setSizes.flatMap((s) => (s.id ? [s.id] : []));
      await tx.setSize.updateMany({
        where: { productId: product.id, id: { notIn: keptSizes } },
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

    for (const [sortOrder, size] of input.setSizes.entries()) {
      const data = { name: size.name, price: size.price, isActive: size.isActive, sortOrder };
      const row = size.id
        ? await tx.setSize.update({ where: { id: size.id, productId: product.id }, data })
        : await tx.setSize.create({ data: { ...data, productId: product.id } });
      await tx.setSizeComponent.deleteMany({ where: { setSizeId: row.id } });
      await tx.setSizeComponent.createMany({
        data: size.components.map((c) => ({
          setSizeId: row.id,
          pieceId: pieceIds.get(c.pieceKey)!,
          quantity: c.quantity,
        })),
      });
    }

    return {
      id: product.id,
      details: {
        name: product.name,
        sellAs: product.sellAs,
        colours: input.variants.length,
        skus: input.skus.length,
        newSkus: created,
        openingStock: opening.reduce((t, c) => t + c.qty, 0),
      },
    };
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
    return {
      bytes: await readAsset(this.config.values.DATA_DIR, p.mainImage.storagePath),
      mimeType: p.mainImage.mimeType,
    };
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
