/**
 * The first-run wizard on a fresh install (base data only, no users): the first Owner is created
 * once, then signs in. Found missing by the Windows install smoke test (2026-12-12): the lock
 * query failed ("Failed to deserialize column of type 'void'") and no test covered it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADER, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;

beforeAll(async () => {
  await useOwnTestDatabase('firstrun');
  t = await startTestApp({ demo: false });
});

afterAll(async () => {
  await t?.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const owner = {
  fullName: 'Shop Owner',
  username: 'owner',
  password: 'Owner-pass-2026',
  workstationName: 'PC-1',
};

describe('first run', () => {
  it('no users yet: the wizard is shown', async () => {
    expect(await t.prisma.user.count()).toBe(0);
    const status = await t.browser().get('/api/setup/status').set(APP_HEADER);
    expect(status.status).toBe(200);
  });

  it('creates the first Owner once; a second try is refused; the Owner signs in', async () => {
    const created = await t.browser().post('/api/setup/owner').set(APP_HEADER).send(owner);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const again = await t
      .browser()
      .post('/api/setup/owner')
      .set(APP_HEADER)
      .send({ ...owner, username: 'second' });
    expect(again.body.code).toBe('SETUP_ALREADY_DONE');
    const agent = t.browser();
    const signIn = await agent
      .post('/api/auth/sign-in')
      .set(APP_HEADER)
      .send({ username: 'owner', password: owner.password });
    expect(signIn.status).toBe(200);
    const me = await agent.get('/api/me').set(APP_HEADER);
    expect(me.body.user.fullName).toBe('Shop Owner');
    expect(me.body.permissions).toContain('SETTINGS_MANAGE');
  });
});
