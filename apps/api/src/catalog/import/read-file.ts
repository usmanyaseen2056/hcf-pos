/**
 * Read an uploaded products file (.xlsx or .csv). The file is UNTRUSTED:
 *  - at most 5 MB, at most 5,000 product rows;
 *  - .xlsx is a zip: before Excel parsing, the zip directory is checked (no encryption, no zip64,
 *    at most 200 parts and 60 MB unpacked — this stops "zip bombs"), and every XML part is unpacked
 *    with a size cap and refused if it declares a DOCTYPE or ENTITY (stops "billion laughs");
 *  - only cell values are read: formulas are never run (their last saved result is used), links,
 *    pictures and macros are ignored; every value becomes plain text of at most 500 characters.
 */
import { columnDay } from '@hcf/core';
import { inflateRawSync } from 'node:zlib';
import { HttpStatus } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { AppError } from '../../common/app-error.js';
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  PRODUCT_COLUMNS,
  PRODUCT_SHEET,
  SET_COLUMNS,
  SET_SHEET,
  type Column,
} from './template.js';

const MAX_PARTS = 200;
const MAX_UNPACKED_BYTES = 60 * 1024 * 1024;
const MAX_CELL_CHARS = 500;

export interface SheetData {
  name: string;
  /** Column key → index in `cells`; columns the file lacks are missing here. */
  columns: Map<string, number>;
  rows: { row: number; cells: string[] }[];
}

export interface ImportFile {
  products: SheetData;
  /** The "Sets" sheet (sets built from products), if the file has it. */
  sets: SheetData | null;
  /** Harmless remarks, e.g. a column the import does not use. */
  notes: string[];
}

export const refuseFile = (message: string) =>
  new AppError('IMPORT_FILE_REFUSED', message, HttpStatus.BAD_REQUEST);

export async function readImportFile(fileName: string, bytes: Buffer): Promise<ImportFile> {
  if (bytes.length === 0) throw refuseFile('The file is empty.');
  if (bytes.length > MAX_IMPORT_BYTES) throw refuseFile('The file must be 5 MB or smaller.');
  const isZip = bytes.readUInt32LE(0) === 0x04034b50;
  if (isZip) return readXlsx(bytes);
  if (/\.csv$/i.test(fileName)) return readCsv(bytes);
  if (/\.xls$/i.test(fileName)) {
    throw refuseFile('Old .xls files are not accepted. In Excel choose File → Save As → .xlsx.');
  }
  throw refuseFile(
    'Please upload the products template as .xlsx (or a .csv of its Products sheet).',
  );
}

// ── .xlsx ────────────────────────────────────────────────────────────────

/** Check the zip before any Excel code unpacks it. */
export function inspectZip(bytes: Buffer): void {
  const broken = () => refuseFile('This file is damaged or is not an Excel .xlsx file.');
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i -= 1) {
    if (bytes.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw broken();
  const entries = bytes.readUInt16LE(eocd + 10);
  const dirSize = bytes.readUInt32LE(eocd + 12);
  const dirOffset = bytes.readUInt32LE(eocd + 16);
  if (entries === 0xffff || dirOffset === 0xffffffff || dirSize === 0xffffffff) throw broken();
  if (entries > MAX_PARTS) throw refuseFile('This file has too many parts for a products list.');
  if (dirOffset + dirSize > bytes.length) throw broken();

  let p = dirOffset;
  let unpacked = 0;
  for (let n = 0; n < entries; n += 1) {
    if (p + 46 > bytes.length || bytes.readUInt32LE(p) !== 0x02014b50) throw broken();
    const flags = bytes.readUInt16LE(p + 8);
    const method = bytes.readUInt16LE(p + 10);
    const packedSize = bytes.readUInt32LE(p + 20);
    const size = bytes.readUInt32LE(p + 24);
    const nameLength = bytes.readUInt16LE(p + 28);
    const extraLength = bytes.readUInt16LE(p + 30);
    const commentLength = bytes.readUInt16LE(p + 32);
    const localOffset = bytes.readUInt32LE(p + 42);
    const name = bytes.toString('utf8', p + 46, p + 46 + nameLength);
    p += 46 + nameLength + extraLength + commentLength;

    if (flags & 0x1)
      throw refuseFile(
        'Password-protected files cannot be imported. Remove the password and save again.',
      );
    if (method !== 0 && method !== 8) throw broken();
    unpacked += size;
    if (unpacked > MAX_UNPACKED_BYTES)
      throw refuseFile('This file is far too large inside for a products list.');
    if (!/\.(xml|rels|vml)$/i.test(name)) continue;

    if (localOffset + 30 > bytes.length || bytes.readUInt32LE(localOffset) !== 0x04034b50)
      throw broken();
    const start =
      localOffset +
      30 +
      bytes.readUInt16LE(localOffset + 26) +
      bytes.readUInt16LE(localOffset + 28);
    if (start + packedSize > bytes.length) throw broken();
    const packed = bytes.subarray(start, start + packedSize);
    let xml: Buffer;
    try {
      xml = method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: Math.max(size, 1) });
    } catch {
      throw broken();
    }
    if (/<!DOCTYPE|<!ENTITY/i.test(xml.toString('latin1'))) {
      throw refuseFile(
        'This file contains settings that are not allowed (DOCTYPE). Save it again as a normal .xlsx.',
      );
    }
  }
}

