/**
 * Older seeds stored "[Postal code]" / "[GST number]" placeholders (and no phone, email or
 * website). Swap only those for the client's confirmed details (DEMO_BUSINESS); anything the shop
 * typed in Settings is left alone. Used by the seed and on every start of the online demo, whose
 * database is not seeded again on restart.
 */
import type { Tx } from '../db/transaction.js';
import { DEMO_BUSINESS } from './demo-data.js';

type Db = Pick<Tx, 'businessSettings'>;

/** Returns the names of the fields it filled (empty when there was nothing to swap). */
export async function fillBusinessPlaceholders(db: Db): Promise<string[]> {
  const s = await db.businessSettings.findUnique({ where: { id: 1 } });
  if (!s) return [];
  const data: Record<string, string> = {};
  if (s.postalCode === '[Postal code]') data.postalCode = DEMO_BUSINESS.postalCode;
  if (s.gstNumber === '[GST number]') data.gstNumber = DEMO_BUSINESS.gstNumber;
  if (!s.phone?.trim()) data.phone = DEMO_BUSINESS.phone;
  if (!s.email?.trim()) data.email = DEMO_BUSINESS.email;
  if (!s.website?.trim()) data.website = DEMO_BUSINESS.website;
  const fields = Object.keys(data);
  if (fields.length > 0) await db.businessSettings.update({ where: { id: 1 }, data });
  return fields;
}
