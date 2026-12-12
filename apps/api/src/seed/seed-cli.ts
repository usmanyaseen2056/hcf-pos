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
  console.log(`Base data ready. Invoice numbers start at ${invoiceStart}.`);
} finally {
  await prisma.$disconnect();
}
