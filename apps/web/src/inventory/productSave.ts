/**
 * Saving a single item, then its photo (a set is saved by SetFormPage, its photo by uploadPhoto).
 * The product is saved first; if only the photo then fails, the product is NOT lost and is not made
 * twice: the form moves to that product's edit page (so the next Save updates it) and says why the
 * photo was not saved.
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
  // Errors here (the product itself) go to the form as before: nothing was saved.
  const saved = await call<{ id: string }>(id ? `/products/${id}` : '/products', {
    method: id ? 'PUT' : 'POST',
    body: payload,
  });
  if (!photo) return { id: saved.id, photoProblem: null };
  return { id: saved.id, photoProblem: await uploadPhoto(saved.id, photo, deps) };
}

/** Upload the photo of a product or set that is saved: null = done, else why it was not. */
export async function uploadPhoto(
  id: string,
  photo: File,
  deps: { call?: Call; shrink?: (file: File) => Promise<File> } = {},
): Promise<string | null> {
  const call = deps.call ?? api;
  const shrink = deps.shrink ?? ((file: File) => shrinkPhoto(file));
  try {
    const small = await shrink(photo);
    const data = new FormData();
    data.append('photo', small);
    await call(`/products/${id}/photo`, { method: 'POST', body: data });
    return null;
  } catch (e) {
    return uploadErrorMessage(e, 'photo');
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