async function readXlsx(bytes: Buffer): Promise<ImportFile> {
  inspectZip(bytes);
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    throw refuseFile('This file could not be opened as an Excel .xlsx file.');
  }
  const products = wb.getWorksheet(PRODUCT_SHEET);
  if (!products) {
    throw refuseFile(`The file has no "${PRODUCT_SHEET}" sheet. Please use the products template.`);
  }
  const notes: string[] = [];
  const result: ImportFile = {
    products: readSheet(products, PRODUCT_COLUMNS, notes),
    sets: null,
    notes,
  };
  if (wb.getWorksheet('Set sizes')) throw oldTemplate();
  const sets = wb.getWorksheet(SET_SHEET);
  if (sets) result.sets = readSheet(sets, SET_COLUMNS, notes);
  return result;
}

function readSheet(
  sheet: ExcelJS.Worksheet,
  columns: readonly Column[],
  notes: string[],
): SheetData {
  if (sheet.rowCount > MAX_IMPORT_ROWS + 1 + 1000) {
    throw refuseFile(
      `The "${sheet.name}" sheet has too many rows (at most ${MAX_IMPORT_ROWS.toLocaleString('en-CA')}).`,
    );
  }
  const header: string[] = [];
  sheet.getRow(1).eachCell({ includeEmpty: true }, (cell, col) => {
    header[col - 1] = cellText(cell.value);
  });
  const rows: SheetData['rows'] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const cells: string[] = [];
    for (let c = 1; c <= header.length; c += 1) cells.push(cellText(row.getCell(c).value));
    if (cells.some((v) => v !== '')) rows.push({ row: rowNumber, cells });
  });
  return matchColumns(sheet.name, header, rows, columns, notes);
}

/** A cell as plain text. Formulas: their last saved result only (never calculated here). */
export function cellText(value: ExcelJS.CellValue): string {
  let text: string;
  if (value === null || value === undefined) text = '';
  else if (typeof value === 'string') text = value;
  else if (typeof value === 'number') text = Number.isFinite(value) ? String(value) : '';
  else if (typeof value === 'boolean') text = value ? 'Yes' : 'No';
  else if (value instanceof Date) text = columnDay(value);
  else if ('richText' in value) text = value.richText.map((r) => r.text).join('');
  else if ('formula' in value || 'sharedFormula' in value) {
    const result = (value as { result?: ExcelJS.CellValue }).result;
    text =
      result === undefined || (typeof result === 'object' && result !== null && 'error' in result)
        ? ''
        : cellText(result);
  } else if ('text' in value) {
    // A link: its shown text only (the address is ignored).
    const shown = (value as { text: unknown }).text;
    text =
      typeof shown === 'string'
        ? shown
        : typeof shown === 'object' && shown
          ? cellText(shown as ExcelJS.CellValue)
          : '';
  } else if ('error' in value) text = '';
  else text = '';
  // No control characters (tab and line breaks are kept); at most 500 characters.
  const clean = [...text]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127);
    })
    .join('');
  return clean.trim().slice(0, MAX_CELL_CHARS);
}

/** Files made from the template before sets were built from products (2026-12-07). */
const oldTemplate = () =>
  refuseFile(
    'This file uses the old template (with "Sell as", "Piece" and "Set price"). Download the new template: single items go on "Products" and sets on "Sets".',
  );

const normal = (header: string) =>
  header.replace(/\*/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

function matchColumns(
  sheetName: string,
  header: string[],
  rows: SheetData['rows'],
  columns: readonly Column[],
  notes: string[],
): SheetData {
  if (header.some((h) => ['sell as', 'set price', 'piece'].includes(normal(h ?? ''))))
    throw oldTemplate();
  const map = new Map<string, number>();
  header.forEach((h, i) => {
    const column = columns.find((c) => normal(c.header) === normal(h));
    if (column && !map.has(column.key)) map.set(column.key, i);
    else if (h.trim() !== '')
      notes.push(`"${sheetName}" column "${h.trim()}" is not used by the import and was ignored.`);
  });
  const missing = columns.filter((c) => c.required && !map.has(c.key)).map((c) => `"${c.header}"`);
  if (missing.length) {
    throw refuseFile(
      `The "${sheetName}" sheet is missing the column${missing.length > 1 ? 's' : ''} ${missing.join(', ')}. Keep the first row of the template as it is.`,
    );
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    throw refuseFile(
      `At most ${MAX_IMPORT_ROWS.toLocaleString('en-CA')} rows per file. Split the list into two files.`,
    );
  }
  return { name: sheetName, columns: map, rows };
}

// ── .csv (the Products sheet only) ───────────────────────────────────────

function readCsv(bytes: Buffer): ImportFile {
  if (bytes.includes(0)) throw refuseFile('This is not a text (.csv) file.');
  let text = bytes.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';
  const records = parseCsv(text, delimiter);
  const [header = [], ...rest] = records;
  const rows = rest
    .map((cells, i) => ({ row: i + 2, cells: cells.map((c) => cellText(c)) }))
    .filter((r) => r.cells.some((v) => v !== ''));
  const notes: string[] = [];
  return {
    products: matchColumns(
      'CSV',
      header.map((h) => cellText(h)),
      rows,
      PRODUCT_COLUMNS,
      notes,
    ),
    sets: null,
    notes,
  };
}

/** RFC 4180: quotes, doubled quotes, line breaks inside quotes. */
export function parseCsv(text: string, delimiter = ','): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) {
      record.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      record.push(field);
      records.push(record);
      record = [];
      field = '';
      if (records.length > MAX_IMPORT_ROWS + 1) {
        throw refuseFile(
          `At most ${MAX_IMPORT_ROWS.toLocaleString('en-CA')} rows per file. Split the list into two files.`,
        );
      }
    } else field += ch;
  }
  if (field !== '' || record.length) {
    record.push(field);
    records.push(record);
  }
  return records;
}
