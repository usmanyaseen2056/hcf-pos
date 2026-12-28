/**
 * DEMO seed — sample products, stock, customers and users with TEST passwords.
 * For local testing only: it refuses to run when NODE_ENV=production.
 *
 * Idempotent: it only adds what is missing. Opening stock is added once per SKU and location,
 * always together with its StockMovement (CLAUDE.md rule 8), so running it again never doubles stock.
 */
import { readFile } from 'node:fs/promises';
import { setFromPieces } from '@hcf/core';
import { hash } from '@node-rs/argon2';
import { saveAsset } from '../assets/asset-store.js';
import { DEFAULT_DATA_DIR } from '../config.js';
import { checkLogo } from '../settings/logo.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { Tx } from '../db/transaction.js';
import {
  DEMO_BUSINESS,
  DEMO_CUSTOMERS,
  DEMO_LOGO,
  DEMO_DELIVERY_PEOPLE,
  DEMO_FINANCE_COMPANIES,
  DEMO_PRODUCTS,
  DEMO_SETS,
  DEMO_SUPPLIERS,
  DEMO_USERS,
  DEMO_WORKSTATIONS,
  type DemoProduct,
  type DemoSet,
} from './demo-data.js';

export class DemoSeedRefusedError extends Error {
  constructor() {
    super('The demo seed (test users and passwords) never runs when NODE_ENV=production.');
    this.name = 'DemoSeedRefusedError';
  }
}

/** The client's logo files, copied from ../brand into the repository. */
const BRAND_DIR = new URL('../../seed-assets/brand/', import.meta.url);

export interface DemoSeedOptions {
  /** Where uploaded files live (the logo is copied there). Default: DATA_DIR from the settings. */
  dataDir?: string;
}

