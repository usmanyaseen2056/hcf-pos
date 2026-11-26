/**
 * Every API endpoint must say who may call it (deny by default). The guard refuses any endpoint
 * without one of these, and a test lists every route to prove each has one.
 */
import { SetMetadata } from '@nestjs/common';
import type { PermissionCode } from '../seed/base.js';

export const ACCESS_KEY = 'hcf:access';
export const ALLOW_WHEN_LOCKED_KEY = 'hcf:allowWhenLocked';
export const ALLOW_BEFORE_PASSWORD_CHANGE_KEY = 'hcf:allowBeforePasswordChange';

export type Access =
  { kind: 'public' } | { kind: 'signed-in' } | { kind: 'permission'; anyOf: PermissionCode[] };

/** Anyone, even without signing in (sign-in screen, health check, logo). */
export const Public = () => SetMetadata(ACCESS_KEY, { kind: 'public' } satisfies Access);

/** Any signed-in user. */
export const SignedIn = () => SetMetadata(ACCESS_KEY, { kind: 'signed-in' } satisfies Access);

/** Signed-in users with at least one of these permissions. */
export const RequirePermission = (...anyOf: PermissionCode[]) =>
  SetMetadata(ACCESS_KEY, { kind: 'permission', anyOf } satisfies Access);

/** Still allowed while the screen is locked after 10 minutes idle (who am I, unlock, sign out). */
export const AllowWhenLocked = () => SetMetadata(ALLOW_WHEN_LOCKED_KEY, true);

/** Still allowed before a forced password change (who am I, change password, sign out). */
export const AllowBeforePasswordChange = () => SetMetadata(ALLOW_BEFORE_PASSWORD_CHANGE_KEY, true);
