import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADER, createUser, signIn, startTestApp, type TestApp } from './support/app.js';

let t: TestApp;
let owner: ReturnType<TestApp['browser']>;

beforeAll(async () => {
  t = await startTestApp();
  owner = t.browser();
  await signIn(owner, 'owner', 'owner123');
});
afterAll(async () => {
  await t.close();
});

const post = (path: string, body: object = {}) => owner.post(path).set(APP_HEADER).send(body);

describe('Users screen (Owner)', () => {
  it('adds a user who must change the temporary password at first sign-in; it is logged', async () => {
    const res = await post('/api/users', {
      fullName: 'Nadia P.',
      username: 'nadia',
      role: 'Cashier',
      temporaryPassword: 'welcome-2026',
      discountLimitPct: '5',
      canAccessRemote: false,
    });
    expect(res.status).toBe(201);
    const nadia = await t.prisma.user.findUniqueOrThrow({ where: { username: 'nadia' } });
    expect(nadia.mustChangePassword).toBe(true);
    expect(
      await t.prisma.activityLog.count({ where: { action: 'USER_CREATED', entityId: nadia.id } }),
    ).toBe(1);

    const browser = t.browser();
    await signIn(browser, 'nadia', 'welcome-2026');
    expect((await browser.get('/api/dashboard')).body.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });

  it('the four demo users do not have to change their password', async () => {
    const demo = await t.prisma.user.findMany({
      where: { username: { in: ['owner', 'maria', 'ayesha', 'bilal'] } },
    });
    expect(demo.map((u) => u.mustChangePassword)).toEqual([false, false, false, false]);
  });

  it('edits a user and logs before → after', async () => {
    const user = await createUser(t.prisma);
    expect(
      (
        await owner
          .patch(`/api/users/${user.id}`)
          .set(APP_HEADER)
          .send({ discountLimitPct: '12.5' })
      ).status,
    ).toBe(200);
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'USER_UPDATED', entityId: user.id },
    });
    expect(log.details).toMatchObject({ changes: { discountLimitPct: ['10.00', '12.5'] } });
  });

  it("resetting a password ends that user's sessions and forces a new password", async () => {
    const user = await createUser(t.prisma);
    const pc = t.browser();
    await signIn(pc, user.username, user.password);
    expect(
      (await post(`/api/users/${user.id}/reset-password`, { temporaryPassword: 'temporary-99' }))
        .status,
    ).toBe(200);
    expect((await pc.get('/api/me')).status).toBe(401);
    const again = t.browser();
    await signIn(again, user.username, 'temporary-99');
    expect((await again.get('/api/me')).body.mustChangePassword).toBe(true);
  });

  it('deactivating a user ends their sessions; users are never deleted', async () => {
    const user = await createUser(t.prisma);
    const pc = t.browser();
    await signIn(pc, user.username, user.password);
    expect((await post(`/api/users/${user.id}/deactivate`)).status).toBe(200);
    expect((await pc.get('/api/me')).status).toBe(401);
    expect((await signIn(t.browser(), user.username, user.password)).body.code).toBe(
      'INVALID_CREDENTIALS',
    );
    expect(await t.prisma.user.count({ where: { id: user.id } })).toBe(1);
  });

  it('approval PINs are 4–6 digits and only for people who can approve', async () => {
    const cashier = await createUser(t.prisma);
    expect((await post(`/api/users/${cashier.id}/pin`, { pin: '1234' })).body.code).toBe(
      'NOT_AN_APPROVER',
    );
    const maria = await t.prisma.user.findUniqueOrThrow({ where: { username: 'maria' } });
    expect((await post(`/api/users/${maria.id}/pin`, { pin: '12' })).body.code).toBe('PIN_INVALID');
    expect((await post(`/api/users/${maria.id}/pin`, { pin: '1234567' })).body.code).toBe(
      'PIN_INVALID',
    );
    expect((await post(`/api/users/${maria.id}/pin`, { pin: '2468' })).status).toBe(200);
  });
});

describe('the Owner can never be locked out of their own shop', () => {
  it('nobody can deactivate the last active Owner, or make them not an Owner', async () => {
    const theOwner = await t.prisma.user.findUniqueOrThrow({ where: { username: 'owner' } });
    // Other test files may have added Owners; make sure "owner" is the only active one here.
    await t.prisma.user.updateMany({
      where: { id: { not: theOwner.id }, role: { name: 'Owner' } },
      data: { isActive: false },
    });
    const deactivate = await post(`/api/users/${theOwner.id}/deactivate`);
    expect(deactivate.status).toBe(409);
    expect(deactivate.body.code).toBe('LAST_OWNER');
    const demote = await owner
      .patch(`/api/users/${theOwner.id}`)
      .set(APP_HEADER)
      .send({ role: 'Manager' });
    expect(demote.body.code).toBe('LAST_OWNER');
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: theOwner.id } })).isActive).toBe(
      true,
    );
  });

  it("nobody can remove an Owner's settings & users permission", async () => {
    const theOwner = await t.prisma.user.findUniqueOrThrow({ where: { username: 'owner' } });
    const res = await owner
      .put(`/api/users/${theOwner.id}/permissions`)
      .set(APP_HEADER)
      .send({ overrides: { SETTINGS_MANAGE: false } });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('OWNER_KEEPS_SETTINGS');
    expect((await owner.get('/api/users')).status).toBe(200);
  });

  it('with a second active Owner, one of them may be deactivated', async () => {
    const second = await createUser(t.prisma, { role: 'Owner' });
    expect((await post(`/api/users/${second.id}/deactivate`)).status).toBe(200);
  });
});
