/**
 * HTML → PDF with headless Chromium (CLAUDE.md: PDFs are HTML templates rendered by Playwright on
 * the server, US Letter). One browser is started on first use and reused; pages are closed after
 * each document. No network: the HTML carries everything (the logo as a data: URL).
 */
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { chromium, type Browser } from 'playwright-core';

export type PaperSize = 'Letter' | '80mm';

@Injectable()
export class PdfService implements OnModuleDestroy {
  private browser: Promise<Browser> | null = null;

  private launch(): Promise<Browser> {
    this.browser ??= chromium.launch({ headless: true }).catch((error: unknown) => {
      this.browser = null;
      throw error;
    });
    return this.browser;
  }

  /** `footerFor` adds " for INVOICE #1128" after "Page 1 of 2". */
  async render(html: string, paper: PaperSize = 'Letter', footerFor?: string): Promise<Buffer> {
    const browser = await this.launch();
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
    try {
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: 'load' });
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

const escapeHtml = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
