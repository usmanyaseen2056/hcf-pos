import { money } from '@hcf/core';
import { z } from 'zod';
import { moneyText } from './product-input.js';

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

/**
 * A set built from products that already exist (owner, 2026-12-07; calculations.md §18):
 * the items with how many and a piece discount each, one set discount, and one or more colour
 * versions that say which colour (SKU) of every item they use.
 */
export const SetInputSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(120),
  categoryId: z.uuid(),
  taxCategoryId: z.uuid(),
  description: optionalText(2000),
  attributes: z
    .record(z.string().max(80), z.union([z.string().max(200), z.number(), z.null()]))
    .default({}),
  isActive: z.boolean().default(true),
  /** "Can a customer buy this set with some pieces left out?" Yes by default. */
  allowPieceRemoval: z.boolean().default(true),
  /** When pieces are left out: pieces keep their own discount, the set discount is lost (default). */
  pieceRemovalRule: z.enum(['KEEP_SET_DISCOUNT', 'INDIVIDUAL_PRICES']).default('INDIVIDUAL_PRICES'),
  setDiscount: SetDiscountSchema,
  items: z
    .array(
      z.object({
        /** SetItem id when editing; empty for a new piece. */
        id: z.uuid().optional(),
        /** The single product. */
        itemId: z.uuid(),
        quantity: z.number().int().min(1, 'At least 1').max(100),
        discount: SetDiscountSchema,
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
        /** itemId → the SKU (colour) of that item in this version. */
        skus: z.record(z.uuid(), z.uuid()),
      }),
    )
    .min(1, 'Add at least one colour version')
    .max(20),
});

export type SetInput = z.output<typeof SetInputSchema>;
