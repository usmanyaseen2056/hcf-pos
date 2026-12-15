/**
 * Email (optional, SRS 21): invoices, quotations, estimates and receipts as PDF attachments.
 * An email is queued first (OutboxEvent, entity "Email") and sent by the background job when the
 * internet and the SMTP settings work. It never blocks a sale: offline it simply stays "queued".
 */
import { Injectable } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { Clock } from '../common/clock.js';
import { AppConfigService } from '../config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DocumentsService, type DocumentKind } from './documents/documents.service.js';
import { requireBusiness } from '../settings/require-business.js';

export const EmailSchema = z.object({
  kind: z.enum(['invoice', 'receipt', 'estimate', 'quotation']),
  id: z.uuid(),
  to: z.email('Write a valid email address').max(120),
});

/**
 * Give up after this many failed tries (about two days at one try a minute). Tries without internet
 * are not counted: those emails wait until it is back (CLAUDE.md rule 13).
 */
export const MAX_ATTEMPTS = 3000;

/** The mail server could not be reached at all (no internet, no DNS, timeout). */
const OFFLINE_CODES = new Set([
  'EDNS',
  'ECONNECTION',
  'ETIMEDOUT',
  'ESOCKET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENETUNREACH',
  'EHOSTUNREACH',
]);
const isOffline = (error: unknown) =>
  OFFLINE_CODES.has(String((error as { code?: unknown } | null)?.code));

interface EmailPayload {
  to: string;
  kind: DocumentKind;
  id: string;
  subject: string;
}

@Injectable()
export class EmailService {
  private transport: Transporter | null = null;
  private sending: Promise<{ sent: number; failed: number }> | null = null;
  /** Tests replace the transport (no real email leaves a test run). */
  testTransport: Transporter | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: DocumentsService,
    private readonly activity: ActivityService,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
  ) {}

  /** Put an email in the queue. Returns at once, online or not. */
  async queue(input: { kind: DocumentKind; id: string; to: string }, by: AuthContext) {
    const doc = await this.documents.html(input.kind, input.id);
    const s = await requireBusiness(this.prisma);
    const payload: EmailPayload = {
      to: input.to,
      kind: input.kind,
      id: input.id,
      subject: `${doc.title} — ${s.businessName}`,
    };
    const row = await this.prisma.outboxEvent.create({
      data: { entity: 'Email', entityId: input.id, operation: input.kind, payload: { ...payload } },
    });
    await this.activity.log({
      action: 'EMAIL_QUEUED',
      userId: by.userId,
      workstationId: by.workstationId,
      entityType: 'Email',
      entityId: input.id,
      details: { document: doc.title, to: input.to },
    });
    return { id: String(row.id), status: 'QUEUED' as const };
  }

  /** The emails of one document, newest first: queued (with the last problem) or sent. */
  async statusOf(documentId: string) {
    const rows = await this.prisma.outboxEvent.findMany({
      where: { entity: 'Email', entityId: documentId },
      orderBy: { id: 'desc' },
      take: 10,
    });
    return rows.map((r) => ({
      id: String(r.id),
      to: (r.payload as unknown as EmailPayload).to,
      at: r.at.toISOString(),
      status: r.sentAt
        ? ('SENT' as const)
        : r.attempts >= MAX_ATTEMPTS
          ? ('FAILED' as const)
          : ('QUEUED' as const),
      sentAt: r.sentAt?.toISOString() ?? null,
      problem: r.sentAt ? null : r.lastError,
    }));
  }

  private transporter(): Transporter | null {
    if (this.testTransport) return this.testTransport;
    const c = this.config.values;
    if (!c.SMTP_HOST) return null;
    this.transport ??= nodemailer.createTransport({
      host: c.SMTP_HOST,
      port: c.SMTP_PORT,
      secure: c.SMTP_SECURE === 'true',
      ...(c.SMTP_USER ? { auth: { user: c.SMTP_USER, pass: c.SMTP_PASS ?? '' } } : {}),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
    });
    return this.transport;
  }

  /**
   * Send everything still queued (the background job runs this every minute). One run at a time, so
   * "Send now" and the job never send the same email twice.
   */
  sendQueued(): Promise<{ sent: number; failed: number }> {
    this.sending ??= this.sendAll().finally(() => (this.sending = null));
    return this.sending;
  }

  private async sendAll(): Promise<{ sent: number; failed: number }> {
    const rows = await this.prisma.outboxEvent.findMany({
      where: { entity: 'Email', sentAt: null, attempts: { lt: MAX_ATTEMPTS } },
      orderBy: { id: 'asc' },
      take: 20,
    });
    let sent = 0;
    let failed = 0;
    const transport = this.transporter();
    for (const row of rows) {
      const p = row.payload as unknown as EmailPayload;
      try {
        if (!transport)
          throw new Error('Email is not set up yet (SMTP settings in .env on the main PC).');
        const pdf = await this.documents.pdfOf(p.kind, p.id);
        const s = await requireBusiness(this.prisma);
        await transport.sendMail({
          from:
            this.config.values.SMTP_FROM ?? this.config.values.SMTP_USER ?? s.email ?? undefined,
          to: p.to,
          subject: p.subject,
          text: `Hello,\n\nPlease find attached: ${p.subject}.\n\n${s.businessName}\n${s.phone ?? ''}`,
          attachments: [
            { filename: pdf.fileName, content: pdf.bytes, contentType: 'application/pdf' },
          ],
        });
        await this.prisma.outboxEvent.update({
          where: { id: row.id },
          data: { sentAt: this.clock.now(), attempts: { increment: 1 }, lastError: null },
        });
        sent += 1;
      } catch (error) {
        failed += 1;
        const offline = isOffline(error);
        await this.prisma.outboxEvent.update({
          where: { id: row.id },
          data: {
            ...(offline ? {} : { attempts: { increment: 1 } }),
            lastError: (error instanceof Error ? error.message : String(error)).slice(0, 300),
          },
        });
        if (offline) break; // the others would fail the same way; next try in a minute
      }
    }
    return { sent, failed };
  }
}
