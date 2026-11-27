import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { CalculationError } from '@hcf/core';
import { AppError, type ErrorBody } from './app-error.js';

const CODE_BY_STATUS: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'FILE_TOO_LARGE',
  423: 'LOCKED',
  422: 'UNPROCESSABLE',
  429: 'TOO_MANY_REQUESTS',
  503: 'SERVICE_UNAVAILABLE',
};

/** Turns every error into `{ code, message }`. Unexpected errors never leak internals. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const { status, body } = toErrorBody(exception);
    if (body.code === 'DATABASE_UNAVAILABLE') {
      // Expected while PostgreSQL is stopped or restarting: one short line, no stack trace.
      this.logger.warn('Database not connected — request answered with 503.');
    } else if (status >= 500) {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }
    res.status(status).json(body);
  }
}

/**
 * Error codes meaning "PostgreSQL is not there right now" (stopped, restarting, cable out):
 * network errors from the driver, Prisma's "can't reach the database", and PostgreSQL's own
 * shutdown / starting-up codes.
 */
const DATABASE_DOWN_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'P1001', // can't reach database server
  'P1002', // database server timed out
  'P1017', // server closed the connection
  '57P01', // admin_shutdown (pnpm db:down while connected)
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now (still starting up)
]);
const DATABASE_DOWN_MESSAGE =
  /Connection terminated|connection timeout|timeout exceeded when trying to connect|Can't reach database server|the database system is (starting up|shutting down)/i;

/** Is this error "the database is not connected" (as opposed to a bug or a bad request)? */
export function isDatabaseUnavailable(error: unknown, depth = 0): boolean {
  if (!(error instanceof Error) || depth > 3) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && DATABASE_DOWN_CODES.has(code)) return true;
  if (DATABASE_DOWN_MESSAGE.test(error.message)) return true;
  if (
    error instanceof AggregateError &&
    error.errors.some((e) => isDatabaseUnavailable(e, depth + 1))
  )
    return true;
  return error.cause !== undefined && isDatabaseUnavailable(error.cause, depth + 1);
}

export function toErrorBody(exception: unknown): { status: number; body: ErrorBody } {
  if (exception instanceof AppError) {
    const body: ErrorBody = { code: exception.code, message: exception.message };
    if (exception.details) body.details = exception.details;
    return { status: exception.getStatus(), body };
  }
  // A money or stock rule refused the request (e.g. STOCK_NEGATIVE): its message is for people.
  if (exception instanceof CalculationError) {
    return {
      status: HttpStatus.CONFLICT,
      body: { code: exception.code, message: exception.message },
    };
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    return {
      status,
      body: {
        code: CODE_BY_STATUS[status] ?? `HTTP_${status}`,
        message: exception.message,
      },
    };
  }
  if (isDatabaseUnavailable(exception)) {
    return {
      status: HttpStatus.SERVICE_UNAVAILABLE,
      body: {
        code: 'DATABASE_UNAVAILABLE',
        message: 'The database is not connected. The app reconnects by itself when it is back.',
      },
    };
  }
  return {
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    body: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' },
  };
}
