import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { PermissionCode } from '../seed/base.js';

/** Who is calling, filled in by the AuthGuard for every signed-in request. */
export interface AuthContext {
  sessionId: string;
  userId: string;
  fullName: string;
  roleName: string;
  workstationId: string | null;
  workstationName: string | null;
  permissions: Set<PermissionCode>;
  /** The screen is locked (10 minutes idle). */
  locked: boolean;
  mustChangePassword: boolean;
}

export type AuthedRequest = Request & { auth?: AuthContext };

/** The signed-in caller. Only use on endpoints that are not @Public(). */
export const Auth = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  if (!req.auth) throw new Error('@Auth() used on an endpoint without a signed-in user.');
  return req.auth;
});

/** Request headers the web app sends. */
export const HEADER_REQUEST = 'x-hcf-request';
export const HEADER_BACKGROUND = 'x-hcf-background';
