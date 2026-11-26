import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { zodDto } from '../common/zod-validation.pipe.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PERMISSIONS } from '../seed/base.js';
import { AllowBeforePasswordChange, AllowWhenLocked, Public, SignedIn } from './access.js';
import { Auth, type AuthContext } from './auth-context.js';
import { AuthService } from './auth.service.js';
import { SESSION_COOKIE, SessionService } from './session.service.js';

class SignInDto extends zodDto(
  z.object({
    username: z.string().min(1).max(100),
    password: z.string().min(1).max(200),
    workstationId: z.uuid().nullable().optional(),
  }),
) {}
class UnlockDto extends zodDto(z.object({ password: z.string().min(1).max(200) })) {}
class ChangePasswordDto extends zodDto(
  z.object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().min(1).max(200),
  }),
) {}

/** "Ayesha K." → "AK"; a one-word name uses two letters: "Owner" → "OW" (as in the mock-up). */
export const initials = (name: string) => {
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (
    words
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '?'
  );
};

@Controller()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly prisma: PrismaService,
  ) {}

  /** User tiles for the sign-in screen ("Who is signing in?"). */
  @Public()
  @Get('auth/users')
  async users() {
    const users = await this.prisma.user.findMany({
      where: { isActive: true },
      include: { role: true },
      orderBy: [{ role: { name: 'asc' } }, { fullName: 'asc' }],
    });
    const order = ['Cashier', 'Manager', 'Owner'];
    return users
      .map((u) => ({
        id: u.id,
        username: u.username,
        fullName: u.fullName,
        initials: initials(u.fullName),
        role: u.role.name,
      }))
      .sort(
        (a, b) =>
          order.indexOf(a.role) - order.indexOf(b.role) || a.fullName.localeCompare(b.fullName),
      );
  }

  /** "This computer is PC-…" choices. */
  @Public()
  @Get('workstations')
  workstations() {
    return this.prisma.workstation.findMany({
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
  }

  @Public()
  @Post('auth/sign-in')
  @HttpCode(200)
  async signIn(
    @Body() body: SignInDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { token, session } = await this.auth.signIn(
      body.username,
      body.password,
      body.workstationId ?? null,
    );
    res.cookie(SESSION_COOKIE, token, this.sessions.cookieOptions(req, session.expiresAt));
    return { signedIn: true, sessionEndsAt: session.expiresAt.toISOString() };
  }

  @SignedIn()
  @AllowWhenLocked()
  @AllowBeforePasswordChange()
  @Post('auth/sign-out')
  @HttpCode(200)
  async signOut(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    await this.auth.signOut(auth);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { signedOut: true };
  }

  @SignedIn()
  @AllowWhenLocked()
  @Post('auth/unlock')
  @HttpCode(200)
  async unlock(@Auth() auth: AuthContext, @Body() body: UnlockDto) {
    await this.auth.unlock(auth, body.password);
    return { unlocked: true };
  }

  @SignedIn()
  @AllowBeforePasswordChange()
  @Post('auth/change-password')
  @HttpCode(200)
  async changePassword(@Auth() auth: AuthContext, @Body() body: ChangePasswordDto) {
    await this.auth.changePassword(auth, body.currentPassword, body.newPassword);
    return { changed: true };
  }

  /** Who am I: user, PC, effective permissions, locked / must-change-password flags. */
  @SignedIn()
  @AllowWhenLocked()
  @AllowBeforePasswordChange()
  @Get('me')
  me(@Auth() auth: AuthContext) {
    return {
      user: {
        id: auth.userId,
        fullName: auth.fullName,
        initials: initials(auth.fullName),
        role: auth.roleName,
      },
      workstation: auth.workstationName,
      permissions: [...auth.permissions].sort(),
      locked: auth.locked,
      mustChangePassword: auth.mustChangePassword,
      allPermissions: PERMISSIONS,
    };
  }
}
