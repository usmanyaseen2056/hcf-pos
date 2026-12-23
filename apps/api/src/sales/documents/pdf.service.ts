/**
 * HTML → PDF with headless Chromium (CLAUDE.md: PDFs are HTML templates rendered by Playwright on
 * the server, US Letter). One browser is started on first use and reused; pages are closed after
 * each document. No network: the HTML carries everything (the logo as a data: URL).
 */
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { chromium, type Browser, type Page } from 'playwright-core';

export type PaperSize = 'Letter' | '80mm';

/** The printable part of a Letter page in CSS px (96 per inch), with the margins used below. */
const LETTER_WIDTH = (8.5 - 0.5 - 0.5) * 96; // 720
const LETTER_HEIGHT = Math.floor((11 - 0.5 - 0.6) * 96); // 950
/** Kept free under the end block, so rounding never pushes it onto a page of its own. */
const SAFETY = 6;

/**
 * Runs in the page (its own scripts stay off). The block with id "page-end" (Terms & Conditions
 * and the signature line, client 2026-12-20) goes to the bottom of the last page and is never split:
 * the content is laid out once in Letter-page-sized columns (the browser breaks columns as it
 * breaks printed pages), to see where it ends; a spacer then fills the rest of that page, or, when
 * the block does not fit there, the rest of that page and the next one down to the block.
 */
const PUSH_END_TO_PAGE_BOTTOM = `(([w, h, safety]) => {
  const end = document.getElementById('page-end');
  if (!end) return null;
  const body = document.body;
  const spacer = document.createElement('div');
  spacer.setAttribute('aria-hidden', 'true');
  // 1 px of padding from the start: margins around it then never merge "through" it, so the
  // layout measured here is the layout printed once it has a height.
  spacer.style.cssText = 'box-sizing:border-box;padding-top:1px;height:1px;';
  body.insertBefore(spacer, end);
  const cols = document.createElement('div');
  cols.style.cssText = 'width:' + w + 'px;height:' + h + 'px;column-width:' + w + 'px;column-gap:0;column-fill:auto;';
  while (body.firstChild) cols.appendChild(body.firstChild);
  body.appendChild(cols);
  const top = cols.getBoundingClientRect().top;
  const used = spacer.getBoundingClientRect().top - top;
  while (cols.firstChild) body.insertBefore(cols.firstChild, cols);
  cols.remove();
  // The block with its top margin (from the spacer, still 0 px high, to the block's bottom).
  const endHeight = end.getBoundingClientRect().bottom - spacer.getBoundingClientRect().top;
  if (endHeight > h - safety) return { used, endHeight, space: 0 };
  const room = h - used - safety;
  const space = endHeight <= room ? room - endHeight : h - used + (h - safety - endHeight);
  spacer.style.height = 1 + Math.max(0, Math.floor(space)) + 'px';
  return { used, endHeight, space };
})`;

/**
 * PDF_LOW_MEMORY=true (the online demo on a 512 MB host): a lean Chromium (no /dev/shm, no GPU,
 * one renderer) and one PDF at a time. The shop's install never sets it. "--single-process" is
 * left out on purpose: Chromium then cannot open a second document after the first one closes.
 */
const LOW_MEMORY = process.env.PDF_LOW_MEMORY === 'true';
const LOW_MEMORY_ARGS = [
  '--no-zygote',
  '--no-sandbox',
  '--renderer-process-limit=1',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--disable-extensions',
  '--js-flags=--max-old-space-size=128',
];

@Injectable()
export class PdfService implements OnModuleDestroy {
  private browser: Promise<Browser> | null = null;
  /** Low-memory mode: the PDF being made now (the next one waits for it). */
  private queue: Promise<unknown> = Promise.resolve();

  private launch(): Promise<Browser> {
    const options = LOW_MEMORY ? { headless: true, args: LOW_MEMORY_ARGS } : { headless: true };
    this.browser ??= chromium.launch(options).then(
      (browser) => {
        // A crashed browser (out of memory on a small host) is started again for the next PDF.
        browser.on('disconnected', () => {
          this.browser = null;
        });
        return browser;
      },
      (error: unknown) => {
        this.browser = null;
        throw error;
      },
    );
    return this.browser;
  }

  /** `footerFor` adds " for INVOICE #1128" after "Page 1 of 2". */
  render(html: string, paper: PaperSize = 'Letter', footerFor?: string): Promise<Buffer> {
    if (!LOW_MEMORY) return this.renderNow(html, paper, footerFor);
    const next = this.queue.then(() => this.renderNow(html, paper, footerFor));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async renderNow(html: string, paper: PaperSize, footerFor?: string): Promise<Buffer> {
    const browser = await this.launch();
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
    try {
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      if (paper === 'Letter') await pushEndToPageBottom(page);
      const pdf =
        paper === 'Letter'
          ? await page.pdf({
              format: 'Letter',
              printBackground: true,
              margin: { top: '0.5in', bottom: '0.6in', left: '0.5in', right: '0.5in' },
              displayHeaderFooter: true,
              headerTemplate: '<span></span>',
              footerTemplate:
                '<div style="width:100%;font-size:8px;color:#777;text-align:center;font-family:Arial">Page <span class="pageNumber"></span> of <span class="totalPages"></span>' +
                (footerFor ? ` for ${escapeHtml(footerFor)}` : '') +
                '</div>',
            })
          : await page.pdf({
              width: '80mm',
              printBackground: true,
              margin: { top: '4mm', bottom: '4mm', left: '3mm', right: '3mm' },
            });
      return Buffer.from(pdf);
    } finally {
      await context.close();
    }
  }

  async onModuleDestroy() {
    if (this.browser) await (await this.browser).close().catch(() => undefined);
  }
}

async function pushEndToPageBottom(page: Page): Promise<void> {
  await page.setViewportSize({ width: LETTER_WIDTH, height: LETTER_HEIGHT });
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(`${PUSH_END_TO_PAGE_BOTTOM}([${LETTER_WIDTH}, ${LETTER_HEIGHT}, ${SAFETY}])`);
}

const escapeHtml = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
