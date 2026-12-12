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
}

@Injectable()
export class SetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async status(): Promise<{ needsSetup: boolean }> {
    return { needsSetup: (await this.prisma.user.count()) === 0 };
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
      await this.activity.log(
        {
          action: 'FIRST_OWNER_CREATED',
          userId: owner.id,
          workstationId: workstation.id,
          entityType: 'User',
          entityId: owner.id,
          details: { username: owner.username, role: 'Owner' },
        },
        tx,
      );
    });
  }
}
