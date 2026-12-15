/**
 * Files kept on a supplier (client request 6): their list of goods, price list, catalogue…
 * PDF, Word, Excel or a JPG/PNG picture, up to 20 MB (owner, 2026-12-08). The real type is read from
 * the file's first bytes, never trusted from its name. The bytes are an Asset in DATA_DIR, so every
 * backup has them. A file is never deleted: it is deactivated (and can be shown again).
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service.js';
import { readAsset, saveAsset, type StoredFileType } from '../assets/asset-store.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { AppConfigService } from '../config.service.js';
import { runInTransaction } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const MAX_SUPPLIER_FILE_BYTES = 20 * 1024 * 1024;

const refuse = (code: string, message: string, status = HttpStatus.BAD_REQUEST) =>
  new AppError(code, message, status);

const NOT_ALLOWED = 'Upload a PDF, Word or Excel file, or a JPG or PNG picture.';

/** What the file really is, from its first bytes (and, for Office files, its name). */
export function supplierFileType(bytes: Buffer, fileName: string): StoredFileType {
  if (bytes.length === 0) throw refuse('FILE_NOT_ALLOWED', 'The file is empty.');
  if (bytes.length > MAX_SUPPLIER_FILE_BYTES)
    throw refuse(
      'FILE_TOO_LARGE',
      'The file must be 20 MB or smaller.',
      HttpStatus.PAYLOAD_TOO_LARGE,
    );
  const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase() ?? '';
  const starts = (...b: number[]) => b.every((x, i) => bytes[i] === x);
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-')
    return { mimeType: 'application/pdf', extension: 'pdf' };
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
    return { mimeType: 'image/png', extension: 'png' };
  if (starts(0xff, 0xd8, 0xff)) return { mimeType: 'image/jpeg', extension: 'jpg' };
  // .docx / .xlsx are ZIP files with a word/ or xl/ folder inside.
  if (starts(0x50, 0x4b, 0x03, 0x04)) {
    if (ext === 'docx' && bytes.includes('word/'))
      return {
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        extension: 'docx',
      };
    if (ext === 'xlsx' && bytes.includes('xl/'))
      return {
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        extension: 'xlsx',
      };
    throw refuse('FILE_NOT_ALLOWED', NOT_ALLOWED);
  }
  // Older .doc / .xls (Office 97–2003).
  if (starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) {
    if (ext === 'doc') return { mimeType: 'application/msword', extension: 'doc' };
    if (ext === 'xls') return { mimeType: 'application/vnd.ms-excel', extension: 'xls' };
    throw refuse('FILE_NOT_ALLOWED', NOT_ALLOWED);
  }
  throw refuse('FILE_NOT_ALLOWED', NOT_ALLOWED);
}

/**
 * The file's name as the person had it. Browsers send UTF-8, which the upload library reads as
 * Latin-1; folders and odd characters are dropped.
 */
export function cleanFileName(original: string): string {
  let name = original;
  const utf8 = Buffer.from(original, 'latin1').toString('utf8');
  if (!utf8.includes('�') && Buffer.from(utf8, 'utf8').toString('latin1') === original) name = utf8;
  name = name
    .split(/[\\/]/)
    .pop()!
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f"<>|:*?]/g, '')
    .trim();
  return (name || 'file').slice(0, 200);
}

/** Opened in the browser (PDF, pictures) or saved (Word, Excel). */
export const opensInBrowser = (mimeType: string) =>
  mimeType === 'application/pdf' || mimeType.startsWith('image/');

@Injectable()
export class SupplierFilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
  ) {}

  async list(supplierId: string) {
    const supplier = await this.prisma.supplier.findUnique({ where: { id: supplierId } });
    if (!supplier) throw refuse('NOT_FOUND', 'Supplier not found.', HttpStatus.NOT_FOUND);
    const rows = await this.prisma.supplierFile.findMany({
      where: { supplierId },
      include: {
        asset: { select: { mimeType: true, sizeBytes: true } },
        uploadedBy: { select: { fullName: true } },
        deactivatedBy: { select: { fullName: true } },
      },
      orderBy: [{ isActive: 'desc' }, { uploadedAt: 'desc' }],
    });
    return rows.map((f) => ({
      id: f.id,
      fileName: f.fileName,
      note: f.note,
      mimeType: f.asset.mimeType,
      sizeBytes: f.asset.sizeBytes,
      uploadedAt: f.uploadedAt.toISOString(),
      uploadedBy: f.uploadedBy.fullName,
      isActive: f.isActive,
      deactivatedAt: f.deactivatedAt?.toISOString() ?? null,
      deactivatedBy: f.deactivatedBy?.fullName ?? null,
    }));
  }

  async add(
    supplierId: string,
    file: { bytes: Buffer; originalName: string },
    note: string | null,
    by: AuthContext,
  ) {
    const supplier = await this.prisma.supplier.findUnique({ where: { id: supplierId } });
    if (!supplier) throw refuse('NOT_FOUND', 'Supplier not found.', HttpStatus.NOT_FOUND);
    const fileName = cleanFileName(file.originalName);
    const type = supplierFileType(file.bytes, fileName);
    return runInTransaction(this.prisma, async (tx) => {
      const asset = await saveAsset(tx, this.config.values.DATA_DIR, file.bytes, type, 'supplier');
      const saved = await tx.supplierFile.create({
        data: { supplierId, assetId: asset.id, fileName, note, uploadedById: by.userId },
      });
      await this.activity.log(
        {
          action: 'SUPPLIER_FILE_ADDED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Supplier',
          entityId: supplierId,
          details: { supplier: supplier.name, file: fileName, size: file.bytes.length },
        },
        tx,
      );
      return { id: saved.id };
    });
  }

  /** Deactivate (hide) or show again. Never deleted. */
  async setActive(fileId: string, isActive: boolean, by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const f = await tx.supplierFile.findUnique({
        where: { id: fileId },
        include: { supplier: true },
      });
      if (!f) throw refuse('NOT_FOUND', 'File not found.', HttpStatus.NOT_FOUND);
      if (f.isActive === isActive) return { isActive };
      await tx.supplierFile.update({
        where: { id: fileId },
        data: isActive
          ? { isActive: true, deactivatedAt: null, deactivatedById: null }
          : { isActive: false, deactivatedAt: this.clock.now(), deactivatedById: by.userId },
      });
      await this.activity.log(
        {
          action: isActive ? 'SUPPLIER_FILE_REACTIVATED' : 'SUPPLIER_FILE_DEACTIVATED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Supplier',
          entityId: f.supplierId,
          details: { supplier: f.supplier.name, file: f.fileName },
        },
        tx,
      );
      return { isActive };
    });
  }

  /** The bytes, to open or download (deactivated files too: nothing is ever lost). */
  async read(fileId: string) {
    const f = await this.prisma.supplierFile.findUnique({
      where: { id: fileId },
      include: { asset: true },
    });
    if (!f) throw refuse('NOT_FOUND', 'File not found.', HttpStatus.NOT_FOUND);
    return {
      bytes: await readAsset(this.config.values.DATA_DIR, f.asset.storagePath),
      mimeType: f.asset.mimeType,
      fileName: f.fileName,
    };
  }
}
