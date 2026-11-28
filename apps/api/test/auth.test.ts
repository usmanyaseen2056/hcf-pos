import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { localParts } from '../src/common/shop-time.js';
import {
  APP_HEADER,
  createUser,
  MINUTE,
  signIn,
  startTestApp,
  type TestApp,
} from './support/app.js';

let t: TestApp;

beforeAll(async () => {
  t = await startTestApp();
});
afterAll(async () => {
  await t.close();
});

const cookieOf = (res: { headers: Record<string, unknown> }) =>
  ([] as string[])
    .concat((res.headers['set-cookie'] as string[] | undefined) ?? [])
    .find((c) => c.startsWith('hcf_session='));

async function activity(userId: string, action?: string) {
  return t.prisma.activityLog.findMany({
    where: { userId, ...(action ? { action } : {}) },
    orderBy: { id: 'asc' },
  });
}

describe('sign-in and the session cookie', () => {
  it('signs in and sets an HttpOnly, SameSite=Strict cookie that holds only a random key', async () => {
    const user = await createUser(t.prisma);
    const browser = t.browser();
    const res = await signIn(browser, user.username, user.password);
    expect(res.status).toBe(200);
    const cookie = cookieOf(res)!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).not.toMatch(/Secure/); // COOKIE_SECURE=https-only over plain http (the shop LAN)
    const key = cookie.split(';')[0]!.split('=')[1]!;
    expect(key.length).toBeGreaterThanOrEqual(43); // 256 bits
    // The database stores only the fingerprint, never the key.
    expect(await t.prisma.session.count({ where: { tokenHash: key } })).toBe(0);

    const me = await browser.get('/api/me');
    expect(me.body.user.fullName).toBe(user.fullName);
    expect(me.body.permissions).toContain('SALE_CREATE');
    expect(me.body.permissions).not.toContain('SEE_COST_PROFIT');
    expect((await activity(user.id, 'SIGN_IN')).length).toBe(1);
  });

  it('COOKIE_SECURE=always marks the cookie Secure (only if the shop moves to HTTPS)', async () => {
    const secure = await startTestApp({ config: { COOKIE_SECURE: 'always' } });
    try {
      const user = await createUser(secure.prisma);
      const res = await signIn(secure.browser(), user.username, user.password);
      expect(cookieOf(res)).toMatch(/Secure/);
    } finally {
      await secure.close();
    }
  });

  it('refuses changes that do not carry the app header (forged requests from other websites)', async () => {
    const user = await createUser(t.prisma);
    const res = await t
      .browser()
      .post('/api/auth/sign-in')
      .send({ username: user.username, password: user.password });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('REQUEST_HEADER_MISSING');
  });

  it('without a session, signed-in endpoints answer 401 NOT_SIGNED_IN', async () => {
    const res = await t.browser().get('/api/me');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('NOT_SIGNED_IN');
  });

  it('sign-out ends the session', async () => {
    const user = await createUser(t.prisma);
    const browser = t.browser();
    await signIn(browser, user.username, user.password);
    expect((await browser.post('/api/auth/sign-out').set(APP_HEADER)).status).toBe(200);
    expect((await browser.get('/api/me')).status).toBe(401);
  });
});

describe('lockout after 5 wrong passwords', () => {
  it('locks a cashier at 5; even the right password is then refused until the Owner unlocks', async () => {
    const user = await createUser(t.prisma);
    for (let i = 1; i <= 4; i++) {
      const res = await signIn(t.browser(), user.username, 'wrong-password');
      expect(res.body.code).toBe('INVALID_CREDENTIALS');
    }
    const fifth = await signIn(t.browser(), user.username, 'wrong-password');
    expect(fifth.status).toBe(423);
    expect(fifth.body.code).toBe('ACCOUNT_LOCKED');
    expect(fifth.body.message).toMatch(/Ask the Owner/);
    expect((await signIn(t.browser(), user.username, user.password)).body.code).toBe(
      'ACCOUNT_LOCKED',
    );

    const failed = await activity(user.id, 'SIGN_IN_FAILED');
    expect(failed[0]?.details).toMatchObject({ reason: 'wrong password', attempt: 1, of: 5 });
    expect((await activity(user.id, 'ACCOUNT_LOCKED')).length).toBe(1);

    // A day later it is still locked (only the Owner can unlock it).
    t.clock.advance(24 * 60 * MINUTE);
    expect((await signIn(t.browser(), user.username, user.password)).body.code).toBe(
      'ACCOUNT_LOCKED',
    );

    const owner = t.browser();
    await signIn(owner, 'owner', 'owner123');
    expect((await owner.post(`/api/users/${user.id}/unlock`).set(APP_HEADER)).status).toBe(200);
    expect((await signIn(t.browser(), user.username, user.password)).status).toBe(200);
  });

  it("the Owner's own account unlocks itself after 15 minutes, and that is logged", async () => {
    const owner = await createUser(t.prisma, { role: 'Owner' });
    for (let i = 0; i < 5; i++) await signIn(t.browser(), owner.username, 'wrong-password');
    const locked = await signIn(t.browser(), owner.username, owner.password);
    expect(locked.body.code).toBe('ACCOUNT_LOCKED');
    expect(locked.body.message).toMatch(/15 minutes/);

    t.clock.advance(14 * MINUTE);
    expect((await signIn(t.browser(), owner.username, owner.password)).body.code).toBe(
      'ACCOUNT_LOCKED',
    );
    t.clock.advance(2 * MINUTE);
    expect((await signIn(t.browser(), owner.username, owner.password)).status).toBe(200);

    const unlocked = await activity(owner.id, 'ACCOUNT_UNLOCKED');
    expect(unlocked[0]?.details).toMatchObject({ automatic: true });
  });
});

