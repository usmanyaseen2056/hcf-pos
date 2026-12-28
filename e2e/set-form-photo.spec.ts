import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { OWNER, signIn } from './helpers.js';

/**
 * Owner's fix request (Add set form + photo): a 3-piece set with a 6 MB phone photo, saved ONCE →
 * exactly one product, with its photo (made smaller in the browser, under the 5 MB limit).
 * A wrong file type is refused under the photo field before anything is saved.
 */
test.setTimeout(120_000);

const NAME = 'Milano Living Room Set';
const MB = 1024 * 1024;

/** A real JPEG of at least 6 MB, made by the browser (camera-like noise, 4000 × 3000). */
async function bigPhoto(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 4000;
    c.height = 3000;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(c.width, c.height);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = (i / 4) % 4000;
      img.data[i] = (v / 16 + Math.random() * 90) & 255;
      img.data[i + 1] = 120 + Math.random() * 80;
      img.data[i + 2] = Math.random() * 255;
      img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.92));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
      s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  });
  const jpeg = Buffer.from(base64, 'base64');
  // Exactly 6 MB if the camera-like image came out smaller (bytes after the end are ignored).
  return jpeg.length >= 6 * MB ? jpeg : Buffer.concat([jpeg, Buffer.alloc(6 * MB - jpeg.length)]);
}

async function snap(page: Page, name: string) {
  const dir = process.env.SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
}

test('add a 3-piece set with a 6 MB JPG photo: saved once, one product, with its photo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, OWNER);
  const photo = await bigPhoto(page);
  expect(photo.length).toBeGreaterThanOrEqual(6 * MB);
  const photoFile = test.info().outputPath('IMG_2041.jpg');
  writeFileSync(photoFile, photo);

  await page.goto('/inventory/new/set');
  await expect(page.getByRole('heading', { name: 'Add product — set' })).toBeVisible();

  // Card 1: About the set.
  await page.getByLabel('Category').selectOption({ label: 'Sofas' });
  await page.getByLabel('Product name').fill(NAME);
  await page.getByLabel('Description').fill('Sofa, loveseat and chair in soft fabric.');

  // A wrong file is refused under the photo field; nothing is saved.
  await page.getByLabel('Upload main photo (PNG or JPG)').setInputFiles({
    name: 'price-list.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4'),
  });
  const about = page.getByRole('region', { name: 'About the set' });
  await expect(about.getByText('Please choose a photo as JPG or PNG.')).toBeVisible();
  await expect(page.getByLabel('Upload main photo (PNG or JPG)')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await page.getByLabel('Upload main photo (PNG or JPG)').setInputFiles(photoFile);
  await expect(page.getByText('Please choose a photo as JPG or PNG.')).toHaveCount(0);

  // Card 2: three pieces (each becomes its own product: calculations §18).
  await page.getByRole('button', { name: 'Add piece' }).click();
  const pieces = [
    ['Sofa', '900.00', '1699.99', '2'],
    ['Loveseat', '650.00', '1299.99', '3'],
    ['Chair', '350.00', '799.99', '4'],
  ] as const;
  for (const [i, [name, cost, price]] of pieces.entries()) {
    await page.getByLabel(`Piece ${i + 1} name`).fill(name);
    await page.getByLabel(`Piece ${i + 1} purchase cost`).fill(cost);
    await page.getByLabel(`Piece ${i + 1} price if sold alone`).fill(price);
  }

  // Card 3: one set price; the saving under it.
  await page.getByLabel('Price for the full set (before GST)').fill('3599.99');
  await expect(page.getByTestId('set-saving')).toHaveText(
    'Bought one by one: $3,799.97. Customer saves $199.98.',
  );
  await page.getByRole('checkbox', { name: 'Yes', exact: true }).check();
  // Client 2026-12-28: own price is the default; each piece bought alone pays its own price.
  await expect(
    page.getByRole('radio', { name: /^Each piece at its own price \(recommended\)/ }),
  ).toBeChecked();
  await expect(page.getByTestId('set-alone').getByRole('row', { name: /^Chair alone/ })).toHaveText(
    'Chair alone$799.99',
  );
  await page.locator('.content').evaluate((el) => el.scrollTo(0, 0));
  await snap(page, 'add-set-top');

  // Card 4: one colour, opening stock in Showroom / Warehouse.
  await page.getByLabel('Colour 1', { exact: true }).fill('Grey');
  for (const [name, , , qty] of pieces)
    await page.getByLabel(`Opening stock Warehouse Grey ${name}`).fill(qty);
  await page.getByLabel('Opening stock Showroom Grey Sofa').fill('1');
  // Sofa 3, Loveseat 3, Chair 4 → 3 full sets.
  await expect(page.getByTestId('full-sets-0')).toHaveText('You can sell 3 full sets in Grey.');
  await page.getByTestId('full-sets-0').scrollIntoViewIfNeeded();
  await snap(page, 'add-set-bottom');

  // Save ONCE.
  const created: string[] = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (r.method() === 'POST' && (path === '/api/products' || path === '/api/sets'))
      created.push(path);
  });
  const upload = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/api\/products\/[^/]+\/photo$/.test(r.url()),
  );
  await page.getByRole('button', { name: 'Save product' }).click();
  const uploaded = await upload;
  // Accepted: the server takes at most 5 MB, so the browser sent the smaller photo, not 6 MB.
  expect(uploaded.status()).toBe(201);
  await expect(page).toHaveURL(/\/inventory$/);
  // ONE save: the server makes the 3 pieces and the set in one transaction (owner 2026-12-22).
  expect(created).toEqual(['/api/sets']);

  // Exactly one product with that name, and it has its photo.
  const list = (await (
    await page.request.get(`/api/inventory?search=${encodeURIComponent(NAME)}&filter=all`)
  ).json()) as { rows: { productId: string; product: string; hasPhoto: boolean }[] };
  const ids = new Set(list.rows.filter((r) => r.product === NAME).map((r) => r.productId));
  expect(ids.size).toBe(1);
  expect(list.rows.find((r) => r.product === NAME)!.hasPhoto).toBe(true);
  const [id] = [...ids];
  const image = await page.request.get(`/api/products/${id}/photo`);
  expect(image.status()).toBe(200);
  expect(image.headers()['content-type']).toBe('image/jpeg');
  const body = await image.body();
  expect(body.length).toBeLessThan(5 * MB);
  expect([...body.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);

  // Editing it shows the same 4-card layout, the photo, and Save updates (no second product).
  await page.goto(`/inventory/sets/${id}`); // a set opens in the set form (Inventory links here)
  await expect(page.getByRole('heading', { name: `Edit ${NAME}` })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Product' })).toBeVisible();
  // Its pieces are products now: shown here, changed on their own page (owner 2026-12-22).
  await expect(page.getByTestId('piece-item-3')).toHaveText(`${NAME} — Chair`);
  await expect(page.getByLabel('Piece 3 price if sold alone')).toHaveCount(0);
  await page.getByLabel('Description').fill('Sofa, loveseat and chair. Grey fabric.');
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect(page).toHaveURL(/\/inventory$/);
  expect(created).toHaveLength(1); // nothing new on edit
});
