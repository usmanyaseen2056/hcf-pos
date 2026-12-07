/**
 * Tasks & instructions (SRS 2.3): Owner → Manager → Cashier, with assignee, due date, status
 * (Open, In progress, Done, Cancelled), an optional link to an invoice or customer, and comments.
 * Anyone signed in can give a task to any active person. The person it is for and the person who
 * gave it can change its status and comment; with "All reports" (the Owner) you see every task.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { DEFAULT_TIME_ZONE, shopDate } from '../common/shop-time.js';
import { runInTransaction } from '../db/transaction.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { TaskStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const TaskSchema = z.object({
  title: z.string().trim().min(3, 'Write the task.').max(200),
  details: z
    .string()
    .trim()
    .max(2000)
    .nullish()
    .transform((v) => v || null),
  assigneeId: z.uuid('Choose who it is for.'),
  dueDate: z.iso.date().nullish(),
  /** Invoice number ("#184"). */
  invoice: z
    .string()
    .trim()
    .max(12)
    .nullish()
    .transform((v) => v || null),
  customerId: z.uuid().nullish(),
});

export const StatusSchema = z.object({
  status: z.enum(['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED']),
});
export const CommentSchema = z.object({
  body: z.string().trim().min(1, 'Write a comment.').max(1000),
});

export type TaskView = 'mine' | 'given' | 'all' | 'done';

export const STATUS_LABELS: Record<TaskStatus, string> = {
  OPEN: 'Open',
  IN_PROGRESS: 'In progress',
  DONE: 'Done',
  CANCELLED: 'Cancelled',
};

const refuse = (code: string, message: string, status = HttpStatus.BAD_REQUEST) =>
  new AppError(code, message, status);

const include = {
  createdBy: { select: { id: true, fullName: true, role: { select: { name: true } } } },
  assignee: { select: { id: true, fullName: true, role: { select: { name: true } } } },
  invoice: { select: { id: true, number: true } },
  customer: { select: { id: true, firstName: true, lastName: true } },
  _count: { select: { comments: true } },
} satisfies Prisma.TaskInclude;

