/**
 * One description of a report → the PDF (US Letter, black & gold) and the Excel file. The screens,
 * the printed PDF, the Excel file and the files uploaded to the Owner's Google Drive (Phase 10) all
 * show the same numbers, and Print / PDF / Excel always contain the whole report.
 */
import { formatMoney } from '@hcf/core';
import ExcelJS from 'exceljs';
import { esc, header, page, type Business } from '../sales/documents/templates.js';

/** A cell: text, a whole number, or money ({ money: "1234.56" }). */
export type Cell = string | number | { money: string } | null;

export interface Column {
  label: string;
  /** Numbers and money are right-aligned (heading too). */
  num?: boolean;
}

export interface Section {
  title: string;
  note?: string;
  columns: Column[];
  rows: Cell[][];
  /** A bold last row ("Total"). */
  total?: Cell[];
}

export interface ReportDoc {
  title: string;
  /** "November 16 – 22, 2026" */
  period: string;
  /** "Made 2026-12-03 14:00 by Owner" — when and by whom (or "automatically"). */
  made: string;
  /** Shown in the footer: "Owner only — contains profit information." */
  ownerOnly?: boolean;
  kpis: { label: string; value: Cell; note?: string }[];
  sections: Section[];
  notes?: string[];
}

const money = (v: string) => formatMoney(v);

function text(c: Cell): string {
  if (c === null) return '—';
  if (typeof c === 'object') return money(c.money);
  return String(c);
}

const REPORT_STYLE = `<style>
  .kpis { display: flex; gap: 10px; margin: 14px 0 6px; }
  .kpi { flex: 1; border: 1px solid #e6dfcf; border-top: 3px solid #c9a55c; padding: 8px 10px; }
  .kpi .l { font-size: 9px; letter-spacing: 0.08em; text-transform: uppercase; color: #8a6d2b; font-weight: bold; }
  .kpi .v { font-size: 16px; font-weight: bold; margin-top: 3px; }
  .kpi .n { font-size: 9.5px; color: #666; margin-top: 2px; }
  h3 { font-family: Georgia, serif; font-size: 13px; margin: 16px 0 0; }
  .note { color: #666; font-size: 10px; margin: 2px 0 0; }
  tr.total td { font-weight: bold; border-top: 2px solid #141414; }
  .foot p { margin: 2px 0; }
</style>`;

export function reportHtml(b: Business, r: ReportDoc): string {
  const kpis = r.kpis.length
    ? `<div class="kpis">${r.kpis
        .map(
          (k) =>
            `<div class="kpi"><div class="l">${esc(k.label)}</div><div class="v">${esc(text(k.value))}</div>${
              k.note ? `<div class="n">${esc(k.note)}</div>` : ''
            }</div>`,
        )
        .join('')}</div>`
    : '';
  const cell = (c: Cell, col: Column | undefined) =>
    `<td class="${col?.num ? 'num' : ''}">${esc(text(c))}</td>`;
  const sections = r.sections
    .map(
      (s) =>
        `<h3>${esc(s.title)}</h3>${s.note ? `<p class="note">${esc(s.note)}</p>` : ''}<table><thead><tr>${s.columns
          .map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`)
          .join('')}</tr></thead><tbody>${
          s.rows.length
            ? s.rows
                .map((row) => `<tr>${row.map((c, i) => cell(c, s.columns[i])).join('')}</tr>`)
                .join('')
            : `<tr><td colspan="${s.columns.length}" class="sub">Nothing in this period.</td></tr>`
        }${
          s.total
            ? `<tr class="total">${s.total.map((c, i) => cell(c, s.columns[i])).join('')}</tr>`
            : ''
        }</tbody></table>`,
    )
    .join('');
  const notes = [
    ...(r.notes ?? []),
    ...(r.ownerOnly ? ['Owner only — contains profit information.'] : []),
    'All amounts in CAD.',
  ];
  return page(
    `${r.title} — ${r.period}`,
    `${REPORT_STYLE}${header(b, r.title.toUpperCase(), [
      `<p class="no">${esc(r.period)}</p>`,
      `<p>${esc(r.made)}</p>`,
    ])}${kpis}${sections}<div class="foot">${notes.map((x) => `<p>${esc(x)}</p>`).join('')}</div>`,
  );
}

/** The same report as an Excel workbook: one sheet, sections one under the other. */
export async function reportExcel(r: ReportDoc): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Home Comfort POS';
  const sheet = wb.addWorksheet(r.title.slice(0, 31).replace(/[\\/?*[\]:]/g, '-'));
  sheet.addRow([r.title]).font = { bold: true, size: 14 };
  sheet.addRow([r.period]);
  sheet.addRow([r.made]);
  const put = (cells: Cell[], bold = false) => {
    // Excel keeps numbers as its own floating point; amounts are only shown there, never added up here.
    const row = sheet.addRow(
      cells.map((c) => (c === null ? '' : typeof c === 'object' ? Number(c.money) : c)),
    );
    cells.forEach((c, i) => {
      if (c !== null && typeof c === 'object') row.getCell(i + 1).numFmt = '$#,##0.00;-$#,##0.00';
    });
    if (bold) row.font = { bold: true };
  };
  if (r.kpis.length) {
    sheet.addRow([]);
    for (const k of r.kpis) put([k.label, k.value, k.note ?? null]);
  }
  for (const s of r.sections) {
    sheet.addRow([]);
    sheet.addRow([s.title]).font = { bold: true, size: 12 };
    if (s.note) sheet.addRow([s.note]);
    const head = sheet.addRow(s.columns.map((c) => c.label));
    head.font = { bold: true };
    s.columns.forEach((c, i) => {
      if (c.num) head.getCell(i + 1).alignment = { horizontal: 'right' };
    });
    for (const row of s.rows) put(row);
    if (s.total) put(s.total, true);
  }
  for (const note of [
    ...(r.notes ?? []),
    ...(r.ownerOnly ? ['Owner only — contains profit information.'] : []),
  ]) {
    sheet.addRow([]);
    sheet.addRow([note]);
  }
  sheet.columns.forEach((col, i) => (col.width = i === 0 ? 34 : 18));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const m = (v: string): Cell => ({ money: v });
