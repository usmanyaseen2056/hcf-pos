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
  /** Under the logo on invoices and estimates (client 2026-12-27). */
  tagline?: string | null;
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

// ── Invoice and estimate (client 2026-12-27: the client's sample layout) ──────

/** One row of the items table: Item# | Qty | Description | Unit Price | Total. */
export interface ItemRow {
  /** The SKU ("MIL-3-GRY"); empty for a set or a service. */
  code: string;
  quantity: number;
  /** Product name + colour (+ size); printed in capitals. */
  description: string;
  /** A set's pieces and the line's note, printed small under the description. */
  pieces: string[];
  unitPrice: string;
  /** Quantity × unit price, before any discount (the discount has its own line in the totals). */
  total: string;
}

/** The Bill to / Deliver to box. */
export interface Party {
  name: string;
  addressLines: string[];
  phone: string | null;
}

export interface InvoiceDoc {
  number: number;
  /** Long dates: "November 8, 2026". */
  date: string;
  /** "December 22, 2026", "Pickup" or "To be scheduled" (client 2026-12-20). */
  deliveryDate: string;
  /** "January 7, 2027", or null when due on receipt (then not printed). */
  paymentDue?: string | null;
  /** Made from an estimate (client 2026-12-12): "E-18". */
  fromEstimate?: string | null;
  /** Made by "Edit order" (client 2026-12-29): "Invoice #184 (credit note CN-15)". */
  orderChange?: string | null;
  /** Pieces of this invoice changed by an edit: "Order changed on …: credit note CN-15, new invoice #210". */
  changed?: string[];
  /** The delivery company or driver with phone (client 2026-12-12), under the delivery date. */
  deliveredBy?: string | null;
  /** "Note on invoice", typed at checkout (client 2026-12-20): the Special Note box; null = none. */
  note?: string | null;
  customer: Party;
  lines: ItemRow[];
  /** Items before discounts. */
  itemsTotal: string;
  discountTotal: string;
  deliveryCharge: string;
  taxRatePct: string;
  taxTotal: string;
  total: string;
  /** "Payment on November 8, 2026 using card" → amount; a cash payment's rounding under it. */
  payments: { label: string; amount: string; cashRounding?: string }[];
  /** "Credit note CN-12 on November 9, 2026" → amount (shown as minus). */
  credits: { label: string; amount: string }[];
  /** Money given back to the customer after a return (shown as plus), "0.00" if none. */
  refunded: string;
  amountDue: string;
  cancelled: boolean;
  /** §25 (client 2026-12-30): "December 30, 2026 (revision 2)" under the number; null = as issued. */
  revised?: string | null;
  /** An old version printed again: "replaced by revision 2 on December 30, 2026". */
  superseded?: string | null;
}

