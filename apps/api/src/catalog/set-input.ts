import { money } from '@hcf/core';
import { z } from 'zod';
import { moneyText, quantity } from './product-input.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

/** A piece or set discount: $ or %, as typed. Empty / 0 = none. */
export const SetDiscountSchema = z
  .object({ type: z.enum(['PERCENT', 'AMOUNT']), value: moneyText })
  .nullish()
  .transform((d) => (d && money(d.value).greaterThan(0) ? d : null))
  .refine((d) => !d || d.type === 'AMOUNT' || money(d.value).lessThanOrEqualTo(100), {
    message: 'A percentage cannot be more than 100%',
  });

/** A colour of a piece that does not exist yet: made with the set, in the same save. */
export const NewSetSkuSchema = z.object({
  /** Empty = made automatically, like every other SKU. */
  code: z.string().trim().max(40).default(''),
  price: moneyText,
  /** Only accepted from people with SEE_COST_PROFIT. */
  cost: moneyText.optional(),
  lowStockLevel: quantity.default(1),
  /** "Re-stock to": 0 = not set. */
  restockLevel: quantity.default(0),
  openingShowroom: quantity.default(0),
  openingWarehouse: quantity.default(0),
});

/**
 * A set built from single products (owner, 2026-12-07; calculations.md §18). Each piece is a product
 * the shop already sells, or a new one made with the set (owner, 2026-12-22): "Tess Sofa Set — Sofa".
 * Every colour version says which colour (SKU) of every piece it uses, or adds a new colour to that
 * piece. Everything is saved in ONE transaction: nothing is half-made if a check fails.
 */
export const SetInputSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(120),
  categoryId: z.uuid(),
  taxCategoryId: z.uuid(),
  /** New pieces only: their supplier (an existing one, or a name to create). */
  supplierId: z.uuid().nullish(),
  newSupplierName: optionalText(120),
  description: optionalText(2000),
  attributes: z
    .record(z.string().max(80), z.union([z.string().max(200), z.number(), z.null()]))
    .default({}),
  isActive: z.boolean().default(true),
  /** "Can a customer buy this set with some pieces left out?" Yes by default. */
  allowPieceRemoval: z.boolean().default(true),
  /** When pieces are left out: pieces keep their own discount, the set discount is lost (default). */
  pieceRemovalRule: z.enum(['KEEP_SET_DISCOUNT', 'INDIVIDUAL_PRICES']).default('INDIVIDUAL_PRICES'),
  /** One discount for every colour version, unless a version has its own set price. */
  setDiscount: SetDiscountSchema,
  items: z
    .array(
      z
        .object({
          /** SetItem id when editing; empty for a new piece. */
          id: z.uuid().optional(),
          /** How the colour versions refer to this piece; the product id when left out. */
          key: z.string().min(1).max(60).optional(),
          /** A product the shop already sells... */
          itemId: z.uuid().optional(),
          /** ...or a new one, made with the set. */
          newItem: z
            .object({
              name: z.string().trim().min(1, 'Required').max(80),
              dimensions: optionalText(80),
            })
            .optional(),
          quantity: z.number().int().min(1, 'At least 1').max(100),
          discount: SetDiscountSchema,
        })
        .refine((i) => !!i.itemId !== !!i.newItem, {
          message: 'Each piece is a product you already have, or a new one',
        }),
    )
    .min(1, 'Add at least one product to the set')
    .max(30),
  versions: z
    .array(
      z.object({
        /** Variant id when editing. */
        id: z.uuid().optional(),
        /** Shown at the sale screen, e.g. "Grey" or "Oak / Beige". */
        name: z.string().trim().min(1, 'Required').max(80),
        isActive: z.boolean().default(true),
        /** This colour's price for the full set (owner, 2026-12-22); empty = from setDiscount. */
        setPrice: moneyText.optional(),
        /** Piece key → the SKU (colour) of that piece in this version, or a new colour of it. */
        skus: z.record(z.string().min(1).max(60), z.union([z.uuid(), NewSetSkuSchema])),
      }),
    )
    .min(1, 'Add at least one colour version')
    .max(20),
});

export type SetInput = z.output<typeof SetInputSchema>;
export type NewSetSku = z.output<typeof NewSetSkuSchema>;
