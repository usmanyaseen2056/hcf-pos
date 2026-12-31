import { DEFAULT_TIME_ZONE, columnDay, dayColumn, shopDate, addDays } from '@hcf/core';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ActivityService, changedFields } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { readAssetIfPresent, saveAsset } from '../assets/asset-store.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { AppConfigService } from '../config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { checkLogo } from './logo.js';

export type LogoKind = 'screen' | 'print';

export interface BusinessInput {
  businessName: string;
  addressLine: string;
  city: string;
  province: string;
  postalCode: string;
  phone: string | null;
  email: string | null;
  gstNumber: string | null;
  returnPolicyText: string;
  /** Days after delivery or pickup a piece can still be returned (Owner may allow later). */
  returnWindowDays?: number;
  thankYouText: string | null;
  timeZone: string;
  /** Printed in the invoice header. */
  website?: string | null;
  /** Printed under the logo on invoices and estimates. */
  tagline?: string | null;
  /** Invoice "Payment Due" = invoice date + this many days (default 30). */
  paymentDueDays?: number;
  /** Show the 80 mm receipt option (off by default; client 2026-12-12). */
  thermalReceiptEnabled?: boolean;
}

const BUSINESS_FIELDS = [
  'businessName',
  'addressLine',
  'city',
  'province',
  'postalCode',
  'phone',
  'email',
  'gstNumber',
  'returnPolicyText',
  'returnWindowDays',
  'thankYouText',
  'timeZone',
  'website',
  'tagline',
  'paymentDueDays',
  'thermalReceiptEnabled',
] as const;

