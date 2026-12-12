import { loadConfig } from '../config.js';
import { createPrismaClient } from '../prisma/create-prisma-client.js';
import { seedBase } from './base.js';

const args = process.argv.slice(2);
const baseOnly = args.includes('--base-only');
if (!baseOnly) throw new Error('The production seed CLI accepts --base-only only.');

const invoiceArg = args.find((arg) => arg.startsWith('--invoice-start='));
const invoiceStart = invoiceArg ? Number(invoiceArg.split('=', 2)[1]) : 1;
if (!Number.isInteger(invoiceStart) || invoiceStart < 1)
  throw new Error(`Invalid starting invoice number: ${invoiceStart}`);

const prisma = createPrismaClient(loadConfig().DATABASE_URL);
try {
  await seedBase(prisma, { counterStarts: { INVOICE: invoiceStart } });
  // On an upgrade (no --invoice-start) the existing counters are kept as they are.
  console.log(
    invoiceArg
      ? `Base data ready. Invoice numbers start at ${invoiceStart}.`
      : 'Base data ready. Existing invoice numbers are kept.',
  );
} finally {
  await prisma.$disconnect();
}
