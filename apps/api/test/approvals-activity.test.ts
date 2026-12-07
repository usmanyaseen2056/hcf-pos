import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApprovalsService } from '../src/approvals/approvals.service.js';
import {
  APP_HEADER,
  createUser,
  MINUTE,
  signIn,
  startTestApp,
  type TestApp,
} from './support/app.js';

let t: TestApp;
let cashier: ReturnType<TestApp['browser']>;
let cashierId: string;

beforeAll(async () => {
  t = await startTestApp();
  const user = await createUser(t.prisma);
  cashierId = user.id;
  cashier = t.browser();
  await signIn(cashier, user.username, user.password);
});
afterAll(async () => {
  await t.close();
});

const approve = (
  approverId: string,
  pin: string,
  details: Record<string, unknown> = { line: 1, discountPct: '20' },
) =>
  cashier
    .post('/api/approvals')
    .set(APP_HEADER)
    .send({ approverId, pin, action: 'DISCOUNT_OVER_LIMIT', details });

describe('approval PIN', () => {
  it('lists approvers (with a PIN and the approve permission)', async () => {
    const res = await cashier.get('/api/approvals/approvers');
    const names = (res.body as { fullName: string }[]).map((a) => a.fullName);
    expect(names).toEqual(expect.arrayContaining(['Maria S.', 'Owner']));
    expect(names).not.toContain('Ayesha K.');
  });

  it("Maria's PIN gives a one-time token for exactly that action, valid 2 minutes", async () => {
    const maria = await t.prisma.user.findUniqueOrThrow({ where: { username: 'maria' } });
    const res = await approve(maria.id, '2468');
    expect(res.status).toBe(200);
    const approvals = t.app.get(ApprovalsService);
    const details = { line: 1, discountPct: '20' };
    expect(
      approvals.consume(res.body.token as string, 'DISCOUNT_OVER_LIMIT', details, cashierId),
    ).toBe(maria.id);
    expect(() =>
      approvals.consume(res.body.token as string, 'DISCOUNT_OVER_LIMIT', details, cashierId),
    ).toThrow(/used or expired/);

    const other = await approve(maria.id, '2468');
    expect(() =>
      approvals.consume(
        other.body.token as string,
        'DISCOUNT_OVER_LIMIT',
        { line: 2, discountPct: '20' },
        cashierId,
      ),
    ).toThrow();
    const late = await approve(maria.id, '2468');
    t.clock.advance(3 * MINUTE);
    await cashier.get('/api/me'); // keep the screen unlocked
    expect(() =>
      approvals.consume(late.body.token as string, 'DISCOUNT_OVER_LIMIT', details, cashierId),
    ).toThrow();
    expect(
      await t.prisma.activityLog.count({ where: { action: 'APPROVAL_GRANTED', userId: maria.id } }),
    ).toBe(3);
  });

  it('a wrong PIN is refused and logged (without the PIN); 5 wrong PINs block that approver for 15 minutes', async () => {
    const manager = await createUser(t.prisma, { role: 'Manager', pin: '1357' });
    await t.prisma.userPermission.create({
      data: { userId: manager.id, permissionCode: 'APPROVE_DISCOUNT', granted: true },
    });
    for (let i = 0; i < 4; i++)
      expect((await approve(manager.id, '0000')).body.code).toBe('APPROVAL_REFUSED');
    await approve(manager.id, '0000');
    expect((await approve(manager.id, '1357')).body.code).toBe('PIN_BLOCKED');
    t.clock.advance(9 * MINUTE);
    await cashier.get('/api/me');
    t.clock.advance(7 * MINUTE);
    await cashier.post('/api/auth/unlock').set(APP_HEADER).send({ password: 'correct-horse' });
    expect((await approve(manager.id, '1357')).status).toBe(200);
  });

  it('a cashier cannot approve, even with a PIN', async () => {
    const other = await createUser(t.prisma, { pin: '4321' });
    expect((await approve(other.id, '4321')).body.code).toBe('APPROVAL_REFUSED');
  });
});

describe('activity log screen', () => {
  it('searches and filters by user; read-only', async () => {
    const owner = t.browser();
    await signIn(owner, 'owner', 'owner123');
    const all = await owner.get('/api/activity');
    expect(all.status).toBe(200);
    expect((all.body as { entries: unknown[] }).entries.length).toBeGreaterThan(0);

    const refusals = await owner.get('/api/activity').query({ search: 'APPROVAL_REFUSED' });
    const entries = (refusals.body as { entries: { action: string }[] }).entries;
    expect(entries.length).toBeGreaterThanOrEqual(5);
    expect(entries.every((e) => e.action === 'APPROVAL_REFUSED')).toBe(true);

    const mine = await owner.get('/api/activity').query({ userId: cashierId });
    expect(
      (mine.body as { entries: { user: string }[] }).entries.every((e) =>
        e.user.startsWith('Test '),
      ),
    ).toBe(true);
    // There is no endpoint to change or delete entries.
    expect((await owner.delete('/api/activity').set(APP_HEADER)).status).toBe(404);
  });
});

describe('dashboard', () => {
  it('shows real counts and low stock from the sample data', async () => {
    const res = await cashier.get('/api/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.products).toBeGreaterThanOrEqual(8);
    expect(res.body.salesToday).toBe('0.00');
    const lowCodes = (res.body.lowStock as { code: string }[]).map((s) => s.code);
    expect(lowCodes).toEqual(expect.arrayContaining(['MIL-3-CHR']));
  });
});
