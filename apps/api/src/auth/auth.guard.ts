import { HttpStatus, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import {
  ACCESS_KEY,
  ALLOW_BEFORE_PASSWORD_CHANGE_KEY,
  ALLOW_WHEN_LOCKED_KEY,
  type Access,
} from './access.js';
import { HEADER_BACKGROUND, HEADER_REQUEST, type AuthedRequest } from './auth-context.js';
import { PermissionsService } from './permissions.service.js';
import { SESSION_COOKIE, SessionService } from './session.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Runs before every API request (permissions are enforced on the server — CLAUDE.md rule 10):
 *  1. Changes must carry the X-HCF-Request header, which other websites cannot send (no CORS) —
 *     protection against forged requests.
 *  2. Endpoints without an access rule are refused (deny by default).
 *  3. A valid, unexpired session from an active user is required unless the endpoint is @Public().
 *  4. Locked screen (10 minutes idle) and forced password change block everything else.
 *  5. The endpoint's permission must be among the user's effective permissions.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly permissionsService: PermissionsService,
    private readonly clock: Clock,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const res = context.switchToHttp().getResponse<Response>();
    const targets = [context.getHandler(), context.getClass()];

    if (!SAFE_METHODS.has(req.method) && req.headers[HEADER_REQUEST] !== '1') {
      throw new AppError(
        'REQUEST_HEADER_MISSING',
        'This request was not sent by the shop app.',
        HttpStatus.FORBIDDEN,
      );
    }

    const access = this.reflector.getAllAndOverride<Access | undefined>(ACCESS_KEY, targets);
    if (!access) {
      throw new AppError(
        'NO_ACCESS_RULE',
        'This endpoint has no access rule.',
        HttpStatus.FORBIDDEN,
      );
    }
    if (access.kind === 'public') return true;

    const token = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
    const session = token ? await this.sessions.findByToken(token) : null;
    const now = this.clock.now();
    if (!session || session.endedAt || session.expiresAt <= now || !session.user.isActive) {
      if (token) res.clearCookie(SESSION_COOKIE, { path: '/' });
      throw new AppError('NOT_SIGNED_IN', 'Please sign in.', HttpStatus.UNAUTHORIZED);
    }

    const locked = this.sessions.isIdleLocked(session.lastActivityAt);
    const permissions = await this.permissionsService.effective(session.userId);
    req.auth = {
      sessionId: session.id,
      userId: session.userId,
      fullName: session.user.fullName,
      roleName: session.user.role.name,
      workstationId: session.workstationId,
      workstationName: session.workstation?.name ?? null,
      permissions,
      locked,
      mustChangePassword: session.user.mustChangePassword,
    };

    if (locked && !this.reflector.getAllAndOverride<boolean>(ALLOW_WHEN_LOCKED_KEY, targets)) {
      throw new AppError(
        'SCREEN_LOCKED',
        'The screen is locked. Enter your password to continue.',
        HttpStatus.LOCKED,
      );
    }
    if (
      session.user.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_BEFORE_PASSWORD_CHANGE_KEY, targets)
    ) {
      throw new AppError(
        'PASSWORD_CHANGE_REQUIRED',
        'Please choose a new password first.',
        HttpStatus.FORBIDDEN,
      );
    }
    if (access.kind === 'permission' && !access.anyOf.some((code) => permissions.has(code))) {
      throw new AppError(
        'FORBIDDEN',
        'You do not have permission to do this.',
        HttpStatus.FORBIDDEN,
      );
    }

    // Activity keeps the screen unlocked; background checks (status pill) do not.
    if (!locked && req.headers[HEADER_BACKGROUND] !== '1') await this.sessions.touch(session.id);
    return true;
  }
}
