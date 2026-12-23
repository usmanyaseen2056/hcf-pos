/**
 * Printed documents as HTML (US Letter, black & gold), from the approved mock-ups:
 * Invoice, Payment receipt, 80 mm cash receipt, Estimate, Quotation, Delivery note.
 * Every value is escaped: a customer name can never become HTML.
 */
import { formatMoney } from '@hcf/core';

export interface Business {
  name: string;
  address: string;
  /** Invoice header, one line each: "4504 1st Street SE" / "Calgary, Alberta T2G 2L3". */
  addressLine?: string;
  cityLine?: string;
  website?: string | null;
  phone: string | null;
  email: string | null;
  gstNumber: string | null;
  logoDataUrl: string | null;
  returnPolicy: string;
  thankYou: string | null;
}

export const esc = (v: string | number | null | undefined): string =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** "1,299.00" (tables) and "$1,299.00" (totals). */
export const n = (v: string) => formatMoney(v).replace('$', '');
export const $ = (v: string) => formatMoney(v);

const STYLE = `
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #141414; font-size: 11.5px; margin: 0; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #c9a55c; padding-bottom: 12px; }
  .brand { display: flex; gap: 12px; align-items: center; }
  .brand img { width: 64px; height: 64px; object-fit: contain; }
  .brand h1 { font-family: Georgia, serif; font-size: 20px; margin: 0 0 4px; }
  .brand p { margin: 1px 0; color: #444; }
  .doc { text-align: right; }
  .doc h2 { font-family: Georgia, serif; font-size: 22px; letter-spacing: 0.08em; margin: 0 0 6px; }
  .doc p { margin: 2px 0; }
  .doc .no { font-size: 16px; font-weight: bold; }
  .parties { display: flex; gap: 24px; margin: 16px 0; }
  .parties > div { flex: 1; }
  .label { font-size: 10px; font-weight: bold; letter-spacing: 0.08em; color: #8a6d2b; margin: 0 0 4px; }
  .parties p { margin: 2px 0; }
  .notice { border: 1px solid #c9a55c; background: #faf6ec; padding: 8px 10px; margin: 10px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #555; border-bottom: 2px solid #141414; padding: 6px 4px; }
  td { padding: 7px 4px; border-bottom: 1px solid #ddd; vertical-align: top; }
  .num { text-align: right; white-space: nowrap; }
  .sub { color: #666; font-size: 10px; }
  .pieces { color: #555; font-size: 10px; padding-left: 12px; }
  .totals { margin-left: auto; width: 46%; margin-top: 10px; }
  .totals td { border: 0; padding: 3px 4px; }
  .totals .grand td { border-top: 2px solid #141414; font-weight: bold; font-size: 13px; padding-top: 6px; }
  .bal td { font-weight: bold; font-size: 13px; color: #8a6d2b; }
  .foot { margin-top: 22px; color: #444; font-size: 10.5px; border-top: 1px solid #ddd; padding-top: 8px; }
  .sign { display: flex; gap: 24px; margin-top: 28px; }
  .guarantee { margin: 10px 0 0; padding: 8px 12px; border: 1px solid #b8913a; font-size: 12px; letter-spacing: 0.02em; }
  .sign div { flex: 1; border-top: 1px solid #141414; padding-top: 4px; font-size: 10px; color: #555; }
  .endblock { margin-top: 18px; break-inside: avoid; page-break-inside: avoid; }
  .terms { color: #444; border-top: 1px solid #ccc; padding-top: 6px; }
  .terms p { margin: 0 0 3px; font-size: 8.5px; line-height: 1.35; white-space: pre-line; }
  .terms .heading { font-size: 9px; }
  .thanks { margin: 6px 0 0; font-size: 9.5px; color: #444; }
  .signline { display: flex; justify-content: space-between; margin: 28pt 0 18pt; font-size: 10pt; color: #333; }
  .signline > span { display: flex; align-items: flex-end; gap: 6pt; }
  .signline .sig { width: 60%; }
  .signline .date { width: 30%; }
  .endnote { text-align: center; font-weight: bold; font-size: 11pt; margin: 16px 0 2px; }
  .signline .blank { flex: 1; border-bottom: 1px solid #444; height: 1.2em; }
  .box { width: 14px; height: 14px; border: 1px solid #141414; display: inline-block; }
`;

