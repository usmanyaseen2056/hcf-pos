import { HttpStatus } from '@nestjs/common';
import { AppError } from '../common/app-error.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { Tx } from '../db/transaction.js';

/**
 * The shop's settings row. A fresh install gets it from the first-run setup; without it nothing can
 * be priced, sold or printed, so say what to do instead of an unexplained error.
 */
export async function requireBusiness(db: PrismaClient | Tx) {
  const settings = await db.businessSettings.findUnique({ where: { id: 1 } });
  if (!settings)
    throw new AppError(
      'BUSINESS_DETAILS_FIRST',
      'The shop details are missing. The Owner fills them in first: Settings → Business.',
      HttpStatus.CONFLICT,
    );
  return settings;
}
