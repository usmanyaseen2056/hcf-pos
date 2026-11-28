import { restockLevelProblem } from '@hcf/core';
import { z } from 'zod';

/** An amount before GST, as typed: "249", "249.5" or "249.00". Never a JavaScript number. */
export const moneyText = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Use an amount like 249 or 249.00');
export const quantity = z.number().int().min(0).max(100_000);
const name = (max: number) => z.string().trim().min(1, 'Required').max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
/** Lines are matched by key: the id for things that exist, any short text for new ones. */
const key = z.string().min(1).max(60);

export const ProductInputSchema = z.object({
  name: name(120),
  categoryId: z.uuid(),
  supplierId: z.uuid().nullish(),
  /** Typed in the form instead of choosing a supplier: created with the product. */
  newSupplierName: optionalText(120),
  taxCategoryId: z.uuid(),
  description: optionalText(2000),
  sellAs: z.enum(['SINGLE', 'SET']),
  attributes: z.record(z.string().max(80), z.union([z.string().max(200), z.number(), z.null()])),
  allowPieceRemoval: z.boolean(),
  pieceRemovalRule: z.enum(['KEEP_SET_DISCOUNT', 'INDIVIDUAL_PRICES']),
  isActive: z.boolean(),
  pieces: z
    .array(
      z.object({
        id: z.uuid().optional(),
        key,
        name: name(80),
        dimensions: optionalText(80),
        sellSeparately: z.boolean(),
      }),
    )
    .min(1)
    .max(30),
  variants: z
    .array(
      z.object({
        id: z.uuid().optional(),
        key,
        name: name(80),
        isActive: z.boolean(),
      }),
    )
    .min(1, 'Add at least one colour or finish')
    .max(60),
  skus: z
    .array(
      z
        .object({
          id: z.uuid().optional(),
          variantKey: key,
          pieceKey: key,
          /** Empty = make one automatically (e.g. MOD-SOF-GRY). */
          code: z.string().trim().max(40),
          price: moneyText,
          /** Only accepted from people with SEE_COST_PROFIT. */
          cost: moneyText.optional(),
          lowStockLevel: quantity,
          /** "Re-stock to": 0 = not set. */
          restockLevel: quantity.default(0),
          isActive: z.boolean(),
          /** Only for new SKUs. */
          openingShowroom: quantity.optional(),
          openingWarehouse: quantity.optional(),
        })
        .superRefine((s, ctx) => {
          const problem = restockLevelProblem(s.lowStockLevel, s.restockLevel);
          if (problem) ctx.addIssue({ code: 'custom', path: ['restockLevel'], message: problem });
        }),
    )
    .max(1000),
  setSizes: z
    .array(
      z.object({
        id: z.uuid().optional(),
        name: name(80),
        price: moneyText,
        isActive: z.boolean(),
        components: z
          .array(z.object({ pieceKey: key, quantity: z.number().int().min(1).max(100) }))
          .min(1, 'A set size needs at least one piece'),
      }),
    )
    .max(20),
});

export type ProductInput = z.output<typeof ProductInputSchema>;