const SHEET_STYLE = `
  body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 10.5px; }
  .sh { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding-bottom: 10px; border-bottom: 2px solid #111; }
  .sh .left img { max-width: 210px; max-height: 88px; object-fit: contain; display: block; }
  .sh .left .shop { font-size: 20px; font-weight: bold; margin: 0; }
  .sh .tagline { margin: 4px 0 0; font-style: italic; color: #444; font-size: 10.5px; }
  .sh .right { text-align: right; line-height: 1.4; }
  .sh h1 { font-size: 30px; font-weight: bold; letter-spacing: 0.04em; margin: 0 0 4px; }
  .sh .right p { margin: 0; }
  .sh .right .bn { font-weight: bold; font-size: 12px; }
  .mid { display: flex; justify-content: space-between; gap: 20px; margin: 12px 0 10px; }
  .mid .lc { width: 52%; }
  .boxed { border: 1px solid #111; padding: 6px 9px; line-height: 1.4; }
  .boxed p { margin: 0; }
  .boxed .k { font-weight: bold; font-size: 9.5px; letter-spacing: 0.06em; margin-bottom: 2px; }
  .snote { margin-top: 8px; }
  .mid .rc { width: 44%; }
  .mid table { width: 100%; border-collapse: collapse; margin: 0; }
  .mid td { border: 0; padding: 2px 0; }
  .mid td.k { font-weight: bold; text-align: right; padding-right: 10px; white-space: nowrap; }
  .mid td.v { text-align: right; white-space: nowrap; width: 1%; }
  .duebox { margin-top: 8px; background: #e6e6e6; padding: 8px 10px; display: flex; justify-content: space-between; font-weight: bold; font-size: 12px; }
  table.grid { width: 100%; border-collapse: collapse; margin-top: 4px; }
  table.grid th { background: #e6e6e6; color: #111; font-size: 10px; text-transform: none; letter-spacing: 0; font-weight: bold; border: 1px solid #111; padding: 4px 6px; text-align: left; }
  table.grid td { border: 1px solid #111; padding: 4px 6px; vertical-align: top; }
  table.grid tr { page-break-inside: avoid; break-inside: avoid; }
  table.grid .num, table.grid th.num { text-align: right; white-space: nowrap; }
  table.grid .qty, table.grid th.qty { text-align: center; }
  table.grid .code { white-space: nowrap; }
  table.grid .desc { text-transform: uppercase; }
  .pcs { font-size: 9px; color: #444; margin-top: 1px; text-transform: none; }
  .tot { margin: 8px 0 0 auto; width: 58%; border-collapse: collapse; break-inside: avoid; page-break-inside: avoid; }
  .tot td { border: 0; padding: 2px 0 2px 8px; text-align: right; }
  .tot td.v { width: 105px; white-space: nowrap; }
  .tot tr.grand td { font-weight: bold; font-size: 13px; padding-top: 4px; }
  .tot tr.rule td { border-top: 2px solid #bbb; padding-top: 4px; }
  .tot tr.due td { font-weight: bold; font-size: 12px; }
  .sheet-end { margin-top: 14px; break-inside: avoid; page-break-inside: avoid; }
  .sheet-end .signline { display: flex; align-items: flex-end; gap: 6px; width: 55%; margin: 22px 0 14px; font-size: 11px; }
  .sheet-end .signline .blank { flex: 1; border-bottom: 1px solid #111; height: 1.2em; }
  .sheet-end h3 { font-size: 10.5px; margin: 0 0 3px; }
  .sheet-end .tc { margin: 0; font-size: 8.5px; line-height: 1.35; color: #333; white-space: pre-line; }
  .sheet-end .closing { border-top: 1px solid #111; margin-top: 8px; padding-top: 6px; text-align: center; font-weight: bold; font-size: 11px; letter-spacing: 0.04em; }
`;

interface SheetDoc {
  htmlTitle: string;
  title: 'INVOICE' | 'ESTIMATE';
  party: Party;
  note: string | null;
  meta: [string, string][];
  /** The grey box under the numbers: "Amount Due (CAD)" → "$1,446.90". */
  dueBox: [string, string];
  items: ItemRow[];
  totals: { label: string; value: string; cls?: string }[];
  notice?: string | null;
}

/** The terms: Settings' first line (followed by an empty line) is the heading, if there is one. */
function termsParts(b: Business): { heading: string; text: string } {
  const text = b.returnPolicy.replace(/\r\n/g, '\n').trim();
  const [, heading, rest] = /^([^\n]+)\n[ \t]*\n([\s\S]+)$/.exec(text) ?? [];
  return { heading: heading?.trim() || 'Terms and Conditions', text: (rest ?? text).trim() };
}

/**
 * The client's invoice / estimate sheet. The end (signature, terms, closing line) is one block that
 * is never split; PdfService puts it at the bottom of the last page (id "page-end").
 */