describe('screen lock after 10 minutes idle (enforced by the server)', () => {
  it('locks after 10 minutes without activity; the password unlocks; background checks do not count', async () => {
    const user = await createUser(t.prisma);
    const browser = t.browser();
    await signIn(browser, user.username, user.password);

    t.clock.advance(9 * MINUTE);
    expect((await browser.get('/api/dashboard')).status).toBe(200); // activity
    t.clock.advance(9 * MINUTE);
    // A background status check does not keep the screen awake…
    expect((await browser.get('/api/me').set('X-HCF-Background', '1')).body.locked).toBe(false);
    t.clock.advance(2 * MINUTE);
    // …so 11 minutes after the last real activity it is locked.
    const blocked = await browser.get('/api/dashboard');
    expect(blocked.status).toBe(423);
    expect(blocked.body.code).toBe('SCREEN_LOCKED');
    expect((await browser.get('/api/me')).body.locked).toBe(true);

    expect(
      (await browser.post('/api/auth/unlock').set(APP_HEADER).send({ password: 'nope' })).status,
    ).toBe(401);
    expect(
      (await browser.post('/api/auth/unlock').set(APP_HEADER).send({ password: user.password }))
        .status,
    ).toBe(200);
    expect((await browser.get('/api/dashboard')).status).toBe(200);
  });
});

describe('sessions end at 04:00 shop time', () => {
  it('a session started in the evening works until 04:00 and then ends', async () => {
    const user = await createUser(t.prisma);
    t.clock.set('2026-11-27T05:00:00Z'); // evening of 26 November in Calgary
    const browser = t.browser();
    const res = await signIn(browser, user.username, user.password);
    const ends = new Date(res.body.sessionEndsAt as string);
    const wall = localParts(ends, 'America/Edmonton');
    expect([wall.day, wall.hour, wall.minute]).toEqual([27, 4, 0]);

    // Stay active until just before 04:00 (every 9 minutes).
    while (t.clock.now().getTime() + 9 * MINUTE < ends.getTime()) {
      t.clock.advance(9 * MINUTE);
      expect((await browser.get('/api/dashboard')).status).toBe(200);
    }
    t.clock.set(new Date(ends.getTime() + MINUTE).toISOString());
    expect((await browser.get('/api/dashboard')).body.code).toBe('NOT_SIGNED_IN');
  });
});

describe('passwords', () => {
  it('a new user must change the password first; it must be 8+ characters and different', async () => {
    const user = await createUser(t.prisma, { mustChangePassword: true, password: 'temp-pass-1' });
    const browser = t.browser();
    await signIn(browser, user.username, user.password);
    expect((await browser.get('/api/me')).body.mustChangePassword).toBe(true);
    expect((await browser.get('/api/dashboard')).body.code).toBe('PASSWORD_CHANGE_REQUIRED');

    const change = (newPassword: string) =>
      browser
        .post('/api/auth/change-password')
        .set(APP_HEADER)
        .send({ currentPassword: user.password, newPassword });
    expect((await change('short')).body.code).toBe('PASSWORD_TOO_SHORT');
    expect((await change(user.password)).body.code).toBe('PASSWORD_SAME_AS_BEFORE');
    expect((await change('a-much-better-one')).status).toBe(200);
    expect((await browser.get('/api/dashboard')).status).toBe(200);
  });

  it('changing your password ends your other sessions (other PCs), not this one', async () => {
    const user = await createUser(t.prisma);
    const pc1 = t.browser();
    const pc2 = t.browser();
    await signIn(pc1, user.username, user.password);
    await signIn(pc2, user.username, user.password);
    const res = await pc1
      .post('/api/auth/change-password')
      .set(APP_HEADER)
      .send({ currentPassword: user.password, newPassword: 'brand-new-pass' });
    expect(res.status).toBe(200);
    expect((await pc1.get('/api/me')).status).toBe(200);
    expect((await pc2.get('/api/me')).status).toBe(401);
  });

  it('never writes an attempted password or PIN anywhere (activity log, errors)', async () => {
    const secret = 'SuperSecretTry-123';
    const user = await createUser(t.prisma, { role: 'Manager', pin: '2468' });
    const res = await signIn(t.browser(), user.username, secret);
    expect(JSON.stringify(res.body)).not.toContain(secret);
    const unknown = await signIn(t.browser(), secret, secret); // a password typed into the user box
    expect(JSON.stringify(unknown.body)).not.toContain(secret);

    const browser = t.browser();
    await signIn(browser, user.username, user.password);
    const short = await browser
      .post('/api/auth/change-password')
      .set(APP_HEADER)
      .send({ currentPassword: user.password, newPassword: 'Shh-1' });
    expect(JSON.stringify(short.body)).not.toContain('Shh-1');
    await browser
      .post('/api/approvals')
      .set(APP_HEADER)
      .send({ approverId: user.id, pin: '9753', action: 'DISCOUNT', details: { line: 1 } });

    const everything = JSON.stringify(await t.prisma.activityLog.findMany(), (_k, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v,
    );
    for (const leaked of [secret, 'Shh-1', user.password]) expect(everything).not.toContain(leaked);
    // The PIN is digits only, which can also occur inside a random id: look for it as a value.
    expect(everything).not.toMatch(/["':]\s*9753\b/);
  });
});
