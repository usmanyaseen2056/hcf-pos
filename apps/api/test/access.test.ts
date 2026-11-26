/** Permissions are enforced on the server (CLAUDE.md rule 10). */
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { DiscoveryModule, DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACCESS_KEY } from '../src/auth/access.js';
import { APP_HEADER, createUser, signIn, startTestApp, type TestApp } from './support/app.js';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp({ imports: [DiscoveryModule] });
});
afterAll(async () => {
  await t.close();
});

describe('every API route has an access rule (deny by default)', () => {
  it('lists every route and finds an access rule on each one', () => {
    const discovery = t.app.get(DiscoveryService);
    const scanner = t.app.get(MetadataScanner);
    const reflector = t.app.get(Reflector);
    const routes: string[] = [];
    const missing: string[] = [];
    for (const wrapper of discovery.getControllers()) {
      const instance = wrapper.instance as object | undefined;
      const controller = wrapper.metatype as ((...args: unknown[]) => unknown) | null;
      if (!instance || !controller) continue;
      const proto = Object.getPrototypeOf(instance) as Record<string, unknown>;
      for (const name of scanner.getAllMethodNames(proto)) {
        const handler = proto[name] as (...args: unknown[]) => unknown;
        const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
        if (path === undefined) continue;
        const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as number];
        const route = `${method} ${String(Reflect.getMetadata(PATH_METADATA, controller))}/${path}`;
        routes.push(route);
        if (!reflector.getAllAndOverride(ACCESS_KEY, [handler, controller])) missing.push(route);
      }
    }
    expect(routes.length).toBeGreaterThan(20);
    expect(missing).toEqual([]);
  });
});

describe('what each role may do', () => {
  it('a cashier is refused Settings, Users and the Activity log — even by typing the address', async () => {
    const cashier = t.browser();
    await signIn(cashier, 'ayesha', 'ayesha123');
    for (const path of [
      '/api/settings/business',
      '/api/users',
      '/api/activity',
      '/api/dashboard/owner',
    ]) {
      const res = await cashier.get(path);
      expect(res.status, path).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    }
    const write = await cashier
      .put('/api/settings/discounts')
      .set(APP_HEADER)
      .send({ minProfitPct: '0', belowFloorAction: 'BLOCK' });
    expect(write.status).toBe(403);
    expect((await cashier.get('/api/dashboard')).status).toBe(200);
  });

  it('the Owner may open them; /api/me lists the effective permissions', async () => {
    const owner = t.browser();
    await signIn(owner, 'owner', 'owner123');
    for (const path of [
      '/api/settings/business',
      '/api/users',
      '/api/activity',
      '/api/dashboard/owner',
    ]) {
      expect((await owner.get(path)).status, path).toBe(200);
    }
    const me = await owner.get('/api/me');
    expect(me.body.permissions).toEqual(
      expect.arrayContaining(['SETTINGS_MANAGE', 'SEE_COST_PROFIT']),
    );
  });

  it("a person's own grants and removals change what they may do", async () => {
    const user = await createUser(t.prisma); // Cashier
    const owner = t.browser();
    await signIn(owner, 'owner', 'owner123');
    await owner
      .put(`/api/users/${user.id}/permissions`)
      .set(APP_HEADER)
      .send({ overrides: { SEE_COST_PROFIT: true, SALE_CREATE: false } });

    const browser = t.browser();
    await signIn(browser, user.username, user.password);
    const me = await browser.get('/api/me');
    expect(me.body.permissions).toContain('SEE_COST_PROFIT');
    expect(me.body.permissions).not.toContain('SALE_CREATE');
    expect((await browser.get('/api/dashboard/owner')).status).toBe(200);
  });
});
