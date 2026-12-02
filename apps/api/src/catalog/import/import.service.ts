import { HttpStatus, Injectable } from '@nestjs/common';
import { ActivityService } from '../../activity/activity.service.js';
import type { AuthContext } from '../../auth/auth-context.js';
import { AppError } from '../../common/app-error.js';
import { runInTransaction, type Tx } from '../../db/transaction.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { ProductInput } from '../product-input.js';
import { ProductsService } from '../products.service.js';
import {
  checkImport,
  type ImportContext,
  type ImportReport,
  type PlannedProduct,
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
        const { report, plan } = checkImport(file, ctx);
        if (report.problems.length && mode === 'all') {
          throw new AppError(
            'IMPORT_HAS_PROBLEMS',
            `Nothing was imported: ${report.problems.length} problem${report.problems.length === 1 ? '' : 's'} to fix first.`,
            HttpStatus.CONFLICT,
          );
        }
        if (plan.length === 0) {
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
        const imported = {
          products: report.newProducts,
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
          pieces: { select: { id: true, name: true } },
          variants: { select: { id: true, name: true } },
          skus: { select: { code: true, variantId: true, pieceId: true } },
        },
      }),
    ]);
    const skuCodes = new Map<string, string>();
    for (const p of products) {
      for (const s of p.skus) {
        skuCodes.set(
          s.code,
          `${p.name} · ${p.variants.find((v) => v.id === s.variantId)?.name ?? ''}`,
        );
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
      canSetCost: by.permissions.has('SEE_COST_PROFIT'),
    };
  }

  private newProduct(p: PlannedProduct, taxCategoryId: string, canSetCost: boolean): ProductInput {
    const pieceKey = (name: string) => `p${p.pieces.findIndex((x) => x.name === name)}`;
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
      sellAs: p.sellAs,
      attributes: p.attributes,
      allowPieceRemoval: false,
      pieceRemovalRule: 'KEEP_SET_DISCOUNT',
      isActive: true,
      pieces: p.pieces.map((x, i) => ({
        key: `p${i}`,
        name: x.name,
        dimensions: x.dimensions,
        sellSeparately: x.sellSeparately,
      })),
      variants: colours.map((name, i) => ({ key: `v${i}`, name, isActive: true })),
      skus: p.skus.map((s) => ({
        variantKey: variantKey(s.colour),
        pieceKey: p.sellAs === 'SET' ? pieceKey(s.piece) : 'p0',
        code: s.code,
        price: s.price,
        ...(canSetCost ? { cost: s.cost } : {}),
        lowStockLevel: s.lowStockLevel,
        restockLevel: s.restockLevel,
        isActive: true,
        openingShowroom: s.showroom,
        openingWarehouse: s.warehouse,
      })),
      setSizes: p.setSizes.map((size) => ({
        name: size.name,
        price: size.price,
        isActive: true,
        components: size.components.map((c) => ({
          pieceKey: pieceKey(c.piece),
          quantity: c.quantity,
        })),
      })),
    };
  }

  /** An existing product as it is, plus the new colours from the file (nothing else changes). */
  private async withNewColours(tx: Tx, p: PlannedProduct): Promise<ProductInput> {
    const e = await tx.product.findUniqueOrThrow({
      where: { id: p.existingId! },
      include: {
        pieces: true,
        variants: true,
        skus: true,
        setSizes: { include: { components: true } },
      },
    });
    const colours = [...new Map(p.skus.map((s) => [s.colour.toLowerCase(), s.colour])).values()];
    const pieceKeyOf = (name: string) =>
      e.pieces.find((x) => x.name.toLowerCase() === name.toLowerCase())?.id ?? e.pieces[0]!.id;
    return {
      name: e.name,
      categoryId: e.categoryId,
      supplierId: e.supplierId,
      newSupplierName: null,
      taxCategoryId: e.taxCategoryId,
      description: e.description,
      sellAs: e.sellAs,
      attributes: e.attributes as Record<string, string | number>,
      allowPieceRemoval: e.allowPieceRemoval,
      pieceRemovalRule: e.pieceRemovalRule,
      isActive: e.isActive,
      pieces: [...e.pieces]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((x) => ({
          id: x.id,
          key: x.id,
          name: x.name,
          dimensions: x.dimensions,
          sellSeparately: x.sellSeparately,
        })),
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
          pieceKey: pieceKeyOf(s.piece),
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
      setSizes: e.setSizes.map((size) => ({
        id: size.id,
        name: size.name,
        price: size.price.toFixed(2),
        isActive: size.isActive,
        components: size.components.map((c) => ({ pieceKey: c.pieceId, quantity: c.quantity })),
      })),
    };
  }
}