export async function seedDemo(
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
  options: DemoSeedOptions = {},
): Promise<void> {
  if (env.NODE_ENV === 'production') throw new DemoSeedRefusedError();
  const dataDir = options.dataDir ?? env.DATA_DIR ?? process.env.DATA_DIR ?? DEFAULT_DATA_DIR;
  const logos = {
    screen: await readFile(new URL(DEMO_LOGO.screen, BRAND_DIR)),
    print: await readFile(new URL(DEMO_LOGO.print, BRAND_DIR)),
  };

  // Hash outside the transaction (Argon2id is deliberately slow).
  const hashed = await Promise.all(
    DEMO_USERS.map(async (u) => ({
      ...u,
      passwordHash: await hash(u.password),
      pinHash: u.pin ? await hash(u.pin) : null,
    })),
  );

  await prisma.$transaction(
    async (tx) => {
      await tx.businessSettings.upsert({
        where: { id: 1 },
        update: {},
        create: { id: 1, ...DEMO_BUSINESS },
      });
      // The client's logo: SVG on screens, PNG on printed documents (only if none is set yet).
      const settings = await tx.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
      // Older seeds stored "[Postal code]" / "[GST number]" placeholders: swap only those for the
      // confirmed details; anything the shop typed in Settings is left alone.
      if (settings.postalCode === '[Postal code]' || settings.gstNumber === '[GST number]') {
        await tx.businessSettings.update({
          where: { id: 1 },
          data: {
            ...(settings.postalCode === '[Postal code]' && {
              postalCode: DEMO_BUSINESS.postalCode,
            }),
            ...(settings.gstNumber === '[GST number]' && { gstNumber: DEMO_BUSINESS.gstNumber }),
            ...(!settings.phone && { phone: DEMO_BUSINESS.phone }),
            ...(!settings.email && { email: DEMO_BUSINESS.email }),
            ...(!settings.website && { website: DEMO_BUSINESS.website }),
          },
        });
      }
      if (!settings.logoAssetId) {
        const asset = await saveAsset(tx, dataDir, logos.screen, checkLogo(logos.screen), 'logo');
        await tx.businessSettings.update({ where: { id: 1 }, data: { logoAssetId: asset.id } });
      }
      if (!settings.printLogoAssetId) {
        const asset = await saveAsset(
          tx,
          dataDir,
          logos.print,
          checkLogo(logos.print),
          'print-logo',
        );
        await tx.businessSettings.update({
          where: { id: 1 },
          data: { printLogoAssetId: asset.id },
        });
      }

      for (const name of DEMO_WORKSTATIONS) {
        await tx.workstation.upsert({ where: { name }, update: {}, create: { name } });
      }

      // Users (seeded test users skip the first-sign-in password change; real users do not).
      let ownerId = '';
      for (const u of hashed) {
        const role = await tx.role.findUniqueOrThrow({ where: { name: u.role } });
        const user = await tx.user.upsert({
          where: { username: u.username },
          update: {},
          create: {
            username: u.username,
            fullName: u.fullName,
            roleId: role.id,
            passwordHash: u.passwordHash,
            pinHash: u.pinHash,
            discountLimitPct: u.discountLimitPct,
            canAccessRemote: u.canAccessRemote ?? false,
            mustChangePassword: false,
          },
        });
        if (u.role === 'Owner') ownerId = user.id;
        for (const permissionCode of u.grants ?? []) {
          await tx.userPermission.upsert({
            where: { userId_permissionCode: { userId: user.id, permissionCode } },
            update: {},
            create: { userId: user.id, permissionCode, granted: true },
          });
        }
      }

      for (const person of DEMO_DELIVERY_PEOPLE) {
        const existing = await tx.deliveryPerson.findFirst({ where: { name: person.name } });
        if (!existing) await tx.deliveryPerson.create({ data: person });
      }
      for (const company of DEMO_FINANCE_COMPANIES) {
        const existing = await tx.financeCompany.findFirst({ where: { name: company.name } });
        if (!existing) await tx.financeCompany.create({ data: company });
      }
      for (const supplier of DEMO_SUPPLIERS) {
        await tx.supplier.upsert({ where: { name: supplier.name }, update: {}, create: supplier });
      }
      // Demo-only category for the cushion set of the 80 mm receipt mock-up.
      await tx.category.upsert({
        where: { name: 'Accessories' },
        update: {},
        create: { name: 'Accessories' },
      });
      for (const product of DEMO_PRODUCTS) await seedProduct(tx, product, ownerId);
      for (const set of DEMO_SETS) await seedSet(tx, set);

      for (const c of DEMO_CUSTOMERS) {
        const existing = await tx.customer.findFirst({
          where: { firstName: c.firstName, lastName: c.lastName },
        });
        if (existing) continue;
        await tx.customer.create({
          data: {
            firstName: c.firstName,
            lastName: c.lastName,
            phone: c.phone,
            type: c.type,
            creditLimit: 'creditLimit' in c ? c.creditLimit : null,
            email: 'email' in c ? c.email : null,
            ...('since' in c ? { createdAt: new Date(`${c.since}T16:00:00Z`) } : {}),
            ...('address' in c ? { addresses: { create: { ...c.address, isDefault: true } } } : {}),
          },
        });
      }
    },
    { timeout: 120_000 },
  );
}

