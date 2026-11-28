import { HttpStatus, Injectable } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { runInTransaction } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface CategoryInput {
  name: string;
  isActive: boolean;
  attributes: {
    name: string;
    type: 'TEXT' | 'NUMBER' | 'SELECT';
    unit: string | null;
    options: string[];
    isRequired: boolean;
  }[];
}

/** Settings → Categories: categories and their own fields (SRS 3.1). Deactivated, never deleted. */
@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async list() {
    const rows = await this.prisma.category.findMany({
      orderBy: { name: 'asc' },
      include: {
        attributes: { orderBy: { sortOrder: 'asc' } },
        _count: { select: { products: true } },
      },
    });
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      isActive: c.isActive,
      products: c._count.products,
      attributes: c.attributes.map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        unit: a.unit,
        options: a.options,
        isRequired: a.isRequired,
      })),
    }));
  }

  async save(id: string | null, input: CategoryInput, by: AuthContext) {
    const names = new Set<string>();
    for (const a of input.attributes) {
      const k = a.name.toLowerCase();
      if (names.has(k)) throw refuse(`Two fields are called "${a.name}".`);
      names.add(k);
      if (a.type === 'SELECT' && a.options.length === 0) {
        throw refuse(`"${a.name}" is a pick-list: add its choices, separated by commas.`);
      }
    }
    return runInTransaction(this.prisma, async (tx) => {
      const twin = await tx.category.findFirst({
        where: {
          name: { equals: input.name, mode: 'insensitive' },
          ...(id ? { id: { not: id } } : {}),
        },
      });
      if (twin) throw refuse(`There is already a category called "${twin.name}".`);
      const before = id
        ? await tx.category.findUnique({ where: { id }, include: { attributes: true } })
        : null;
      if (id && !before)
        throw new AppError('NOT_FOUND', 'Category not found.', HttpStatus.NOT_FOUND);
      const category = id
        ? await tx.category.update({
            where: { id },
            data: { name: input.name, isActive: input.isActive },
          })
        : await tx.category.create({ data: { name: input.name, isActive: input.isActive } });
      // Fields are configuration, not records: the list is replaced. Products keep their values.
      await tx.categoryAttribute.deleteMany({ where: { categoryId: category.id } });
      await tx.categoryAttribute.createMany({
        data: input.attributes.map((a, sortOrder) => ({
          categoryId: category.id,
          sortOrder,
          name: a.name,
          type: a.type,
          unit: a.unit,
          options: a.type === 'SELECT' ? a.options : [],
          isRequired: a.isRequired,
        })),
      });
      await this.activity.log(
        {
          action: 'SETTINGS_CHANGED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Category',
          entityId: category.id,
          details: {
            section: 'Categories',
            category: input.name,
            ...(before
              ? {
                  ...(before.name !== input.name ? { name: [before.name, input.name] } : {}),
                  ...(before.isActive !== input.isActive
                    ? { isActive: [before.isActive, input.isActive] }
                    : {}),
                  fields: input.attributes.map((a) => a.name),
                }
              : { added: true, fields: input.attributes.map((a) => a.name) }),
          },
        },
        tx,
      );
      return { id: category.id };
    });
  }
}

const refuse = (message: string) =>
  new AppError('INVALID_CATEGORY', message, HttpStatus.BAD_REQUEST);