function sheetHtml(b: Business, d: SheetDoc): string {
  const contact = [b.phone, b.email].filter(Boolean).join(' | ');
  const address = [b.addressLine ?? b.address, b.cityLine].filter(Boolean).join(', ');
  const terms = termsParts(b);
  const closing = (b.thankYou?.trim() || 'Thanks for shopping with us').toUpperCase();
  const row = (t: { label: string; value: string; cls?: string }) =>
    `<tr class="${t.cls ?? ''}"><td>${esc(t.label)}:</td><td class="v">${esc(t.value)}</td></tr>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(d.htmlTitle)}</title><style>${STYLE}${SHEET_STYLE}</style></head><body>
    <div class="sh">
      <div class="left">
        ${b.logoDataUrl ? `<img src="${b.logoDataUrl}" alt="">` : `<p class="shop">${esc(b.name)}</p>`}
        ${b.tagline?.trim() ? `<p class="tagline">${esc(b.tagline.trim())}</p>` : ''}
      </div>
      <div class="right">
        <h1>${d.title}</h1>
        <p class="bn">${esc(b.name)}</p>
        <p>${esc(address)}</p>
        ${contact ? `<p>${esc(contact)}</p>` : ''}
        ${b.website ? `<p>${esc(b.website)}</p>` : ''}
      </div>
    </div>
    ${d.notice ? `<div class="notice">${d.notice}</div>` : ''}
    <div class="mid">
      <div class="lc">
        <div class="boxed">
          <p class="k">BILL TO / DELIVER TO</p>
          <p><strong>${esc(d.party.name)}</strong></p>
          ${d.party.addressLines.map((l) => `<p>${esc(l)}</p>`).join('')}
          ${d.party.phone ? `<p>${esc(d.party.phone)}</p>` : ''}
        </div>
        ${d.note?.trim() ? `<div class="boxed snote"><strong>Special Note:</strong> ${esc(d.note.trim())}</div>` : ''}
      </div>
      <div class="rc">
        <table><tbody>${d.meta.map(([k, v]) => `<tr><td class="k">${esc(k)}:</td><td class="v">${esc(v)}</td></tr>`).join('')}</tbody></table>
        <div class="duebox"><span>${esc(d.dueBox[0])}:</span><span>${esc(d.dueBox[1])}</span></div>
      </div>
    </div>
    <table class="grid"><thead><tr><th style="width:16%">Item#</th><th class="qty" style="width:7%">Qty</th><th>Description</th><th class="num" style="width:14%">Unit Price</th><th class="num" style="width:14%">Total</th></tr></thead><tbody>${d.items
      .map(
        (l) =>
          `<tr><td class="code">${esc(l.code)}</td><td class="qty">${l.quantity}</td><td class="desc">${esc(l.description.toUpperCase())}${
            l.pieces.length ? `<div class="pcs">${l.pieces.map(esc).join('<br>')}</div>` : ''
          }</td><td class="num">${$(l.unitPrice)}</td><td class="num">${$(l.total)}</td></tr>`,
      )
      .join('')}</tbody></table>
    <table class="tot"><tbody>${d.totals.map(row).join('')}</tbody></table>
    <div id="page-end" class="sheet-end">
      <div class="signline">Signature: <span class="blank"></span></div>
      <h3>${esc(terms.heading)}</h3>
      <p class="tc">${esc(terms.text)}</p>
      <p class="closing">${esc(closing)}</p>
    </div>
  </body></html>`;
}

/** "GST 5% (81234 5678 RT0001)". */
const gstLabel = (b: Business, pct: string) =>
  `GST ${pct}%${b.gstNumber ? ` (${b.gstNumber})` : ''}`;

/** Sub Total, Discount, GST, Delivery, Total (bold). */
function sheetTotals(
  b: Business,
  t: {
    itemsTotal: string;
    discountTotal: string;
    taxRatePct: string;
    taxTotal: string;
    deliveryCharge: string;
    total: string;
  },
) {
  return [
    { label: 'Sub Total', value: $(t.itemsTotal) },
    { label: 'Discount', value: t.discountTotal === '0.00' ? $('0.00') : `−${$(t.discountTotal)}` },
    { label: gstLabel(b, t.taxRatePct), value: $(t.taxTotal) },
    { label: 'Delivery', value: $(t.deliveryCharge) },
    { label: 'Total', value: $(t.total), cls: 'grand' },
  ];
}

export function invoiceHtml(b: Business, d: InvoiceDoc): string {
  const signed = (v: string) => (v.startsWith('-') ? `−${$(v.slice(1))}` : `+${$(v)}`);
  return sheetHtml(b, {
    htmlTitle: `Invoice ${d.number}`,
    title: 'INVOICE',
    party: d.customer,
    note: d.note ?? null,
    meta: [
      ['Invoice Number', String(d.number)],
      ...(d.revised ? ([['Revised', d.revised]] as [string, string][]) : []),
      ...(d.fromEstimate ? ([['From Estimate', d.fromEstimate]] as [string, string][]) : []),
      ...(d.orderChange ? ([['Order Change For', d.orderChange]] as [string, string][]) : []),
      ['Invoice Date', d.date],
      ...(d.paymentDue ? ([['Payment Due', d.paymentDue]] as [string, string][]) : []),
      ['Delivery Date', d.deliveryDate],
      ...(d.deliveredBy ? ([['Delivered By', d.deliveredBy]] as [string, string][]) : []),
    ],
    dueBox: ['Amount Due (CAD)', $(d.amountDue)],
    items: d.lines,
    totals: [
      ...sheetTotals(b, d),
      ...d.payments.flatMap((p) => [
        { label: p.label, value: $(p.amount) },
        ...(p.cashRounding && p.cashRounding !== '0.00'
          ? [{ label: 'Cash rounding', value: signed(p.cashRounding) }]
          : []),
      ]),
      ...d.credits.map((c) => ({ label: c.label, value: `−${$(c.amount)}` })),
      ...(d.refunded !== '0.00'
        ? [{ label: 'Refunded to the customer', value: $(d.refunded) }]
        : []),
      { label: 'Amount Due (CAD)', value: $(d.amountDue), cls: 'rule due' },
    ],
    notice: d.superseded
      ? `<strong>SUPERSEDED</strong> — ${esc(d.superseded)}. This is an earlier version of the invoice.`
      : d.cancelled
        ? '<strong>CANCELLED</strong> — this invoice was cancelled by a credit note.'
        : d.changed?.length
          ? d.changed.map((c) => esc(c)).join('<br>')
          : null,
  });
}