type Row = Prisma.TaskGetPayload<{ include: typeof include }>;

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly activity: ActivityService,
  ) {}

  private async today() {
    const s = await this.prisma.businessSettings.findUnique({ where: { id: 1 } });
    return shopDate(this.clock.now(), s?.timeZone || DEFAULT_TIME_ZONE);
  }

  private out(t: Row, viewer: AuthContext, today: string) {
    const due = t.dueDate ? t.dueDate.toISOString().slice(0, 10) : null;
    const open = t.status === 'OPEN' || t.status === 'IN_PROGRESS';
    return {
      id: t.id,
      title: t.title,
      details: t.details,
      status: t.status,
      statusLabel: STATUS_LABELS[t.status],
      dueDate: due,
      overdue: open && !!due && due < today,
      dueToday: open && due === today,
      from: { id: t.createdBy.id, name: t.createdBy.fullName, role: t.createdBy.role.name },
      to: { id: t.assignee.id, name: t.assignee.fullName, role: t.assignee.role.name },
      invoice: t.invoice,
      customer: t.customer
        ? {
            id: t.customer.id,
            name: [t.customer.firstName, t.customer.lastName].filter(Boolean).join(' '),
          }
        : null,
      comments: t._count.comments,
      createdAt: t.createdAt.toISOString(),
      canChange: this.mayChange(t, viewer),
    };
  }

  private mayChange(t: { createdById: string; assigneeId: string }, viewer: AuthContext) {
    return (
      t.assigneeId === viewer.userId ||
      t.createdById === viewer.userId ||
      viewer.permissions.has('REPORTS_ALL')
    );
  }

  async list(view: TaskView, viewer: AuthContext) {
    const all = viewer.permissions.has('REPORTS_ALL');
    const mine = { OR: [{ assigneeId: viewer.userId }, { createdById: viewer.userId }] };
    const where: Prisma.TaskWhereInput =
      view === 'mine'
        ? { assigneeId: viewer.userId, status: { in: ['OPEN', 'IN_PROGRESS'] } }
        : view === 'given'
          ? { createdById: viewer.userId, status: { in: ['OPEN', 'IN_PROGRESS'] } }
          : view === 'done'
            ? { status: { in: ['DONE', 'CANCELLED'] }, ...(all ? {} : mine) }
            : { status: { in: ['OPEN', 'IN_PROGRESS'] }, ...(all ? {} : mine) };
    const rows = await this.prisma.task.findMany({
      where,
      include,
      orderBy:
        view === 'done'
          ? [{ completedAt: 'desc' }, { createdAt: 'desc' }]
          : [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
      take: 500,
    });
    const today = await this.today();
    return { rows: rows.map((t) => this.out(t, viewer, today)), canSeeAll: all };
  }

  /** People a task can be given to: active users. */
  async people() {
    const users = await this.prisma.user.findMany({
      where: { isActive: true },
      select: { id: true, fullName: true, role: { select: { name: true } } },
      orderBy: { fullName: 'asc' },
    });
    return users.map((u) => ({ id: u.id, name: u.fullName, role: u.role.name }));
  }

  async create(input: z.output<typeof TaskSchema>, by: AuthContext) {
    const assignee = await this.prisma.user.findUnique({ where: { id: input.assigneeId } });
    if (!assignee || !assignee.isActive) throw refuse('ASSIGNEE', 'Choose who the task is for.');
    let invoiceId: string | null = null;
    let customerId = input.customerId ?? null;
    if (input.invoice) {
      const n = /^#?\s*(\d{1,9})$/.exec(input.invoice);
      const inv = n
        ? await this.prisma.invoice.findUnique({ where: { number: Number(n[1]) } })
        : null;
      if (!inv) throw refuse('LINK_NOT_FOUND', `There is no invoice ${input.invoice}.`);
      invoiceId = inv.id;
      customerId ??= inv.customerId;
    }
    if (customerId && !(await this.prisma.customer.findUnique({ where: { id: customerId } })))
      throw refuse('LINK_NOT_FOUND', 'Customer not found.');
    return runInTransaction(this.prisma, async (tx) => {
      const t = await tx.task.create({
        data: {
          title: input.title,
          details: input.details,
          assigneeId: assignee.id,
          createdById: by.userId,
          dueDate: input.dueDate ? new Date(`${input.dueDate}T00:00:00Z`) : null,
          invoiceId,
          customerId,
        },
      });
      await this.activity.log(
        {
          action: 'TASK_CREATED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Task',
          entityId: t.id,
          details: { title: t.title, to: assignee.fullName },
        },
        tx,
      );
      return { id: t.id };
    });
  }

  private async load(id: string, viewer: AuthContext) {
    const t = await this.prisma.task.findUnique({ where: { id }, include });
    if (!t || !this.mayChange(t, viewer))
      throw refuse('NOT_FOUND', 'Task not found.', HttpStatus.NOT_FOUND);
    return t;
  }

  async detail(id: string, viewer: AuthContext) {
    const t = await this.load(id, viewer);
    const comments = await this.prisma.taskComment.findMany({
      where: { taskId: id },
      include: { user: { select: { fullName: true } } },
      orderBy: { at: 'asc' },
    });
    return {
      ...this.out(t, viewer, await this.today()),
      commentList: comments.map((c) => ({
        id: c.id,
        by: c.user.fullName,
        at: c.at.toISOString(),
        body: c.body,
      })),
    };
  }

  async setStatus(id: string, status: TaskStatus, by: AuthContext) {
    const t = await this.load(id, by);
    return runInTransaction(this.prisma, async (tx) => {
      await tx.task.update({
        where: { id },
        data: {
          status,
          completedAt: status === 'DONE' || status === 'CANCELLED' ? this.clock.now() : null,
        },
      });
      await this.activity.log(
        {
          action: 'TASK_STATUS',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Task',
          entityId: id,
          details: { title: t.title, from: t.status, to: status },
        },
        tx,
      );
      return { status, statusLabel: STATUS_LABELS[status] };
    });
  }

  async comment(id: string, body: string, by: AuthContext) {
    await this.load(id, by);
    const c = await this.prisma.taskComment.create({
      data: { taskId: id, userId: by.userId, body },
    });
    return { id: c.id };
  }
}