/** Settings screens. Every change writes the activity log with before → after. */
@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
  ) {}

  /** For the sign-in screen and every page: name, time zone, whether a logo exists. */
  async publicInfo() {
    const s = await this.prisma.businessSettings.findUnique({ where: { id: 1 } });
    return {
      businessName: s?.businessName ?? 'Home Comfort Furniture',
      timeZone: s?.timeZone ?? DEFAULT_TIME_ZONE,
      hasLogo: !!s?.logoAssetId,
      thermalReceiptEnabled: s?.thermalReceiptEnabled ?? false,
      paymentDueDays: s?.paymentDueDays ?? 0,
    };
  }

  async business() {
    const s = await this.prisma.businessSettings.findUnique({ where: { id: 1 } });
    if (!s) return null;
    const fields: Record<string, unknown> = Object.fromEntries(
      BUSINESS_FIELDS.map((f) => [f, s[f]]),
    );
    return { ...fields, hasLogo: !!s.logoAssetId, hasPrintLogo: !!s.printLogoAssetId };
  }

  async saveBusiness(input: BusinessInput, by: AuthContext) {
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone: input.timeZone });
    } catch {
      throw new AppError('TIME_ZONE_UNKNOWN', 'Unknown time zone.', HttpStatus.BAD_REQUEST);
    }
    const before = await this.prisma.businessSettings.findUnique({ where: { id: 1 } });
    const changes = changedFields(before ?? {}, { ...input });
    if (Object.keys(changes).length === 0) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.businessSettings.upsert({
        where: { id: 1 },
        update: input,
        create: { id: 1, ...input },
      });
      await this.activity.log(
        {
          action: 'SETTINGS_CHANGED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'BusinessSettings',
          entityId: '1',
          details: { section: 'Business & invoice', changes } as never,
        },
        tx,
      );
    });
  }

  /** Next numbers, shown read-only ("184", "E-17", …). They are only ever moved by documents. */
  async counters() {
    const rows = await this.prisma.documentCounter.findMany({ orderBy: { key: 'asc' } });
    return rows.map((c) => ({ key: c.key, next: `${c.prefix}${c.nextNumber}` }));
  }

  /**
   * "screen" = sign-in screen, sidebar and settings (PNG, JPG or safe SVG);
   * "print" = printed documents (PNG or JPG only, so every printer driver shows it the same).
   */
  async uploadLogo(bytes: Buffer, kind: LogoKind, by: AuthContext) {
    const settings = await this.prisma.businessSettings.findUnique({ where: { id: 1 } });
    if (!settings) {
      throw new AppError(
        'BUSINESS_DETAILS_FIRST',
        'Save the business details first.',
        HttpStatus.CONFLICT,
      );
    }
    const type = checkLogo(bytes);
    if (kind === 'print' && type.mimeType === 'image/svg+xml') {
      throw new AppError(
        'LOGO_NOT_ALLOWED',
        'The logo for printing must be a PNG or JPG.',
        HttpStatus.BAD_REQUEST,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const asset = await saveAsset(
        tx,
        this.config.values.DATA_DIR,
        bytes,
        type,
        kind === 'print' ? 'print-logo' : 'logo',
      );
      await tx.businessSettings.update({
        where: { id: 1 },
        data: kind === 'print' ? { printLogoAssetId: asset.id } : { logoAssetId: asset.id },
      });
      await this.activity.log(
        {
          action: 'SETTINGS_CHANGED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'BusinessSettings',
          entityId: '1',
          details: {
            section: 'Business & invoice',
            [kind === 'print' ? 'printLogo' : 'logo']: { type: type.mimeType, bytes: bytes.length },
          },
        },
        tx,
      );
    });
  }

  /** The screen logo, or for "print" the print logo (falling back to the screen logo). */
  async logo(kind: LogoKind = 'screen'): Promise<{ bytes: Buffer; mimeType: string } | null> {
    const s = await this.prisma.businessSettings.findUnique({
      where: { id: 1 },
      include: { logo: true, printLogo: true },
    });
    const asset = kind === 'print' ? (s?.printLogo ?? s?.logo) : s?.logo;
    if (!asset) return null;
    // A logo whose file is missing counts as no logo (404, the lettering shows), never a 500.
    const bytes = await readAssetIfPresent(this.config.values.DATA_DIR, asset.storagePath);
    return bytes ? { bytes, mimeType: asset.mimeType } : null;
  }

  // ── Tax ────────────────────────────────────────────────────────────────

  async taxRates() {
    const rates = await this.prisma.taxRate.findMany({
      orderBy: [{ code: 'asc' }, { effectiveFrom: 'desc' }],
    });
    return rates.map((r) => ({
      id: r.id,
      code: r.code,
      ratePct: r.ratePct.toFixed(4),
      effectiveFrom: columnDay(r.effectiveFrom),
      effectiveTo: columnDay(r.effectiveTo),
    }));
  }

  /**
   * Add a new GST rate from a start date (today or later). The previous rate ends the day before.
   * Past rates are never edited — old documents keep the rate they were issued with.
   */
  async addTaxRate(input: { ratePct: string; effectiveFrom: string }, by: AuthContext) {
    const { timeZone } = await this.publicInfo();
    const today = shopDate(this.clock.now(), timeZone);
    if (input.effectiveFrom < today) {
      throw new AppError(
        'RATE_IN_THE_PAST',
        'A new rate can start today or later, not in the past.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const latest = await this.prisma.taxRate.findFirst({
      where: { code: 'GST' },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (latest && columnDay(latest.effectiveFrom) >= input.effectiveFrom) {
      throw new AppError(
        'RATE_NOT_AFTER_LATEST',
        'The new rate must start after the current one.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const start = dayColumn(input.effectiveFrom);
    const dayBefore = dayColumn(addDays(input.effectiveFrom, -1));
    await this.prisma.$transaction(async (tx) => {
      if (latest)
        await tx.taxRate.update({ where: { id: latest.id }, data: { effectiveTo: dayBefore } });
      await tx.taxRate.create({
        data: { code: 'GST', ratePct: input.ratePct, effectiveFrom: start },
      });
      await this.activity.log(
        {
          action: 'TAX_RATE_ADDED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'TaxRate',
          details: {
            ratePct: input.ratePct,
            effectiveFrom: input.effectiveFrom,
            previous: latest
              ? { ratePct: latest.ratePct.toFixed(4), endsOn: columnDay(dayBefore) }
              : null,
          },
        },
        tx,
      );
    });
  }

  // ── Discounts & profit ─────────────────────────────────────────────────

  async discounts() {
    const s = await this.prisma.businessSettings.findUnique({ where: { id: 1 } });
    return {
      minProfitPct: (s?.minProfitPct ?? null)?.toFixed(2) ?? '15.00',
      belowFloorAction: s?.belowFloorAction ?? 'REQUIRE_PIN',
      belowFloorApprover: s?.belowFloorApprover ?? 'OWNER_ONLY',
    };
  }

  async saveDiscounts(
    input: {
      minProfitPct: string;
      belowFloorAction: 'BLOCK' | 'REQUIRE_PIN';
      belowFloorApprover?: 'OWNER_ONLY' | 'MANAGER_OR_OWNER' | undefined;
    },
    by: AuthContext,
  ) {
    const s = await this.prisma.businessSettings.findUnique({ where: { id: 1 } });
    if (!s)
      throw new AppError(
        'BUSINESS_DETAILS_FIRST',
        'Save the business details first.',
        HttpStatus.CONFLICT,
      );
    const changes = changedFields(
      {
        minProfitPct: s.minProfitPct.toFixed(2),
        belowFloorAction: s.belowFloorAction,
        belowFloorApprover: s.belowFloorApprover,
      },
      {
        minProfitPct: Number(input.minProfitPct).toFixed(2),
        belowFloorAction: input.belowFloorAction,
        belowFloorApprover: input.belowFloorApprover ?? s.belowFloorApprover,
      },
    );
    if (Object.keys(changes).length === 0) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.businessSettings.update({ where: { id: 1 }, data: input });
      await this.activity.log(
        {
          action: 'SETTINGS_CHANGED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'BusinessSettings',
          entityId: '1',
          details: { section: 'Discounts & profit', changes } as never,
        },
        tx,
      );
    });
  }

  // ── Delivery people ────────────────────────────────────────────────────

  async deliveryPeople() {
    const people = await this.prisma.deliveryPerson.findMany({
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    return people.map((p) => ({ ...p, defaultPay: p.defaultPay?.toFixed(2) ?? null }));
  }

  async saveDeliveryPerson(
    id: string | null,
    input: {
      name: string;
      phone: string | null;
      kind: 'IN_HOUSE' | 'COMPANY';
      email?: string | null;
      address?: string | null;
      notes?: string | null;
      defaultPay: string | null;
      isActive: boolean;
    },
    by: AuthContext,
  ) {
    const before = id ? await this.prisma.deliveryPerson.findUnique({ where: { id } }) : null;
    if (id && !before)
      throw new AppError('NOT_FOUND', 'No such delivery person.', HttpStatus.NOT_FOUND);
    // The same name twice would be two lines in every driver list (owner request A, 2026-12-08).
    const twin = await this.prisma.deliveryPerson.findFirst({
      where: {
        name: { equals: input.name.trim(), mode: 'insensitive' },
        ...(id ? { id: { not: id } } : {}),
      },
    });
    if (twin)
      throw new AppError(
        'DELIVERY_PERSON_EXISTS',
        `"${twin.name}" already exists in Delivery people.`,
        HttpStatus.CONFLICT,
      );
    return this.prisma.$transaction(async (tx) => {
      const saved = id
        ? await tx.deliveryPerson.update({ where: { id }, data: input })
        : await tx.deliveryPerson.create({ data: input });
      const changes = before
        ? changedFields(
            { ...before, defaultPay: before.defaultPay?.toFixed(2) ?? null },
            { ...input },
          )
        : null;
      await this.activity.log(
        {
          action: id ? 'DELIVERY_PERSON_UPDATED' : 'DELIVERY_PERSON_ADDED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'DeliveryPerson',
          entityId: saved.id,
          details: (changes ? { changes } : { ...input }) as never,
        },
        tx,
      );
      return { id: saved.id };
    });
  }
}