export function page(title: string, body: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`;
}

export function header(b: Business, docTitle: string, docLines: string[]): string {
  return `<div class="head">
    <div class="brand">
      ${b.logoDataUrl ? `<img src="${b.logoDataUrl}" alt="">` : ''}
      <div>
        <h1>${esc(b.name)}</h1>
        <p>${esc(b.address)}</p>
        <p>${esc([b.phone, b.email].filter(Boolean).join(' · '))}</p>
        ${b.gstNumber ? `<p>GST Reg. No. ${esc(b.gstNumber)}</p>` : ''}
      </div>
    </div>
    <div class="doc"><h2>${esc(docTitle)}</h2>${docLines.join('')}</div>
  </div>`;
}

export interface DocLine {
  description: string;
  sub: string;
  pieces?: string[];
  quantity: number;
  unitPrice: string;
  discount: string | null;
  amount: string;
}

export function linesTable(lines: DocLine[], withDiscount = true): string {
  return `<table><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Unit price</th>${
    withDiscount ? '<th class="num">Discount</th>' : ''
  }<th class="num">Amount</th></tr></thead><tbody>${lines
    .map(
      (l) =>
        `<tr><td>${esc(l.description)}<div class="sub">${esc(l.sub)}</div>${
          l.pieces?.length ? `<div class="pieces">${l.pieces.map(esc).join('<br>')}</div>` : ''
        }</td><td class="num">${l.quantity}</td><td class="num">${n(l.unitPrice)}</td>${
          withDiscount ? `<td class="num">${l.discount ? n(l.discount) : '—'}</td>` : ''
        }<td class="num">${n(l.amount)}</td></tr>`,
    )
    .join('')}</tbody></table>`;
}

export function totalsTable(rows: [string, string, string?][]): string {
  return `<table class="totals"><tbody>${rows
    .map(
      ([label, value, cls]) =>
        `<tr class="${cls ?? ''}"><td>${esc(label)}</td><td class="num">${esc(value)}</td></tr>`,
    )
    .join('')}</tbody></table>`;
}

/**
 * The end of the invoice and the estimate (owner 2026-12-23): the customer's signature and date
 * lines first, with room to sign by hand, then a thin divider and the Terms & Conditions of
 * Settings → Business & invoice as written (a first line followed by an empty line is its bold
 * heading) in small print, then the thank-you line, then the invoice's "Note on invoice" if any
 * (centred, bold, just above the page footer). One block that is never split; PdfService puts it
 * at the bottom of the last page (id "page-end").
 */
export function endBlockHtml(b: Business, note?: string | null): string {
  const text = b.returnPolicy.replace(/\r\n/g, '\n').trim();
  const [, heading, rest] = /^([^\n]+)\n[ \t]*\n([\s\S]+)$/.exec(text) ?? [];
  return `<div id="page-end" class="endblock"><div class="signline"><span class="sig">Customer signature: <span class="blank"></span></span><span class="date">Date: <span class="blank"></span></span></div><div class="terms">${
    heading ? `<p class="heading"><strong>${esc(heading)}</strong></p>` : ''
  }<p>${esc((rest ?? text).trim())}</p></div>${
    b.thankYou ? `<p class="thanks">${esc(b.thankYou)}</p>` : ''
  }${note?.trim() ? `<p class="endnote">${esc(note.trim())}</p>` : ''}</div>`;
}

// ── Invoice (client 2026-12-12: the client's own Wave-style invoice) ──────────

export interface InvoiceLineDoc {
  /** Category in bold capitals ("SOFA"). */
  category: string;
  /** Product name + colour (+ code). */
  name: string;
  /** Set pieces, printed small under the name. */
  pieces: string[];
  quantity: number;
  unitPrice: string;
  discount: string | null;
  amount: string;
}

export interface InvoiceDoc {
  number: number;
  /** Long dates: "November 8, 2026". */
  date: string;
  /** "December 12, 2026", or "On receipt" when due the day of the invoice. */
  paymentDue: string;
  /** Header (client 2026-12-20): "December 22, 2026", "Pickup" or "To be scheduled". */
  deliveryDate: string;
  /** "Note on invoice", typed at checkout (client 2026-12-20); null = none. */
  note?: string | null;
  /** Made from an estimate (client 2026-12-12): "From estimate E-18". */
  fromEstimate?: { title: string; label: string } | null;
  customer: { name: string; addressLines: string[]; phone: string | null };
  lines: InvoiceLineDoc[];
  deliveryCharge: string;
  /** A delivery is booked: the Delivery line shows even at $0.00 (as on the client's invoice). */
  hasDelivery?: boolean;
  deliveryWhen: string | null;
  /** The delivery company or driver with phone (client request 8). */
  deliveredBy?: string | null;
  subtotal: string;
  taxRatePct: string;
  taxTotal: string;
  total: string;
  /** "Payment on November 8, 2026 using card" → amount. */
  payments: { label: string; amount: string }[];
  /** "Credit note CN-12 on November 9, 2026" → amount (shown as minus). */
  credits: { label: string; amount: string }[];
  /** Money given back to the customer after a return (shown as plus), "0.00" if none. */
  refunded: string;
  amountDue: string;
  cancelled: boolean;
}

const INVOICE_STYLE = `
  body { font-family: Arial, Helvetica, sans-serif; color: #222; font-size: 11.5px; }
  .ih { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 14px; border-bottom: 1px solid #d6d6d6; }
  .ih img { max-width: 170px; max-height: 110px; object-fit: contain; }
  .ih .right { text-align: right; line-height: 1.45; }
  .ih h1 { font-weight: normal; font-size: 34px; margin: 0; letter-spacing: 0.02em; }
  .ih .mail { color: #777; margin: 0 0 12px; }
  .ih p { margin: 0; }
  .ih .gap { margin-top: 12px; }
  .meta { display: flex; justify-content: space-between; padding: 14px 0; line-height: 1.45; }
  .meta .billto p { margin: 0; }
  .meta .grey { color: #888; text-transform: uppercase; }
  .meta table { border-collapse: collapse; width: auto; margin: 0; }
  .meta td { border: 0; padding: 3px 8px; }
  .meta td.k { font-weight: bold; text-align: right; }
  .meta tr.due td { background: #f1f2f2; font-weight: bold; }
  table.items { width: 100%; border-collapse: collapse; margin-top: 4px; }
  table.items th { background: #444; color: #fff; text-transform: none; letter-spacing: 0; font-size: 11.5px; padding: 9px 8px; border: 0; text-align: left; }
  table.items td { padding: 9px 8px 10px; border: 0; vertical-align: top; }
  table.items tr { page-break-inside: avoid; }
  table.items .num, table.items th.num { text-align: right; }
  table.items .qty, table.items th.qty { text-align: center; }
  .cat { font-weight: bold; text-transform: uppercase; }
  .pcs { font-size: 9.5px; color: #555; margin-top: 2px; }
  .tot { margin: 18px 0 0 auto; width: 60%; border-collapse: collapse; page-break-inside: avoid; }
  .tot td { border: 0; padding: 5px 0 5px 8px; text-align: right; }
  .tot td.v { width: 110px; white-space: nowrap; }
  .tot tr.b td { font-weight: bold; }
  .tot tr.line td { border-top: 2px solid #ddd; }
`;

export function invoiceHtml(b: Business, d: InvoiceDoc): string {
  const lines = [...d.lines];
  if (d.deliveryCharge !== '0.00' || d.hasDelivery)
    lines.push({
      category: 'Delivery',
      name: [
        d.deliveryWhen ? `Delivery charge — ${d.deliveryWhen}` : 'Delivery charge',
        d.deliveredBy ? `Delivered by: ${d.deliveredBy}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      pieces: [],
      quantity: 1,
      unitPrice: d.deliveryCharge,
      discount: null,
      amount: d.deliveryCharge,
    });
  const withDiscount = lines.some((l) => l.discount);
  const gst = `GST ${d.taxRatePct}%${b.gstNumber ? ` (${b.gstNumber})` : ''}`;
  const row = (label: string, value: string, cls = '') =>
    `<tr class="${cls}"><td>${esc(label)}:</td><td class="v">${esc(value)}</td></tr>`;
  const rows = [
    row('Subtotal', $(d.subtotal), 'b'),
    row(gst, $(d.taxTotal)),
    row('Total', $(d.total), 'b line'),
    ...d.payments.map((p) => row(p.label, $(p.amount))),
    ...d.credits.map((c) => row(c.label, `−${$(c.amount)}`)),
    ...(d.refunded !== '0.00' ? [row('Refunded to the customer', $(d.refunded))] : []),
    row('Amount Due (CAD)', $(d.amountDue), 'b line'),
  ];
  const cityLine = b.cityLine ?? '';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Invoice ${d.number}</title><style>${STYLE}${INVOICE_STYLE}</style></head><body>
    <div class="ih">
      <div>${b.logoDataUrl ? `<img src="${b.logoDataUrl}" alt="">` : `<p style="font-size:20px;font-weight:bold">${esc(b.name)}</p>`}</div>
      <div class="right">
        <h1>INVOICE</h1>
        ${b.email ? `<p class="mail">${esc(b.email)}</p>` : ''}
        <p><strong>${esc(b.name)}</strong></p>
        <p>${esc(b.addressLine ?? b.address)}</p>
        ${cityLine ? `<p>${esc(cityLine)}</p>` : ''}
        <p>Canada</p>
        ${b.phone ? `<p class="gap">${esc(b.phone)}</p>` : ''}
        ${b.website ? `<p${b.phone ? '' : ' class="gap"'}>${esc(b.website)}</p>` : ''}
      </div>
    </div>
    ${d.cancelled ? '<div class="notice"><strong>CANCELLED</strong> — this invoice was cancelled by a credit note.</div>' : ''}
    <div class="meta">
      <div class="billto">
        <p class="grey">Bill to</p>
        <p><strong>${esc(d.customer.name)}</strong></p>
        ${d.customer.addressLines.map((l) => `<p>${esc(l)}</p>`).join('')}
        ${d.customer.phone ? `<p style="margin-top:12px">${esc(d.customer.phone)}</p>` : ''}
      </div>
      <table><tbody>
        <tr><td class="k">Invoice Number:</td><td>${d.number}</td></tr>
        ${d.fromEstimate ? `<tr><td class="k">From ${esc(d.fromEstimate.title.toLowerCase())}:</td><td>${esc(d.fromEstimate.label)}</td></tr>` : ''}
        <tr><td class="k">Invoice Date:</td><td>${esc(d.date)}</td></tr>
        <tr><td class="k">Payment Due:</td><td>${esc(d.paymentDue)}</td></tr>
        <tr class="due"><td class="k">Delivery date:</td><td>${esc(d.deliveryDate)}</td></tr>
      </tbody></table>
    </div>
    <table class="items"><thead><tr><th>Items</th><th class="qty">Quantity</th><th class="num">Price</th>${
      withDiscount ? '<th class="num">Discount</th>' : ''
    }<th class="num">Amount</th></tr></thead><tbody>${lines
      .map(
        (l) =>
          `<tr><td><div class="cat">${esc(l.category)}</div><div>${esc(l.name)}</div>${
            l.pieces.length ? `<div class="pcs">${l.pieces.map(esc).join('<br>')}</div>` : ''
          }</td><td class="qty">${l.quantity}</td><td class="num">${$(l.unitPrice)}</td>${
            withDiscount ? `<td class="num">${l.discount ? `−${$(l.discount)}` : ''}</td>` : ''
          }<td class="num">${$(l.amount)}</td></tr>`,
      )
      .join('')}</tbody></table>
    <table class="tot"><tbody>${rows.join('')}</tbody></table>
    ${endBlockHtml(b, d.note)}
  </body></html>`;
}

// ── Payment receipt (Letter) ─────────────────────────────────────────────────

export interface ReceiptDoc {
  receipt: string;
  dateTime: string;
  date: string;
  receivedBy: string;
  customer: { name: string; phone: string | null };
  invoiceNumber: number | null;
  /** One row per method: a split payment lists every one (client 2026-12-11). */
  rows: { receipt: string; method: string; reference: string | null; amount: string }[];
  /** Total of this receipt. */
  amount: string;
  pending: boolean;
  cashRounding: string;
  tendered: string | null;
  change: string | null;
  invoiceTotal: string;
  paidBefore: string;
  balanceAfter: string;
  dueNote: string | null;
}

export function receiptHtml(b: Business, r: ReceiptDoc): string {
  return page(
    `Receipt ${r.receipt}`,
    `${header(b, 'PAYMENT RECEIPT', [
      `<p>No.</p><p class="no">${esc(r.receipt)}</p>`,
      `<p>Date: ${esc(r.dateTime)}</p>`,
      `<p>Received by: ${esc(r.receivedBy)}</p>`,
    ])}
    ${r.pending ? '<div class="notice"><strong>e-Transfer pending</strong> — this payment counts once the money has arrived in the bank.</div>' : ''}
    <div class="parties">
      <div><p class="label">RECEIVED FROM</p><p><strong>${esc(r.customer.name)}</strong></p><p>${esc(r.customer.phone ?? '')}</p></div>
      <div><p class="label">FOR</p><p>${r.invoiceNumber ? `Invoice #${r.invoiceNumber}` : '—'}</p></div>
    </div>
    <table><thead><tr><th>Date</th><th>Method</th><th>Reference</th><th class="num">Amount</th></tr></thead>
      <tbody>${r.rows
        .map(
          (x) =>
            `<tr><td>${esc(r.date)}</td><td>${esc(x.method)}${r.rows.length > 1 ? ` (${esc(x.receipt)})` : ''}</td><td>${esc(x.reference ?? '—')}</td><td class="num">${$(x.amount)}</td></tr>`,
        )
        .join('')}</tbody></table>
    ${totalsTable([
      ['Invoice total', $(r.invoiceTotal)],
      ['Paid before', $(r.paidBefore)],
      ['This payment', $(r.amount)],
      ...(r.cashRounding !== '0.00'
        ? ([
            [
              'Cash rounding',
              r.cashRounding.startsWith('-') ? r.cashRounding : `+${r.cashRounding}`,
            ],
          ] as [string, string][])
        : []),
      ...(r.tendered ? ([['Cash tendered', $(r.tendered)]] as [string, string][]) : []),
      ...(r.change && r.change !== '0.00' ? ([['Change', $(r.change)]] as [string, string][]) : []),
      ['Balance still due', $(r.balanceAfter), 'bal'],
    ])}
    ${r.dueNote ? `<p style="margin-top:14px">${esc(r.dueNote)}</p>` : ''}
    <div class="foot"><p>Thank you. Please keep this receipt with your invoice.</p></div>`,
  );
}

// ── 80 mm receipt (optional printer) ─────────────────────────────────────────

export interface ThermalDoc {
  invoiceNumber: number;
  dateTime: string;
  cashier: string;
  workstation: string | null;
  customer: string;
  lines: {
    description: string;
    /** A service's note, printed under its name. */
    note: string;
    quantity: number;
    unitPrice: string;
    amount: string;
  }[];
  discount: string;
  deliveryCharge: string;
  subtotal: string;
  taxRatePct: string;
  taxTotal: string;
  total: string;
  cash: { rounding: string; due: string; tendered: string; change: string } | null;
  paid: string;
  balance: string;
}

export function thermalHtml(b: Business, d: ThermalDoc): string {
  const row = (l: string, r: string, bold = false) =>
    `<div style="display:flex;justify-content:space-between;${bold ? 'font-weight:bold;' : ''}"><span>${esc(l)}</span><span>${esc(r)}</span></div>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body{font-family:'Courier New',monospace;font-size:11px;margin:0;color:#000}
    .c{text-align:center} hr{border:0;border-top:1px dashed #000;margin:6px 0}
  </style></head><body>
    <div class="c"><strong>${esc(b.name.toUpperCase())}</strong><br>${esc(b.address)}<br>${esc(b.phone ?? '')}${b.gstNumber ? `<br>GST# ${esc(b.gstNumber)}` : ''}</div>
    <hr>${row(`#${d.invoiceNumber}`, d.dateTime)}${row(`Cashier: ${d.cashier}`, d.workstation ?? '')}${row('Customer:', d.customer)}<hr>
    ${d.lines.map((l) => `<div>${esc(l.description)}</div>${l.note ? `<div>&nbsp;&nbsp;${esc(l.note)}</div>` : ''}${row(`${l.quantity} x ${n(l.unitPrice)}`, n(l.amount))}`).join('')}
    <hr>${d.discount !== '0.00' ? row('Discount', `-${n(d.discount)}`) : ''}${d.deliveryCharge !== '0.00' ? row('Delivery', n(d.deliveryCharge)) : ''}
    ${row('Subtotal', n(d.subtotal))}${row(`GST ${d.taxRatePct}%`, n(d.taxTotal))}${row('TOTAL', n(d.total), true)}
    ${
      d.cash
        ? `${d.cash.rounding !== '0.00' ? row('Cash rounding', d.cash.rounding.startsWith('-') ? d.cash.rounding : `+${d.cash.rounding}`) : ''}${row('TOTAL CASH', $(d.cash.due), true)}${row('Cash tendered', n(d.cash.tendered))}${row('Change', n(d.cash.change))}`
        : `${row('Paid', n(d.paid))}${row('Balance', n(d.balance), true)}`
    }
    <hr><div class="c"><div style="white-space:pre-line">${esc(b.returnPolicy)}</div>${esc(b.thankYou ?? 'Thank you for shopping with us!')}</div>
  </body></html>`;
}

// ── Estimate ─────────────────────────────────────────────────────────────────

export interface EstimateDoc {
  number: number;
  date: string;
  preparedBy: string;
  customer: { name: string; phone: string | null; address: string | null } | null;
  notes: string | null;
  lines: { description: string; quantity: number; estUnitPrice: string; estAmount: string }[];
  subtotal: string;
  taxRatePct: string;
  taxTotal: string;
  total: string;
}

export function estimateHtml(b: Business, e: EstimateDoc): string {
  return page(
    `Estimate E-${e.number}`,
    `${header(b, 'ESTIMATE', [
      `<p>No.</p><p class="no">E-${e.number}</p>`,
      `<p>Date: ${esc(e.date)}</p>`,
      `<p>Prepared by: ${esc(e.preparedBy)}</p>`,
    ])}
    <div class="notice"><strong>This is an estimate, not a fixed price.</strong> Prices are approximate (for example, a custom order whose fabric and supplier price are not final). The final price will be confirmed on a quotation or invoice before you pay.</div>
    <div class="parties">
      <div><p class="label">PREPARED FOR</p>${
        e.customer
          ? `<p><strong>${esc(e.customer.name)}</strong></p><p>${esc(e.customer.phone ?? '')}</p><p>${esc(e.customer.address ?? '')}</p>`
          : '<p>—</p>'
      }</div>
      <div><p class="label">BASED ON</p><p>${esc(e.notes ?? '—')}</p></div>
    </div>
    <table><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Estimated price</th><th class="num">Amount</th></tr></thead><tbody>
    ${e.lines.map((l) => `<tr><td>${esc(l.description)}</td><td class="num">${l.quantity}</td><td class="num">≈ ${n(l.estUnitPrice)}</td><td class="num">≈ ${n(l.estAmount)}</td></tr>`).join('')}
    </tbody></table>
    ${totalsTable([
      ['Estimated subtotal', `≈ ${n(e.subtotal)}`],
      [`Estimated GST ${e.taxRatePct}%`, `≈ ${n(e.taxTotal)}`],
      ['Estimated total', `≈ ${$(e.total)}`, 'grand'],
    ])}
    <div class="foot"><p>Estimate — the price may change. A quotation gives a fixed price.</p></div>
    ${endBlockHtml(b)}`,
  );
}

// ── Quotation ────────────────────────────────────────────────────────────────

export interface QuotationDoc {
  /** ESTIMATE (client 2026-12-11, E-…) or an older QUOTATION (Q-…). */
  kind: 'ESTIMATE' | 'QUOTATION';
  number: number;
  date: string;
  /** Edited after it was first saved: "Revised 2026-12-14" (client 2026-12-12). */
  revised?: string | null;
  validUntil: string;
  preparedBy: string;
  customer: { name: string; phone: string | null; address: string | null };
  lines: DocLine[];
  deliveryCharge: string;
  subtotal: string;
  taxRatePct: string;
  taxTotal: string;
  total: string;
}

export function quotationHtml(b: Business, q: QuotationDoc): string {
  const lines = [...q.lines];
  if (q.deliveryCharge !== '0.00')
    lines.push({
      description: 'Delivery charge',
      sub: '',
      quantity: 1,
      unitPrice: q.deliveryCharge,
      discount: null,
      amount: q.deliveryCharge,
    });
  if (q.kind === 'ESTIMATE') return estimateDocHtml(b, q, lines);
  return page(
    `Quotation Q-${q.number}`,
    `${header(b, 'QUOTATION', [
      `<p>No.</p><p class="no">Q-${q.number}</p>`,
      `<p>Date: ${esc(q.date)}</p>`,
      `<p>Valid until: ${esc(q.validUntil)}</p>`,
      `<p>Prepared by: ${esc(q.preparedBy)}</p>`,
    ])}
    <div class="parties">
      <div><p class="label">PREPARED FOR</p><p><strong>${esc(q.customer.name)}</strong></p><p>${esc(q.customer.phone ?? '')}</p><p>${esc(q.customer.address ?? '')}</p></div>
      <div><p class="label">NOTES</p><p><strong>Fixed price</strong> — guaranteed until ${esc(q.validUntil)}.</p><p>Stock is not reserved until the order is confirmed.</p></div>
    </div>
    ${linesTable(lines)}
    ${totalsTable([
      ['Subtotal', n(q.subtotal)],
      [`GST ${q.taxRatePct}%`, n(q.taxTotal)],
      ['Quotation total (CAD)', $(q.total), 'grand'],
    ])}
    <div class="sign"><div>Customer acceptance — signature</div><div>Date</div></div>
    <div class="foot"><p>Quotation = fixed price until the valid-until date. Not an invoice.</p></div>`,
  );
}

/**
 * The Estimate (client 2026-12-11): fixed price until a date, customer signature line.
 * "ESTIMATE — price guaranteed until [date]".
 */
function estimateDocHtml(b: Business, q: QuotationDoc, lines: DocLine[]): string {
  const label = `E-${q.number}`;
  return page(
    `Estimate ${label}`,
    `${header(b, 'ESTIMATE', [
      `<p>No.</p><p class="no">${label}</p>`,
      `<p>Date: ${esc(q.date)}</p>`,
      ...(q.revised ? [`<p><strong>Revised ${esc(q.revised)}</strong></p>`] : []),
      `<p>Valid until: ${esc(q.validUntil)}</p>`,
      `<p>Prepared by: ${esc(q.preparedBy)}</p>`,
    ])}
    <p class="guarantee"><strong>ESTIMATE — price guaranteed until ${esc(q.validUntil)}</strong></p>
    <div class="parties">
      <div><p class="label">PREPARED FOR</p><p><strong>${esc(q.customer.name)}</strong></p><p>${esc(q.customer.phone ?? '')}</p><p>${esc(q.customer.address ?? '')}</p></div>
      <div><p class="label">NOTES</p><p>The prices below are fixed until ${esc(q.validUntil)}.</p><p>Stock is not reserved until the order is confirmed.</p></div>
    </div>
    ${linesTable(lines)}
    ${totalsTable([
      ['Subtotal', n(q.subtotal)],
      [`GST ${q.taxRatePct}%`, n(q.taxTotal)],
      ['Estimate total (CAD)', $(q.total), 'grand'],
    ])}
    <div class="foot"><p>Estimate ${label} — fixed price until ${esc(q.validUntil)}. Not an invoice.</p></div>
    <p style="margin-top:12px">I accept this estimate at the prices above.</p>
    ${endBlockHtml(b)}`,
  );
}

// ── Delivery note (no prices) ────────────────────────────────────────────────

export interface DeliveryNoteDoc {
  label: string;
  pickup: boolean;
  when: string;
  invoiceNumber: number;
  customer: { name: string; phone: string | null };
  address: string | null;
  instructions: string | null;
  items: { name: string; code: string; quantity: number }[];
  balance: string;
  deliveredBy: string | null;
}

export function deliveryNoteHtml(b: Business, d: DeliveryNoteDoc): string {
  return page(
    `Delivery note ${d.label}`,
    `${header(b, d.pickup ? 'PICKUP NOTE' : 'DELIVERY NOTE', [
      `<p>No.</p><p class="no">${esc(d.label)}</p>`,
      `<p>${d.pickup ? 'Pickup' : 'Delivery'} date: ${esc(d.when)}</p>`,
      `<p>Invoice: #${d.invoiceNumber}</p>`,
    ])}
    <div class="parties">
      <div><p class="label">${d.pickup ? 'CUSTOMER' : 'DELIVER TO'}</p><p><strong>${esc(d.customer.name)}</strong></p>${d.address ? `<p>${esc(d.address)}</p>` : ''}<p>${esc(d.customer.phone ?? '')}</p></div>
      <div><p class="label">INSTRUCTIONS</p><p>${esc(d.instructions ?? '—')}</p>${d.deliveredBy ? `<p>Delivered by: ${esc(d.deliveredBy)}</p>` : ''}</div>
    </div>
    <table><thead><tr><th>Item</th><th>SKU</th><th class="num">Qty</th><th class="num">Checked</th></tr></thead><tbody>
    ${d.items.map((i) => `<tr><td>${esc(i.name)}</td><td>${esc(i.code)}</td><td class="num">${i.quantity}</td><td class="num"><span class="box"></span></td></tr>`).join('')}
    </tbody></table>
    ${totalsTable([[`Balance to collect on ${d.pickup ? 'pickup' : 'delivery'}`, $(d.balance), 'bal']])}
    <p style="margin-top:16px">I received the items listed above in good condition.</p>
    <div class="sign"><div>Received by (print name)</div><div>Customer signature</div><div>Date &amp; time</div></div>
    <div class="sign"><div>Delivered by</div><div>Payment collected (method &amp; amount)</div></div>
    <div class="foot"><p>Prices are not shown on the delivery note.</p></div>`,
  );
}

// ── Credit note ──────────────────────────────────────────────────────────────

export interface CreditNoteDoc {
  label: string;
  date: string;
  invoiceNumber: number;
  processedBy: string;
  approvedBy: string | null;
  customer: { name: string; phone: string | null };
  reason: string;
  windowNote: string | null;
  lines: {
    description: string;
    sub: string;
    quantity: number;
    amount: string;
    tax: string;
    total: string;
  }[];
  subtotal: string;
  taxTotal: string;
  total: string;
  /** How the money went: "Off the invoice balance", "Card (original payment)", "Store credit"… */
  settled: { label: string; amount: string }[];
  balanceNow: string;
}

export function creditNoteHtml(b: Business, d: CreditNoteDoc): string {
  return page(
    `Credit note ${d.label}`,
    `${header(b, 'CREDIT NOTE', [
      `<p>No.</p><p class="no">${esc(d.label)}</p>`,
      `<p>Date: ${esc(d.date)}</p>`,
      `<p>For invoice: #${d.invoiceNumber}</p>`,
      `<p>Processed by: ${esc(d.processedBy)}${d.approvedBy ? ` · Approved: ${esc(d.approvedBy)}` : ''}</p>`,
    ])}
    <div class="parties">
      <div><p class="label">CUSTOMER</p><p><strong>${esc(d.customer.name)}</strong></p><p>${esc(d.customer.phone ?? '')}</p></div>
      <div><p class="label">REASON</p><p>${esc(d.reason)}</p>${d.windowNote ? `<p>${esc(d.windowNote)}</p>` : ''}</div>
    </div>
    <table><thead><tr><th>Item returned</th><th class="num">Qty</th><th class="num">Amount</th><th class="num">GST</th><th class="num">Total</th></tr></thead><tbody>
    ${d.lines.map((l) => `<tr><td>${esc(l.description)}${l.sub ? `<div class="sub">${esc(l.sub)}</div>` : ''}</td><td class="num">${l.quantity}</td><td class="num">${n(l.amount)}</td><td class="num">${n(l.tax)}</td><td class="num">${n(l.total)}</td></tr>`).join('')}
    </tbody></table>
    ${totalsTable([
      ['Amount', $(d.subtotal)],
      ['GST reversed', $(d.taxTotal)],
      ['Total credited', $(d.total), 'grand'],
    ])}
    <p class="label" style="margin-top:14px">SETTLED</p>
    <table><tbody>${d.settled.map((s) => `<tr><td>${esc(s.label)}</td><td class="num">${$(s.amount)}</td></tr>`).join('')}</tbody></table>
    <p style="margin-top:10px">Invoice #${d.invoiceNumber} balance after this credit: <strong>${$(d.balanceNow)}</strong></p>
    <div class="sign"><div>Customer signature</div><div>Staff signature</div></div>
    <div class="foot"><p>This credit note reduces invoice #${d.invoiceNumber}. The original invoice is not changed.</p></div>`,
  );
}

// ── Purchase order (to the supplier) ──────────────────────────────────────

export interface PurchaseOrderDoc {
  label: string;
  date: string | null;
  expectedAt: string | null;
  status: string;
  orderedBy: string;
  supplier: {
    name: string;
    contactName: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
  };
  lines: { description: string; sub: string; quantity: number; unitCost: string; amount: string }[];
  subtotal: string;
  gstPct: string;
  gst: string;
  total: string;
  notes: string | null;
}

export function purchaseOrderHtml(b: Business, d: PurchaseOrderDoc): string {
  return page(
    `Purchase order ${d.label}`,
    `${header(b, 'PURCHASE ORDER', [
      `<p>No.</p><p class="no">${esc(d.label)}</p>`,
      `<p>Date: ${esc(d.date ?? '—')}</p>`,
      d.expectedAt ? `<p>Expected: ${esc(d.expectedAt)}</p>` : '',
      `<p>Ordered by: ${esc(d.orderedBy)}</p>`,
    ])}
    <div class="parties">
      <div><p class="label">SUPPLIER</p><p><strong>${esc(d.supplier.name)}</strong></p>${
        d.supplier.contactName ? `<p>Attn: ${esc(d.supplier.contactName)}</p>` : ''
      }<p>${esc(d.supplier.address ?? '')}</p><p>${esc([d.supplier.phone, d.supplier.email].filter(Boolean).join(' · '))}</p></div>
      <div><p class="label">DELIVER TO</p><p><strong>${esc(b.name)}</strong></p><p>${esc(b.address)}</p></div>
    </div>
    <table><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Unit cost</th><th class="num">Amount</th></tr></thead><tbody>
    ${d.lines.map((l) => `<tr><td>${esc(l.description)}<div class="sub">${esc(l.sub)}</div></td><td class="num">${l.quantity}</td><td class="num">${n(l.unitCost)}</td><td class="num">${n(l.amount)}</td></tr>`).join('')}
    </tbody></table>
    ${totalsTable([
      ['Subtotal', $(d.subtotal)],
      [`GST ${d.gstPct}%`, $(d.gst)],
      ['Total', $(d.total), 'grand'],
    ])}
    ${d.notes ? `<p style="margin-top:10px"><strong>Notes:</strong> ${esc(d.notes)}</p>` : ''}
    <div class="foot"><p>Please quote ${esc(d.label)} on your delivery note and bill. Prices in Canadian dollars, before GST.</p></div>`,
  );
}