// ── Payment receipt (Letter) ─────────────────────────────────────────────────

export interface ReceiptDoc {
  receipt: string;
  dateTime: string;
  date: string;
  receivedBy: string;
  customer: { name: string; phone: string | null };
  invoiceNumber: number | null;
  /** One payment for several invoices of an edited order, collected on its delivery (§24). */
  invoiceNumbers?: number[];
  /** One row per method: a split payment lists every one (client 2026-12-11); per invoice (§24). */
  rows: {
    receipt: string;
    method: string;
    reference: string | null;
    amount: string;
    invoiceNumber?: number;
    balanceAfter?: string;
  }[];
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
  /** An edited order (owner 2026-12-30): every invoice of it still owing, and the total. */
  orderDue?: { lines: { invoiceNumber: number; due: string }[]; total: string };
}

/** "Still due on this order": a line per invoice still owing, then the total. */
function orderDueBox(r: ReceiptDoc): string {
  if (!r.orderDue) return '';
  const owing = r.orderDue.lines.filter((l) => l.due !== '0.00');
  return `<div class="order-due" style="margin-top:14px">
    <p class="label">STILL DUE ON THIS ORDER</p>
    ${owing.map((l) => `<p>Invoice #${l.invoiceNumber}: ${$(l.due)}</p>`).join('')}
    <p><strong>Total still due on this order: ${$(r.orderDue.total)}</strong></p>
  </div>`;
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
      <div><p class="label">FOR</p><p>${r.invoiceNumbers?.length ? `Invoices ${r.invoiceNumbers.map((n) => `#${n}`).join(', ')}` : r.invoiceNumber ? `Invoice #${r.invoiceNumber}` : '—'}</p></div>
    </div>
    ${r.invoiceNumbers?.length ? receiptByInvoice(r) : receiptByMethod(r)}`,
  );
}

/** §24: one payment split across the invoices of an order, oldest first. */
function receiptByInvoice(r: ReceiptDoc): string {
  return `<table><thead><tr><th>Invoice</th><th>Method</th><th>Reference</th><th class="num">Paid now</th><th class="num">Balance still due</th></tr></thead>
      <tbody>${r.rows
        .map(
          (x) =>
            `<tr><td>#${x.invoiceNumber ?? ''} (${esc(x.receipt)})</td><td>${esc(x.method)}</td><td>${esc(x.reference ?? '—')}</td><td class="num">${$(x.amount)}</td><td class="num">${$(x.balanceAfter ?? '0.00')}</td></tr>`,
        )
        .join('')}</tbody></table>
    ${totalsTable([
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
    ${orderDueBox(r)}
    <div class="foot"><p>Thank you. Please keep this receipt with your invoices.</p></div>`;
}

function receiptByMethod(r: ReceiptDoc): string {
  return `<table><thead><tr><th>Date</th><th>Method</th><th>Reference</th><th class="num">Amount</th></tr></thead>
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
    ${orderDueBox(r)}
    <div class="foot"><p>Thank you. Please keep this receipt with your invoice.</p></div>`;
}

// ── Refund receipt: money back on an Edit order revision (client 2026-12-30, §25) ─────

export interface RefundReceiptDoc {
  invoiceNumber: number;
  revisionNo: number;
  dateTime: string;
  processedBy: string;
  approvedBy: string;
  customer: { name: string; phone: string | null };
  changes: string[];
  totalBefore: string;
  totalAfter: string;
  paid: string;
  back: string;
  rows: { method: string; reference: string | null; amount: string; cashRounding: string }[];
}

export function refundReceiptHtml(b: Business, d: RefundReceiptDoc): string {
  return page(
    `Refund — invoice #${d.invoiceNumber}`,
    `${header(b, 'REFUND RECEIPT', [
      `<p>Invoice</p><p class="no">#${d.invoiceNumber}</p>`,
      `<p>Date: ${esc(d.dateTime)}</p>`,
      `<p>Order changed — revision ${d.revisionNo}</p>`,
      `<p>Processed by: ${esc(d.processedBy)} · Approved: ${esc(d.approvedBy)}</p>`,
    ])}
    <div class="parties">
      <div><p class="label">REFUNDED TO</p><p><strong>${esc(d.customer.name)}</strong></p><p>${esc(d.customer.phone ?? '')}</p></div>
      <div><p class="label">WHAT CHANGED</p>${d.changes.map((c) => `<p>${esc(c)}</p>`).join('')}</div>
    </div>
    <table><thead><tr><th>Refunded by</th><th>Reference</th><th class="num">Amount</th></tr></thead>
      <tbody>${d.rows
        .map(
          (x) =>
            `<tr><td>${esc(x.method)}${x.cashRounding !== '0.00' ? ` (cash rounding ${x.cashRounding.startsWith('-') ? x.cashRounding : `+${x.cashRounding}`})` : ''}</td><td>${esc(x.reference ?? '—')}</td><td class="num">${$(x.amount)}</td></tr>`,
        )
        .join('')}</tbody></table>
    ${totalsTable([
      ['Invoice total before', $(d.totalBefore)],
      ['Invoice total now', $(d.totalAfter)],
      ['Paid', $(d.paid)],
      ['Back to the customer', $(d.back), 'grand'],
    ])}
    <div class="sign"><div>Customer signature</div><div>Staff signature</div></div>
    <div class="foot"><p>Invoice #${d.invoiceNumber} keeps its number; the earlier version is kept.</p></div>`,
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
  /** The estimate sheet (client 2026-12-27): the Bill to box, the items table and the totals. */
  sheet: { party: Party; items: ItemRow[]; itemsTotal: string; discountTotal: string };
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
  if (q.kind === 'ESTIMATE') return estimateSheetHtml(b, q);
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
 * The Estimate (client 2026-12-27): the invoice's layout with "ESTIMATE", the valid-until date and
 * the estimate total in the grey box; no payments.
 */
function estimateSheetHtml(b: Business, q: QuotationDoc): string {
  const label = `E-${q.number}`;
  const { sheet } = q;
  return sheetHtml(b, {
    htmlTitle: `Estimate ${label}`,
    title: 'ESTIMATE',
    party: sheet.party,
    note: null,
    meta: [
      ['Estimate Number', label],
      ['Estimate Date', q.date],
      ...(q.revised ? ([['Revised', q.revised]] as [string, string][]) : []),
      ['Valid Until', q.validUntil],
    ],
    dueBox: ['Estimate Total (CAD)', $(q.total)],
    items: sheet.items,
    totals: sheetTotals(b, {
      itemsTotal: sheet.itemsTotal,
      discountTotal: sheet.discountTotal,
      taxRatePct: q.taxRatePct,
      taxTotal: q.taxTotal,
      deliveryCharge: q.deliveryCharge,
      total: q.total,
    }),
  });
}

// ── Delivery note (no prices) ────────────────────────────────────────────────

export interface DeliveryNoteDoc {
  label: string;
  pickup: boolean;
  when: string;
  invoiceNumber: number;
  /** Other invoices of the same edited order with pieces on this note (owner 2026-12-29). */
  alsoInvoices?: number[];
  customer: { name: string; phone: string | null };
  address: string | null;
  instructions: string | null;
  items: { name: string; code: string; quantity: number }[];
  /** Still owed on every invoice with pieces on this note. */
  balance: string;
  deliveredBy: string | null;
}

export function deliveryNoteHtml(b: Business, d: DeliveryNoteDoc): string {
  return page(
    `Delivery note ${d.label}`,
    `${header(b, d.pickup ? 'PICKUP NOTE' : 'DELIVERY NOTE', [
      `<p>No.</p><p class="no">${esc(d.label)}</p>`,
      `<p>${d.pickup ? 'Pickup' : 'Delivery'} date: ${esc(d.when)}</p>`,
      d.alsoInvoices?.length
        ? `<p>Invoices: ${[d.invoiceNumber, ...d.alsoInvoices].map((n) => `#${n}`).join(', ')}</p>`
        : `<p>Invoice: #${d.invoiceNumber}</p>`,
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
