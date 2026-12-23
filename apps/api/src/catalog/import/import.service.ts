import { HttpStatus, Injectable } from '@nestjs/common';
import { ActivityService } from '../../activity/activity.service.js';
import type { AuthContext } from '../../auth/auth-context.js';
import { AppError } from '../../common/app-error.js';
import { runInTransaction, type Tx } from '../../db/transaction.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { ProductInput } from '../product-input.js';
import { ProductsService } from '../products.service.js';
import type { SetInput } from '../set-input.js';
import { SetsService } from '../sets.service.js';
import {
  checkImport,
  type ImportContext,
  type ImportReport,
  type PlannedProduct,
  type PlannedSet,
} from './check.js';
import { readImportFile } from './read-file.js';
import { buildTemplate } from './template.js';

export type ImportMode = 'all' | 'good-only';

/** Inventory → Import from Excel (ImportProducts mock-up). */
@Injectable()
export class ImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly products: ProductsService,
    private readonly sets: SetsService,
    private readonly activity: ActivityService,
  ) {}

  /** The template with the shop's current categories in the pick-list. */
  async template(): Promise<Buffer> {
    const categories = await this.prisma.category.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    });
    return buildTemplate(categories.map((c) => c.name));
  }

  /** "Check before importing": nothing is written. */
  async check(fileName: string, bytes: Buffer, by: AuthContext): Promise<ImportReport> {
    const file = await readImportFile(fileName, bytes);
    const ctx = await this.context(this.prisma, by);
    return checkImport(file, ctx).report;
  }

  /**
   * Import. The file is read and checked again inside one transaction, so what is written is
   * exactly what the check showed, and either all of it is written or none of it.
   *  - mode "all": refused while any row has a problem;
   *  - mode "good-only" (Owner): the good products are imported, the bad rows are skipped.
   */
  async import(fileName: string, bytes: Buffer, mode: ImportMode, by: AuthContext) {
    if (mode === 'good-only' && !by.permissions.has('SETTINGS_MANAGE')) {
      throw new AppError(
        'OWNER_ONLY',
        'Only the Owner can import the good rows and skip the bad ones. Fix the file, or ask the Owner.',
        HttpStatus.FORBIDDEN,
      );
    }
    const file = await readImportFile(fileName, bytes);
    return runInTransaction(
      this.prisma,
      async (tx) => {
        const ctx = await this.context(tx, by);
        const { report, plan, sets } = checkImport(file, ctx);
        if (report.problems.length && mode === 'all') {
          throw new AppError(
            'IMPORT_HAS_PROBLEMS',
            `Nothing was imported: ${report.problems.length} problem${report.problems.length === 1 ? '' : 's'} to fix first.`,
            HttpStatus.CONFLICT,
          );
        }
        if (plan.length === 0 && sets.length === 0) {
          throw new AppError(
            'NOTHING_TO_IMPORT',
            report.duplicates
              ? 'Nothing new to import: every item already exists (price and stock NOT changed).'
              : 'There is nothing to import in this file.',
            HttpStatus.CONFLICT,
          );
        }
        const taxable = await tx.taxCategory.findFirstOrThrow({
          where: { isTaxable: true },
          orderBy: { name: 'asc' },
        });
        const takenCodes = new Set(ctx.skuCodes.keys());
        for (const p of plan) {
          if (p.existingId) {
            await this.products.saveInTx(tx, p.existingId, await this.withNewColours(tx, p), by, {
              openingNote: `Opening stock (import ${fileName})`,
              sourceType: 'IMPORT',
            });
          } else {
            await this.products.saveInTx(
              tx,
              null,
              this.newProduct(p, taxable.id, ctx.canSetCost),
              by,
              {
                openingNote: `Opening stock (import ${fileName})`,
                sourceType: 'IMPORT',
                takenCodes,
              },
            );
          }
        }
        // Sets last: their pieces may be the items just created above.
        for (const set of sets) {
          await this.sets.saveInTx(tx, null, await this.newSet(tx, set, taxable.id), by);
        }
        const imported = {
          products: report.newProducts,
          sets: report.newSets,
          colours: report.newColours,
          skus: report.newSkus,
          openingUnits: report.openingUnits,
          suppliers: report.newSuppliers.length,
        };
        await this.activity.log(
          {
            action: 'PRODUCTS_IMPORTED',
            userId: by.userId,
            workstationId: by.workstationId,
            details: {
              fileName: fileName.slice(0, 200),
              mode,
              rowsInFile: report.totalRows,
              rowsImported: report.ready,
              duplicatesSkipped: report.duplicates,
              badRowsSkipped: report.needFixing,
              problems: report.problems.length,
              newProducts: imported.products,
              newSets: imported.sets,
              newColoursOnExistingProducts: imported.colours,
              newSkus: imported.skus,
              openingUnits: imported.openingUnits,
              newSuppliers: report.newSuppliers,
            },
          },
          tx,
        );
        return { report, imported };
      },
      { timeoutMs: 300_000, maxRetries: 1 },
    );
  }

  private async context(db: Tx | PrismaService, by: AuthContext): Promise<ImportContext> {
    const [categories, suppliers, products] = await Promise.all([
      db.category.findMany({ include: { attributes: { orderBy: { sortOrder: 'asc' } } } }),
      db.supplier.findMany({ select: { id: true, name: true } }),
      db.product.findMany({
        select: {
          id: true,
          name: true,
          categoryId: true,
          sellAs: true,
          isActive: true,
          pieces: { select: { id: true, name: true } },
          variants: { select: { id: true, name: true } },
          skus: {
            select: { code: true, variantId: true, pieceId: true, price: true, isActive: true },
          },
        },
      }),
    ]);
    const skuCodes = new Map<string, string>();
    const skus: ImportContext['skus'] = new Map();
    for (const p of products) {
      for (const s of p.skus) {
        const colour = p.variants.find((v) => v.id === s.variantId)?.name ?? '';
        skuCodes.set(s.code, `${p.name} · ${colour}`);
        skus.set(s.code, {
          productId: p.id,
          product: p.name,
          colour,
          price: s.price.toFixed(2),
          sellAs: p.sellAs,
          isActive: p.isActive && s.isActive,
        });
      }
    }
    return {
      categories: categories.map((c) => ({
        id: c.id,
        name: c.name,
        isActive: c.isActive,
        usesDimensions: c.usesDimensions,
        sizeOptions: c.sizeOptions,
        attributes: c.attributes.map((a) => ({
          name: a.name,
          type: a.type,
          options: a.options,
          isRequired: a.isRequired,
        })),
      })),
      suppliers,
      products,
      skuCodes,
      skus,
      canSetCost: by.permissions.has('SEE_COST_PROFIT'),
    };
  }

  private newProduct(p: PlannedProduct, taxCategoryId: string, canSetCost: boolean): ProductInput {
    const colours = [...new Map(p.skus.map((s) => [s.colour.toLowerCase(), s.colour])).values()];
    const variantKey = (name: string) =>
      `v${colours.findIndex((c) => c.toLowerCase() === name.toLowerCase())}`;
    return {
      name: p.name,
      categoryId: p.categoryId,
      supplierId: null,
      newSupplierName: p.supplierName,
      taxCategoryId,
      description: p.description,
      sellAs: 'SINGLE',
      attributes: p.attributes,
      isActive: true,
      pieces: [{ key: 'p0', name: p.name, dimensions: p.dimensions }],
      variants: colours.map((name, i) => ({ key: `v${i}`, name, isActive: true })),
      skus: p.skus.map((s) => ({
        variantKey: variantKey(s.colour),
        pieceKey: 'p0',
        code: s.code,
        price: s.price,
        ...(canSetCost ? { cost: s.cost } : {}),
        lowStockLevel: s.lowStockLevel,
        restockLevel: s.restockLevel,
        isActive: true,
        openingShowroom: s.showroom,
        openingWarehouse: s.warehouse,
      })),
    };
  }

  /** A set from the "Sets" sheet, with its SKU codes looked up (items may be new from this file). */
  private async newSet(tx: Tx, set: PlannedSet, taxCategoryId: string): Promise<SetInput> {
    const codes = set.versions.flatMap((v) => Object.values(v.codes));
    const skus = await tx.sku.findMany({ where: { code: { in: codes } } });
    const skuOf = (code: string) => skus.find((s) => s.code === code)!;
    const itemIdOf = (key: string) => skuOf(set.versions[0]!.codes[key]!).productId;
    return {
      name: set.name,
      categoryId: set.categoryId,
      taxCategoryId,
      newSupplierName: null,
      description: set.description,
      attributes: set.attributes,
      isActive: true,
      allowPieceRemoval: set.allowPieceRemoval,
      pieceRemovalRule: 'INDIVIDUAL_PRICES',
      setDiscount: set.setDiscount
        ? { type: set.setDiscount.type, value: String(set.setDiscount.value) }
        : null,
      items: set.items.map((i) => ({
        itemId: itemIdOf(i.key),
        quantity: i.quantity,
        discount: i.discount ? { type: i.discount.type, value: String(i.discount.value) } : null,
      })),
      versions: set.versions.map((v) => ({
        name: v.name,
        isActive: true,
        skus: Object.fromEntries(
          Object.entries(v.codes).map(([key, code]) => [itemIdOf(key), skuOf(code).id]),
        ),
      })),
    };
  }

  /** An existing product as it is, plus the new colours from the file (nothing else changes). */
  private async withNewColours(tx: Tx, p: PlannedProduct): Promise<ProductInput> {
    const e = await tx.product.findUniqueOrThrow({
      where: { id: p.existingId! },
      include: { pieces: true, variants: true, skus: true },
    });
    const colours = [...new Map(p.skus.map((s) => [s.colour.toLowerCase(), s.colour])).values()];
    const piece = [...e.pieces].sort((a, b) => a.sortOrder - b.sortOrder)[0]!;
    return {
      name: e.name,
      categoryId: e.categoryId,
      supplierId: e.supplierId,
      newSupplierName: null,
      taxCategoryId: e.taxCategoryId,
      description: e.description,
      sellAs: 'SINGLE',
      attributes: e.attributes as Record<string, string | number>,
      isActive: e.isActive,
      pieces: [{ id: piece.id, key: piece.id, name: piece.name, dimensions: piece.dimensions }],
      variants: [
        ...e.variants.map((v) => ({ id: v.id, key: v.id, name: v.name, isActive: v.isActive })),
        ...colours.map((name, i) => ({ key: `new${i}`, name, isActive: true })),
      ],
      skus: [
        ...e.skus.map((s) => ({
          id: s.id,
          variantKey: s.variantId,
          pieceKey: s.pieceId,
          code: s.code,
          price: s.price.toFixed(2),
          lowStockLevel: s.lowStockLevel,
          restockLevel: s.restockLevel,
          isActive: s.isActive,
        })),
        ...p.skus.map((s) => ({
          variantKey: `new${colours.findIndex((c) => c.toLowerCase() === s.colour.toLowerCase())}`,
          pieceKey: piece.id,
          code: s.code,
          price: s.price,
          cost: s.cost,
          lowStockLevel: s.lowStockLevel,
          restockLevel: s.restockLevel,
          isActive: true,
          openingShowroom: s.showroom,
          openingWarehouse: s.warehouse,
        })),
      ],
    };
  }
}
