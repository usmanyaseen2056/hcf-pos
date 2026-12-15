/**
 * Saving a product, then its photo. The product is saved first; if only the photo then fails, the
 * product is NOT lost and is not made twice: the form moves to that product's edit page (so the
 * next Save updates it) and says why the photo was not saved.
 */
import { api } from '../api/client';
import { shrinkPhoto, uploadErrorMessage } from '../photo';
import { round2, setSummary } from '@hcf/core';

export interface SaveResult {
  id: string;
  /** Set when the product was saved but its photo was not. */
  photoProblem: string | null;
}

type Call = typeof api;

/** The product made for a piece of a new set: "Tess Sofa Set — Chair". */
export const pieceProductName = (setName: string, pieceName: string) =>
  `${setName.trim()} — ${pieceName.trim()}`;

/** How many of a piece the set has (the form sends the set's components). */
const qtyOf = (
  size: { components: Array<{ pieceKey: string; quantity: number }> } | undefined,
  pieceKey: string,
) => size?.components.find((c) => c.pieceKey === pieceKey)?.quantity ?? 1;

export async function saveProduct(
  id: string | null,
  payload: unknown,
  photo: File | null,
  deps: { call?: Call; shrink?: (file: File) => Promise<File> } = {},
): Promise<SaveResult> {
  const call = deps.call ?? api;
  const shrink = deps.shrink ?? ((file: File) => shrinkPhoto(file));
  const old = payload as
    | {
        sellAs?: 'SINGLE' | 'SET';
        name: string;
        categoryId: string;
        supplierId: string | null;
        newSupplierName: string | null;
        taxCategoryId: string;
        description: string | null;
        attributes: Record<string, unknown>;
        isActive: boolean;
        allowPieceRemoval: boolean;
        pieceRemovalRule: 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES';
        pieces: Array<{
          id?: string;
          key: string;
          name: string;
          dimensions: string | null;
          sellSeparately: boolean;
        }>;
        variants: Array<{ id?: string; key: string; name: string; isActive: boolean }>;
        skus: Array<{
          id?: string;
          variantKey: string;
          pieceKey: string;
          code: string;
          price: string;
          cost?: string;
          lowStockLevel: number;
          restockLevel: number;
          isActive: boolean;
          openingShowroom?: number;
          openingWarehouse?: number;
        }>;
        setSizes: Array<{
          name: string;
          price: string;
          isActive: boolean;
          components: Array<{ pieceKey: string; quantity: number }>;
        }>;
      }
    | undefined;

  if (old?.sellAs === 'SET' && !id) {
    const itemDetails: Array<{
      itemId: string;
      quantity: number;
      detail: {
        variants: Array<{ id: string; key: string; name: string }>;
        skus: Array<{ id: string; variantKey: string }>;
      };
    }> = [];

    for (const piece of old.pieces) {
      const skus = old.skus.filter((sku) => sku.pieceKey === piece.key);
      const item = await call<{ id: string }>('/products', {
        method: 'POST',
        body: {
          // Named after the set, so two sets may both have a "Sofa" (names are unique per category).
          name: pieceProductName(old.name, piece.name),
          categoryId: old.categoryId,
          supplierId: old.supplierId,
          newSupplierName: old.newSupplierName,
          taxCategoryId: old.taxCategoryId,
          description: piece.name,
          sellAs: 'SINGLE',
          attributes: {},
          // Every piece is a normal product, sold alone too (calculations §18).
          isActive: true,
          pieces: [{ key: piece.key, name: piece.name, dimensions: piece.dimensions }],
          variants: old.variants,
          skus,
        },
      });
      const detail = await call<{
        variants: Array<{ id: string; key: string; name: string }>;
        skus: Array<{ id: string; variantKey: string }>;
      }>(`/products/${item.id}`);
      const quantity = qtyOf(old.setSizes[0], piece.key);
      itemDetails.push({ itemId: item.id, quantity, detail });
    }

    const full = old.setSizes[0];
    const pieces = old.pieces.map((piece) => ({
      individualPrice: old.skus.find((sku) => sku.pieceKey === piece.key)?.price ?? '0',
      cost: old.skus.find((sku) => sku.pieceKey === piece.key)?.cost ?? '0',
      quantity: qtyOf(full, piece.key),
    }));
    const summary = setSummary({ setPrice: full?.price ?? '0', pieces });
    const setDiscount = summary.savings.greaterThan(0)
      ? { type: 'AMOUNT' as const, value: round2(summary.savings).toFixed(2) }
      : null;

    const setPayload = {
      name: old.name,
      categoryId: old.categoryId,
      taxCategoryId: old.taxCategoryId,
      description: old.description,
      attributes: old.attributes,
      isActive: old.isActive,
      allowPieceRemoval: old.allowPieceRemoval,
      pieceRemovalRule: old.pieceRemovalRule,
      setDiscount,
      items: itemDetails.map(({ itemId, quantity }) => ({
        itemId,
        quantity,
        discount: null,
      })),
      versions: old.variants.map((variant) => {
        const skus: Record<string, string> = {};
        for (const item of itemDetails) {
          const variantId = item.detail.variants.find((v) => v.name === variant.name)?.id;
          const sku = item.detail.skus.find((s) => s.variantKey === variantId);
          if (sku) skus[item.itemId] = sku.id;
        }
        return { name: variant.name, isActive: variant.isActive, skus };
      }),
    };
    const saved = await call<{ id: string }>('/sets', {
      method: 'POST',
      body: setPayload,
    });
    if (!photo) return { id: saved.id, photoProblem: null };
    try {
      const small = await shrink(photo);
      const data = new FormData();
      data.append('photo', small);
      await call(`/products/${saved.id}/photo`, { method: 'POST', body: data });
      return { id: saved.id, photoProblem: null };
    } catch (e) {
      return { id: saved.id, photoProblem: uploadErrorMessage(e, 'photo') };
    }
  }
  if (old?.sellAs === 'SET' && id) {
    const full = old.setSizes[0];
    const pieces = old.pieces.map((piece) => ({
      individualPrice: old.skus.find((sku) => sku.pieceKey === piece.key)?.price ?? '0',
      cost: old.skus.find((sku) => sku.pieceKey === piece.key)?.cost ?? '0',
      quantity: qtyOf(full, piece.key),
    }));
    const summary = setSummary({ setPrice: full?.price ?? '0', pieces });
    const setDiscount = summary.savings.greaterThan(0)
      ? { type: 'AMOUNT' as const, value: round2(summary.savings).toFixed(2) }
      : null;
    const setPayload = {
      name: old.name,
      categoryId: old.categoryId,
      taxCategoryId: old.taxCategoryId,
      description: old.description,
      attributes: old.attributes,
      isActive: old.isActive,
      allowPieceRemoval: old.allowPieceRemoval,
      pieceRemovalRule: old.pieceRemovalRule,
      setDiscount,
      items: old.pieces.map((piece) => ({
        itemId: piece.id ?? piece.key,
        quantity: qtyOf(full, piece.key),
        discount: null,
      })),
      versions: old.variants.map((variant) => ({
        id: variant.id,
        name: variant.name,
        isActive: variant.isActive,
        skus: Object.fromEntries(
          old.pieces.flatMap((piece) => {
            const pieceId = piece.id ?? piece.key;
            const sku = old.skus.find(
              (candidate) =>
                candidate.variantKey === (variant.id ?? variant.key) &&
                candidate.pieceKey === piece.key,
            );
            return sku?.id ? [[pieceId, sku.id] as [string, string]] : [];
          }),
        ),
      })),
    };
    const saved = await call<{ id: string }>(`/sets/${id}`, {
      method: 'PUT',
      body: setPayload,
    });
    if (!photo) return { id: saved.id, photoProblem: null };
    try {
      const small = await shrink(photo);
      const data = new FormData();
      data.append('photo', small);
      await call(`/products/${saved.id}/photo`, { method: 'POST', body: data });
      return { id: saved.id, photoProblem: null };
    } catch (e) {
      return { id: saved.id, photoProblem: uploadErrorMessage(e, 'photo') };
    }
  }
  // Errors here (the product itself) go to the form as before: nothing was saved.
  const saved = await call<{ id: string }>(id ? `/products/${id}` : '/products', {
    method: id ? 'PUT' : 'POST',
    body: payload,
  });
  if (!photo) return { id: saved.id, photoProblem: null };
  try {
    const small = await shrink(photo);
    const data = new FormData();
    data.append('photo', small);
    await call(`/products/${saved.id}/photo`, { method: 'POST', body: data });
    return { id: saved.id, photoProblem: null };
  } catch (e) {
    return { id: saved.id, photoProblem: uploadErrorMessage(e, 'photo') };
  }
}

/** Where the form goes after a save. */
export function pageAfterSave(result: SaveResult): { path: string; photoProblem?: string } {
  return result.photoProblem
    ? { path: `/inventory/products/${result.id}`, photoProblem: result.photoProblem }
    : { path: '/inventory' };
}

/** The message on the edit page after the photo was not saved. */
export const photoNotSavedMessage = (reason: string) =>
  `Product saved. The photo was not saved: ${reason.replace(/\.$/, '')}. Choose another photo.`;
