/**
 * Printed documents as HTML (US Letter, black & gold), from the approved mock-ups:
 * Invoice, Payment receipt, 80 mm cash receipt, Estimate, Quotation, Delivery note.
 * Every value is escaped: a customer name can never become HTML.
 */
import { formatMoney } from '@hcf/core';

export interface Business {
  name: string;
  address: string;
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

export function policy(b: Business): string {
  return `<div class="foot"><p><strong>Return &amp; exchange policy:</strong> ${esc(b.returnPolicy)}</p>
    <p>${esc(b.thankYou ?? `Thank you for shopping at ${b.name}.`)} Prices in Canadian dollars.</p></div>`;
}

// ── Invoice ────────────────────────────────────────────────────────────────

export interface InvoiceDoc {
  number: number;
  date: string;
  servedBy: string;
  customer: { name: string; address: string | null; phone: string | null; email: string | null };
  deliverTo: string | null;
  deliveryWhen: string | null;
  /** The delivery company or driver with phone (client request 8), when one is chosen. */
  deliveredBy?: string | null;
  lines: DocLine[];
  deliveryCharge: string;
  payments: string[];
  subtotal: string;
  taxRatePct: string;
  taxTotal: string;
  total: string;
  paid: string;
  credited: string;
  balance: string;
  cancelled: boolean;
}

export function invoiceHtml(b: Business, d: InvoiceDoc): string {
  const lines = [...d.lines];
  if (d.deliveryCharge !== '0.00')
    lines.push({
      description: 'Delivery charge',
      sub: d.deliveryWhen ? `Scheduled ${d.deliveryWhen}` : 'Taxable',
      quantity: 1,
      unitPrice: d.deliveryCharge,
      discount: null,
      amount: d.deliveryCharge,
    });
  return page(
    `Invoice ${d.number}`,
    `${header(b, 'INVOICE', [
      `<p>Invoice No.</p><p class="no">${d.number}</p>`,
      `<p>Invoice date: ${esc(d.date)}</p>`,
      `<p>Served by: ${esc(d.servedBy)}</p>`,
    ])}
    ${d.cancelled ? '<div class="notice"><strong>CANCELLED</strong> — this invoice was cancelled by a credit note.</div>' : ''}
    <div class="parties">
      <div><p class="label">BILL TO</p><p><strong>${esc(d.customer.name)}</strong></p>
        ${d.customer.address ? `<p>${esc(d.customer.address)}</p>` : ''}
        <p>${esc([d.customer.phone, d.customer.email].filter(Boolean).join(' · '))}</p></div>
      <div><p class="label">DELIVER TO</p><p>${esc(d.deliverTo ?? 'Customer pickup')}</p>
        ${d.deliveryWhen ? `<p>Delivery: ${esc(d.deliveryWhen)}</p>` : ''}${d.deliveredBy ? `<p>Delivered by: ${esc(d.deliveredBy)}</p>` : ''}</div>
    </div>
    ${linesTable(lines)}
    <div style="display:flex;gap:24px;align-items:flex-start">
      <div style="flex:1;margin-top:10px">${
        d.payments.length
          ? `<p class="label">PAYMENTS</p>${d.payments.map((p) => `<p style="margin:2px 0">${esc(p)}</p>`).join('')}`
          : ''
      }</div>
      ${totalsTable([
        ['Subtotal', n(d.subtotal)],
        [`GST ${d.taxRatePct}%`, n(d.taxTotal)],
        ['Total (CAD)', n(d.total), 'grand'],
        ['Paid', n(d.paid)],
        ...(d.credited !== '0.00' ? ([['Credited', n(d.credited)]] as [string, string][]) : []),
        ['Balance due', $(d.balance), 'bal'],
      ])}
    </div>
    ${policy(b)}`,
  );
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
  lines: { description: string; quantity: number; unitPrice: string; amount: string }[];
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
    ${d.lines.map((l) => `<div>${esc(l.description)}</div>${row(`${l.quantity} x ${n(l.unitPrice)}`, n(l.amount))}`).join('')}
    <hr>${d.discount !== '0.00' ? row('Discount', `-${n(d.discount)}`) : ''}${d.deliveryCharge !== '0.00' ? row('Delivery', n(d.deliveryCharge)) : ''}
    ${row('Subtotal', n(d.subtotal))}${row(`GST ${d.taxRatePct}%`, n(d.taxTotal))}${row('TOTAL', n(d.total), true)}
    ${
      d.cash
        ? `${d.cash.rounding !== '0.00' ? row('Cash rounding', d.cash.rounding.startsWith('-') ? d.cash.rounding : `+${d.cash.rounding}`) : ''}${row('TOTAL CASH', $(d.cash.due), true)}${row('Cash tendered', n(d.cash.tendered))}${row('Change', n(d.cash.change))}`
        : `${row('Paid', n(d.paid))}${row('Balance', n(d.balance), true)}`
    }
    <hr><div class="c">${esc(b.returnPolicy)}<br>${esc(b.thankYou ?? 'Thank you for shopping with us!')}</div>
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
    <div class="foot"><p>Estimate — the price may change. A quotation gives a fixed price.</p></div>`,
  );
}

// ── Quotation ────────────────────────────────────────────────────────────────

export interface QuotationDoc {
  /** ESTIMATE (client 2026-12-11, E-…) or an older QUOTATION (Q-…). */
  kind: 'ESTIMATE' | 'QUOTATION';
  number: number;
  date: string;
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
    <p style="margin-top:16px">I accept this estimate at the prices above.</p>
    <div class="sign"><div>Customer signature</div><div>Print name</div><div>Date</div></div>
    <div class="foot"><p>Estimate ${label} — fixed price until ${esc(q.validUntil)}. Not an invoice.</p></div>`,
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
