/**
 * Writes docs/templates/products-import.xlsx (the template for the client) and
 * docs/templates/sample-products-one-bad-row.xlsx (for the owner's Phase 04 test, step 7).
 * Run: pnpm --filter @hcf/api templates
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CATEGORIES } from '../src/seed/base.js';
import { buildTemplate } from '../src/catalog/import/template.js';
import { SAMPLE_ROWS, SAMPLE_SET_ROWS } from '../src/catalog/import/sample.js';

const dir = fileURLToPath(new URL('../../../docs/templates/', import.meta.url));
mkdirSync(dir, { recursive: true });
const categories = DEFAULT_CATEGORIES.map((c) => c.name).sort();
writeFileSync(`${dir}products-import.xlsx`, await buildTemplate(categories));
writeFileSync(
  `${dir}sample-products-one-bad-row.xlsx`,
  await buildTemplate(categories, SAMPLE_ROWS, SAMPLE_SET_ROWS),
);
console.log(`Written: ${dir}products-import.xlsx and sample-products-one-bad-row.xlsx`);
