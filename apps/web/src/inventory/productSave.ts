/**
 * Saving a product, then its photo. The product is saved first; if only the photo then fails, the
 * product is NOT lost and is not made twice: the form moves to that product's edit page (so the
 * next Save updates it) and says why the photo was not saved.
 */
import { api } from '../api/client';
import { shrinkPhoto, uploadErrorMessage } from '../photo';

export interface SaveResult {
  id: string;
  /** Set when the product was saved but its photo was not. */
  photoProblem: string | null;
}

type Call = typeof api;

export async function saveProduct(
  id: string | null,
  payload: unknown,
  photo: File | null,
  deps: { call?: Call; shrink?: (file: File) => Promise<File> } = {},
): Promise<SaveResult> {
  const call = deps.call ?? api;
  const shrink = deps.shrink ?? ((file: File) => shrinkPhoto(file));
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
