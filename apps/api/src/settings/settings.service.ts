import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ActivityService, changedFields } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { DEFAULT_TIME_ZONE, shopDate } from '../common/shop-time.js';
import { AppConfigService } from '../config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { checkLogo } from './logo.js';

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
  thankYouText: string | null;
  timeZone: string;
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
  'thankYouText',
  'timeZone',
] as const;

const dateOnly = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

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
    };
  }

  async business() {
    const s = await this.prisma.businessSettings.findUnique({ where: { id: 1 } });
    if (!s) return null;
    const fields: Record<string, unknown> = Object.fromEntries(
      BUSINESS_FIELDS.map((f) => [f, s[f]]),
    );
    return { ...fields, hasLogo: !!s.logoAssetId };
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

  async uploadLogo(bytes: Buffer, by: AuthContext) {
    const settings = await this.prisma.businessSettings.findUnique({ where: { id: 1 } });
    if (!settings) {
      throw new AppError(
        'BUSINESS_DETAILS_FIRST',
        'Save the business details first.',
        HttpStatus.CONFLICT,
      );
    }
    const type = checkLogo(bytes);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const dir = join(this.config.values.DATA_DIR, 'assets');
    const fileName = `logo-${sha256.slice(0, 16)}.${type.extension}`;
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, fileName), bytes);
    await this.prisma.$transaction(async (tx) => {
      const asset = await tx.asset.create({
        data: {
          fileName,
          mimeType: type.mimeType,
          sizeBytes: bytes.length,
          sha256,
          storagePath: join('assets', fileName),
        },
      });
      await tx.businessSettings.update({ where: { id: 1 }, data: { logoAssetId: asset.id } });
      await this.activity.log(
        {
          action: 'SETTINGS_CHANGED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'BusinessSettings',
          entityId: '1',
          details: {
            section: 'Business & invoice',
            logo: { type: type.mimeType, bytes: bytes.length },
          },
        },
        tx,
      );
    });
  }

  async logo(): Promise<{ bytes: Buffer; mimeType: string } | null> {
    const s = await this.prisma.businessSettings.findUnique({
      where: { id: 1 },
      include: { logo: true },
    });
    if (!s?.logo) return null;
    const bytes = await readFile(join(this.config.values.DATA_DIR, s.logo.storagePath));
    return { bytes, mimeType: s.logo.mimeType };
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
      effectiveFrom: dateOnly(r.effectiveFrom),
      effectiveTo: dateOnly(r.effectiveTo),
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
    if (latest && dateOnly(latest.effectiveFrom)! >= input.effectiveFrom) {
      throw new AppError(
        'RATE_NOT_AFTER_LATEST',
        'The new rate must start after the current one.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const start = new Date(`${input.effectiveFrom}T00:00:00Z`);
    const dayBefore = new Date(start.getTime() - 24 * 3600 * 1000);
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
              ? { ratePct: latest.ratePct.toFixed(4), endsOn: dateOnly(dayBefore) }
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
    };
  }

  async saveDiscounts(
    input: { minProfitPct: string; belowFloorAction: 'BLOCK' | 'REQUIRE_PIN' },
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
      { minProfitPct: s.minProfitPct.toFixed(2), belowFloorAction: s.belowFloorAction },
      {
        minProfitPct: Number(input.minProfitPct).toFixed(2),
        belowFloorAction: input.belowFloorAction,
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
      defaultPay: string | null;
      isActive: boolean;
    },
    by: AuthContext,
  ) {
    const before = id ? await this.prisma.deliveryPerson.findUnique({ where: { id } }) : null;
    if (id && !before)
      throw new AppError('NOT_FOUND', 'No such delivery person.', HttpStatus.NOT_FOUND);
    await this.prisma.$transaction(async (tx) => {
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
    });
  }
}
