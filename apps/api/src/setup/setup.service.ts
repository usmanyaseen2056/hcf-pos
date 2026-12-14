import { DEFAULT_TERMS_TEXT } from '@hcf/core';
import { HttpStatus, Injectable } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import { ActivityService } from '../activity/activity.service.js';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface FirstOwnerInput {
  fullName: string;
  username: string;
  password: string;
  workstationName: string;
  business: {
    businessName: string;
    addressLine: string;
    city: string;
    province: string;
    postalCode: string;
    gstNumber: string;
    phone: string | null;
    email: string | null;
    website: string | null;
  };
  startingInvoiceNumber?: number | undefined;
}

@Injectable()
export class SetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  /** The next invoice number (from the installer) is told only while the setup is still open. */
  async status(): Promise<{ needsSetup: boolean; nextInvoiceNumber?: number }> {
    if ((await this.prisma.user.count()) > 0) return { needsSetup: false };
    const counter = await this.prisma.documentCounter.findUnique({ where: { key: 'INVOICE' } });
    return { needsSetup: true, nextInvoiceNumber: counter?.nextNumber ?? 1 };
  }

  async createOwner(input: FirstOwnerInput): Promise<void> {
    if ((await this.prisma.user.count()) > 0)
      throw new AppError(
        'SETUP_ALREADY_DONE',
        'The first Owner has already been created.',
        HttpStatus.CONFLICT,
      );
    const role = await this.prisma.role.findUniqueOrThrow({ where: { name: 'Owner' } });
    const passwordHash = await hash(input.password);

    await this.prisma.$transaction(async (tx) => {
      // pg_advisory_xact_lock returns "void", which Prisma's $queryRaw cannot read (even cast):
      // call it in FROM so the query returns a plain number.
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(9172, 1)`;
      if ((await tx.user.count()) > 0)
        throw new AppError(
          'SETUP_ALREADY_DONE',
          'The first Owner has already been created.',
          HttpStatus.CONFLICT,
        );
      const workstation = await tx.workstation.upsert({
        where: { name: input.workstationName },
        update: {},
        create: { name: input.workstationName },
      });
      const owner = await tx.user.create({
        data: {
          fullName: input.fullName,
          username: input.username,
          roleId: role.id,
          passwordHash,
          mustChangePassword: false,
          discountLimitPct: '100',
        },
      });
      // The first Owner and the shop details are saved together: no sale is possible without them.
      const business = { ...input.business, returnPolicyText: DEFAULT_TERMS_TEXT };
      await tx.businessSettings.upsert({
        where: { id: 1 },
        update: input.business,
        create: { id: 1, ...business },
      });
      // Only before the first invoice: after that the number is moved by invoices alone.
      if (input.startingInvoiceNumber !== undefined) {
        if ((await tx.invoice.count()) > 0)
          throw new AppError(
            'INVOICES_EXIST',
            'There are invoices already: the invoice number cannot be changed.',
            HttpStatus.CONFLICT,
          );
        await tx.documentCounter.update({
          where: { key: 'INVOICE' },
          data: { nextNumber: input.startingInvoiceNumber },
        });
      }
      await this.activity.log(
        {
          action: 'FIRST_OWNER_CREATED',
          userId: owner.id,
          workstationId: workstation.id,
          entityType: 'User',
          entityId: owner.id,
          details: {
            username: owner.username,
            role: 'Owner',
            business: input.business,
            ...(input.startingInvoiceNumber !== undefined
              ? { startingInvoiceNumber: input.startingInvoiceNumber }
              : {}),
          },
        },
        tx,
      );
    });
  }
}