async function seedProduct(tx: Tx, p: DemoProduct, ownerId: string): Promise<void> {
  const category = await tx.category.findUniqueOrThrow({ where: { name: p.category } });
  const supplier = await tx.supplier.findUniqueOrThrow({ where: { name: p.supplier } });
  const taxCategory = await tx.taxCategory.findUniqueOrThrow({ where: { name: 'Taxable (GST)' } });

  const product =
    (await tx.product.findFirst({ where: { name: p.name, categoryId: category.id } })) ??
    (await tx.product.create({
      data: {
        name: p.name,
        categoryId: category.id,
        supplierId: supplier.id,
        taxCategoryId: taxCategory.id,
        description: p.description ?? null,
        sellAs: p.sellAs,
        attributes: p.attributes ?? {},
      },
    }));

  const pieceIds = new Map<string, string>();
  for (const [sortOrder, piece] of p.pieces.entries()) {
    const row = await tx.piece.upsert({
      where: { productId_name: { productId: product.id, name: piece.name } },
      update: {},
      create: {
        productId: product.id,
        name: piece.name,
        dimensions: piece.dimensions ?? null,
        sortOrder,
      },
    });
    pieceIds.set(piece.name, row.id);
  }

  const locations = new Map((await tx.location.findMany()).map((l) => [l.name, l.id] as const));
  for (const s of p.skus) {
    const variant = await tx.variant.upsert({
      where: { productId_name: { productId: product.id, name: s.variant } },
      update: {},
      create: { productId: product.id, name: s.variant },
    });
    const sku = await tx.sku.upsert({
      where: { code: s.code },
      update: {},
      create: {
        code: s.code,
        productId: product.id,
        variantId: variant.id,
        pieceId: pieceIds.get(s.piece) as string,
        price: s.price,
        avgCost: s.cost,
        lowStockLevel: s.lowStockLevel,
        restockLevel: s.restockLevel ?? 0,
      },
    });

    const opening = [
      {
        location: 'Showroom',
        // The mock-ups' Showroom number counts every unit there; the damaged ones are not for sale.
        onHand: s.stock.showroom - (s.stock.damagedShowroom?.quantity ?? 0),
        damaged: s.stock.damagedShowroom?.quantity ?? 0,
      },
      { location: 'Warehouse', onHand: s.stock.warehouse, damaged: 0 },
    ];
    for (const o of opening) {
      const locationId = locations.get(o.location) as string;
      const exists = await tx.stockLevel.findUnique({
        where: { skuId_locationId: { skuId: sku.id, locationId } },
      });
      if (exists) continue; // opening stock is added only once
      await tx.stockLevel.create({
        data: { skuId: sku.id, locationId, onHand: o.onHand, damaged: o.damaged },
      });
      const movement = {
        skuId: sku.id,
        locationId,
        reason: 'OPENING' as const,
        unitCost: s.cost,
        sourceType: 'OPENING',
        sourceId: sku.id,
        userId: ownerId,
        note: 'Opening stock (demo data)',
      };
      if (o.onHand > 0)
        await tx.stockMovement.create({
          data: { ...movement, status: 'SELLABLE', qtyChange: o.onHand },
        });
      if (o.damaged > 0 && s.stock.damagedShowroom) {
        await tx.stockMovement.create({
          data: { ...movement, status: 'DAMAGED', qtyChange: o.damaged },
        });
        // Waiting for the Owner's decision (Inventory → Damaged stock).
        await tx.damagedItem.create({
          data: {
            skuId: sku.id,
            locationId,
            quantity: o.damaged,
            source: s.stock.damagedShowroom.source,
            note: s.stock.damagedShowroom.note,
            createdById: ownerId,
          },
        });
      }
    }
  }
}

/** A set built from the demo items: piece prices and the set price by calculations.md §18. */
async function seedSet(tx: Tx, p: DemoSet): Promise<void> {
  const category = await tx.category.findUniqueOrThrow({ where: { name: p.category } });
  if (await tx.product.findFirst({ where: { name: p.name, categoryId: category.id } })) return;
  const taxCategory = await tx.taxCategory.findUniqueOrThrow({ where: { name: 'Taxable (GST)' } });
  const set = await tx.product.create({
    data: {
      name: p.name,
      categoryId: category.id,
      taxCategoryId: taxCategory.id,
      description: p.description ?? null,
      sellAs: 'SET',
      attributes: p.attributes ?? {},
      allowPieceRemoval: p.allowPieceRemoval,
      pieceRemovalRule: p.pieceRemovalRule,
      setDiscountType: p.setDiscount?.type ?? null,
      setDiscountValue: p.setDiscount?.value ?? null,
    },
  });
  const items = [];
  for (const [sortOrder, i] of p.items.entries()) {
    const item = await tx.product.findFirstOrThrow({
      where: { name: i.product, sellAs: 'SINGLE' },
    });
    const row = await tx.setItem.create({
      data: {
        setId: set.id,
        itemId: item.id,
        quantity: i.quantity,
        discountType: i.discount?.type ?? null,
        discountValue: i.discount?.value ?? null,
        sortOrder,
      },
    });
    items.push({ ...i, id: row.id });
  }
  for (const v of p.versions) {
    const skus = await Promise.all(
      items.map((i) => tx.sku.findUniqueOrThrow({ where: { code: v.skus[i.product]! } })),
    );
    const figures = setFromPieces({
      pieces: items.map((i, k) => ({
        price: skus[k]!.price.toFixed(2),
        quantity: i.quantity,
        discount: i.discount ?? null,
      })),
      setDiscount: p.setDiscount,
    });
    const variant = await tx.variant.create({
      data: { productId: set.id, name: v.name, setPrice: figures.setPrice.toFixed(2) },
    });
    await tx.setItemSku.createMany({
      data: items.map((i, k) => ({
        setItemId: i.id,
        variantId: variant.id,
        skuId: skus[k]!.id,
        priceInSet: figures.pieces[k]!.priceInSet.toFixed(2),
      })),
    });
  }
}
