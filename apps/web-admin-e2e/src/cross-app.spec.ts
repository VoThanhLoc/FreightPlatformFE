import { expect, Page, test } from '@playwright/test';
import { aPlatformAdmin, aUser } from '@freight-platform/models/testing';
import { FakeApi, REFRESH_COOKIE, signIn } from './support/fake-api';
import {
  recordSessionEvents,
  SEQUENCE_KEY,
  sessionEvents,
} from './support/session-events';

// Portal and Admin in two tabs of one browser context, in the same-origin
// development topology: Portal at /, Admin at /admin/, the API at /api, all on
// http://localhost:4200. They share the HttpOnly cookie, localStorage,
// Web Locks and BroadcastChannel, as in production.

const userA = aUser(); // not an administrator
const admin = aPlatformAdmin(); // "user B"

test.describe('Portal and Admin on one origin', () => {
  let api: FakeApi;
  let visited: string[];

  /** The shared origin, from Admin's base URL (http://localhost:4200/admin/). */
  const originOf = (baseURL: string | undefined) => {
    if (!baseURL?.endsWith('/admin/')) {
      throw new Error('Needs Admin under /admin/ (same-origin topology).');
    }
    return new URL(baseURL).origin;
  };

  /** A Portal URL: the Portal is served at the origin's root. */
  const portalUrl = (path: string, baseURL: string | undefined) =>
    new URL(path, originOf(baseURL)).toString();

  async function track(page: Page) {
    await api.install(page);
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        visited.push(frame.url());
      }
    });
  }

  const portalAccount = (page: Page) =>
    page.locator('fp-ui-account-menu .account-name');
  const adminAccount = (page: Page) =>
    page.locator('fp-ui-account-menu .account-name');

  test.beforeEach(async ({ context }) => {
    await recordSessionEvents(context);
    api = new FakeApi(userA, [], { 'admin@example.test': admin });
    visited = [];
  });

  test('Admin recognizes a session signed in on the Portal (1, 4, 5)', async ({
    page: adminTab,
    context,
    baseURL,
  }) => {
    await track(adminTab);
    await adminTab.goto('login');
    await expect(
      adminTab.getByRole('heading', { name: 'Sign in' }),
    ).toBeVisible();

    const portal = await context.newPage();
    await track(portal);
    await signIn(portal, portalUrl('/login', baseURL), 'admin@example.test');
    await expect(portalAccount(portal)).toHaveText(admin.fullName);

    // The open Admin tab was told and re-checked the session through the cookie.
    await expect(adminTab).toHaveURL(/\/admin\/dashboard$/);
    await expect(adminAccount(adminTab)).toHaveText(admin.fullName);

    // A new Admin tab finds the session without signing in (shared hint and cookie).
    const cookieSent: string[] = [];
    const another = await context.newPage();
    await track(another);
    another.on('request', async (request) => {
      if (new URL(request.url()).pathname === '/api/auth/refresh-token') {
        const cookie = (await request.allHeaders())['cookie'] ?? '';
        cookieSent.push(
          cookie.match(/FreightPlatform\.Refresh=([^;]+)/)?.[1] ?? '',
        );
      }
    });
    const jar = () =>
      context
        .cookies()
        .then((all) => all.filter((c) => c.name === REFRESH_COOKIE));
    const before = await jar();
    await another.goto('users');
    await expect(another.getByRole('heading', { level: 1 })).toHaveText(
      'Users',
    );
    await expect.poll(() => cookieSent.length).toBe(1);

    // (5) One cookie for both apps: Admin sent the one the Portal's sign-in set
    // (rotated since by the Admin tab's re-check), host-only, HttpOnly, /api/auth.
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({
      domain: 'localhost',
      path: '/api/auth',
      httpOnly: true,
    });
    const after = await jar();
    expect(after).toHaveLength(1);
    expect(cookieSent[0]).toBe(before[0].value);

    // (4) One origin, one session hint and one change counter.
    const state = (page: Page) =>
      page.evaluate(
        (key) => ({
          origin: location.origin,
          sequence: localStorage.getItem(key),
          hint: localStorage.getItem('fp.session-may-exist'),
        }),
        SEQUENCE_KEY,
      );
    const [portalState, adminState] = await Promise.all([
      state(portal),
      state(another),
    ]);
    expect(portalState.origin).toBe(originOf(baseURL));
    expect(adminState).toEqual(portalState);
    expect(Number(portalState.sequence)).toBeGreaterThan(0);
    expect(portalState.hint).toBe('1');
  });

  test('signing out in Admin signs out the Portal tab (2)', async ({
    page: adminTab,
    context,
    baseURL,
  }) => {
    await track(adminTab);
    await signIn(adminTab, 'login', 'admin@example.test');
    await expect(adminTab).toHaveURL(/\/admin\/dashboard$/);
    const portal = await context.newPage();
    await track(portal);
    await portal.goto(portalUrl('/vehicles', baseURL));
    await expect(portalAccount(portal)).toHaveText(admin.fullName);

    // Admin signs out locally first and calls logout in the background: wait
    // for its response, so the fake API has finished deleting the cookie.
    const loggedOut = adminTab.waitForResponse((response) =>
      response.url().endsWith('/api/auth/logout'),
    );
    await adminTab.getByRole('button', { name: /Platform Operator/ }).click();
    await adminTab.getByRole('menuitem', { name: 'Sign out' }).click();
    expect((await loggedOut).status()).toBe(204);

    await expect(adminTab).toHaveURL(/\/admin\/login$/);
    await expect(portal).toHaveURL(
      /:\d+\/login\?reason=signed-out&returnUrl=%2Fvehicles$/,
    );
    expect(api.logoutBodies).toEqual([{}]); // one logout, from Admin
    expect(
      (await context.cookies()).some((c) => c.name === REFRESH_COOKIE),
    ).toBe(false);
    expect(
      await portal.evaluate(() => localStorage.getItem('fp.session-may-exist')),
    ).toBeNull();
  });

  test('the Portal switches to user B when Admin signs in as B (3, 6)', async ({
    page: adminTab,
    context,
    baseURL,
  }) => {
    const portal = await context.newPage();
    await track(portal);
    await signIn(portal, portalUrl('/login', baseURL)); // user A
    await expect(portalAccount(portal)).toHaveText(userA.fullName);

    await track(adminTab);
    await adminTab.goto('login'); // user A is not an administrator
    await expect(adminTab.getByRole('alert')).toHaveText(
      'This account does not have platform administrator access.',
    );

    await signIn(adminTab, 'login', 'admin@example.test'); // user B
    await expect(adminTab).toHaveURL(/\/admin\/dashboard$/);

    await expect(portalAccount(portal)).toHaveText(admin.fullName);
    await expect(portal.getByText(userA.fullName)).toHaveCount(0);
    expect(api.logoutBodies).toEqual([]);

    // (6) No token anywhere the page or other tabs could read it.
    const secrets = [...api.issuedTokens, 'eyJ'];
    for (const page of [portal, adminTab]) {
      const storage = await page.evaluate(() =>
        JSON.stringify({
          local: { ...localStorage },
          session: { ...sessionStorage },
        }),
      );
      for (const secret of secrets) {
        expect(storage).not.toContain(secret);
      }
    }
    const events = JSON.stringify([
      ...(await sessionEvents(portal)),
      ...(await sessionEvents(adminTab)),
    ]);
    expect(events).toContain('SIGNED_IN');
    for (const secret of [...secrets, 'rt-', userA.id, admin.id]) {
      expect(events).not.toContain(secret);
    }
    expect(visited.length).toBeGreaterThan(0);
    for (const url of visited) {
      for (const secret of [...secrets, 'rt-']) {
        expect(url).not.toContain(secret);
      }
    }
  });
});
