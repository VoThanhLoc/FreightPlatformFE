import { BrowserContext, expect, Page, test } from '@playwright/test';
import { anOrganization, aUser } from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';
import {
  authSettled,
  currentSequence,
  emulateVisibility,
  anotherTabsEvent,
  postSessionMessage,
  recordSessionEvents,
  removeBroadcastChannel,
  sessionEvents,
  setHidden,
} from './support/session-events';

// Real multi-tab behaviour: two pages of one browser context share the origin,
// the HttpOnly cookie, localStorage, Web Locks and BroadcastChannel, as two
// tabs of one browser do.

const userA = aUser();
const userB = aUser({
  id: '0193a8c0-0000-7000-8000-0000000000a3',
  email: 'planner@example.test',
  fullName: 'Tran Thi B',
});
const acme = anOrganization({
  id: 'org-acme',
  organizationName: 'Acme Logistics',
});

const accountName = (page: Page) =>
  page.locator('fp-ui-account-menu .account-name');

async function openTab(
  context: BrowserContext,
  api: FakeApi,
  url: string,
): Promise<Page> {
  const page = await context.newPage();
  await api.install(page);
  await page.goto(url);
  return page;
}

async function signOutFromMenu(page: Page, name: string) {
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
}

test.describe('session synchronization between tabs', () => {
  let api: FakeApi;

  test.beforeEach(async ({ page, context }) => {
    await recordSessionEvents(context);
    api = new FakeApi(userA, [acme], { 'planner@example.test': userB });
    await api.install(page);
  });

  test('signing in in one tab signs in a tab waiting on the login page (1)', async ({
    page: tabA,
    context,
  }) => {
    const tabB = await openTab(context, api, '/vehicles');
    await expect(tabB).toHaveURL(/\/login\?returnUrl=%2Fvehicles$/);

    await signIn(tabA, '/login');
    await expect(tabA).toHaveURL(/\/dashboard$/);

    // Tab B checked the session through the cookie and went where it was going.
    await expect(tabB).toHaveURL(/\/vehicles$/);
    await expect(accountName(tabB)).toHaveText(userA.fullName);
    expect(api.loginBodies).toHaveLength(1);
    expect(api.refreshBodies).toEqual([{}]);
  });

  test('signing out in one tab signs out the other at once, with one logout request (2, 9)', async ({
    page: tabA,
    context,
  }) => {
    await signIn(tabA);
    await expect(tabA).toHaveURL(/\/dashboard$/);
    const tabB = await openTab(context, api, '/shipments');
    await expect(accountName(tabB)).toHaveText(userA.fullName);

    await signOutFromMenu(tabA, userA.fullName);

    await expect(tabA).toHaveURL(/\/login$/);
    await expect(tabB).toHaveURL(
      /\/login\?reason=signed-out&returnUrl=%2Fshipments$/,
    );
    await expect(tabB.getByRole('status')).toContainText(
      'You signed out in another tab or window',
    );
    expect(api.logoutBodies).toEqual([{}]);
    // Tab B asked nothing of the API after the sign-out.
    const refreshes = api.refreshBodies.length;
    await tabB.goto('/vehicles');
    await expect(tabB).toHaveURL(/\/login\?returnUrl=%2Fvehicles$/);
    expect(api.refreshBodies).toHaveLength(refreshes);
  });

  test('a session found ended in one tab ends the other without requests (3)', async ({
    page: tabA,
    context,
  }) => {
    await signIn(tabA);
    await expect(tabA).toHaveURL(/\/dashboard$/);
    const tabB = await openTab(context, api, '/tracking');
    await expect(accountName(tabB)).toHaveText(userA.fullName);
    const refreshesBefore = api.refreshBodies.length;

    api.revokeSession = true; // revoked on the server (e.g. by an administrator)
    await tabA.reload(); // tab A's refresh-token is answered 401

    await expect(tabA).toHaveURL(/\/login/);
    await expect(tabB).toHaveURL(
      /\/login\?reason=session-expired&returnUrl=%2Ftracking$/,
    );
    expect(api.refreshBodies).toHaveLength(refreshesBefore + 1); // tab A's only
    expect(api.logoutBodies).toEqual([]);
  });

  test("user A's tab shows user B after B signs in elsewhere, never A's state (4)", async ({
    page: tabA,
    context,
  }) => {
    await signIn(tabA);
    await expect(accountName(tabA)).toHaveText(userA.fullName);
    await expect(
      tabA.locator('fp-ui-account-menu .account-organization'),
    ).toHaveText('Acme Logistics');
    const tabB = await openTab(context, api, '/vehicles');
    await expect(accountName(tabB)).toHaveText(userA.fullName);

    await signOutFromMenu(tabA, userA.fullName);
    await expect(tabB).toHaveURL(/\/login\?reason=signed-out/);
    await signIn(tabA, '/login', 'planner@example.test');
    await expect(accountName(tabA)).toHaveText(userB.fullName);

    await expect(tabB).toHaveURL(/\/vehicles$/);
    await expect(accountName(tabB)).toHaveText(userB.fullName);
    const headers = api.organizationAuthHeaders;
    expect(headers.every((header) => header?.startsWith('Bearer '))).toBe(true);
  });

  test('ignores stale, duplicate and malformed messages (5, 6)', async ({
    page: tabA,
    context,
  }) => {
    await signIn(tabA);
    await expect(tabA).toHaveURL(/\/dashboard$/);
    const tabB = await openTab(context, api, '/vehicles');
    await expect(accountName(tabB)).toHaveText(userA.fullName);
    const refreshes = api.refreshBodies.length;

    const latest = await currentSequence(tabA);
    expect(latest).toBeGreaterThan(1);

    // Delayed: a sign-out numbered before the current session's changes.
    await postSessionMessage(tabA, {
      v: 2,
      type: 'SIGNED_OUT',
      id: 'delayed-sign-out',
      sender: 'old-tab',
      seq: 1,
    });
    // Same number as the latest change: not newer, so ignored too.
    await postSessionMessage(tabA, {
      v: 2,
      type: 'SESSION_ENDED',
      id: 'not-newer',
      sender: 'old-tab',
      seq: latest,
    });
    // Malformed: an unknown shape, a token where none may be, a version 1
    // (time-ordered) message, and a missing or invalid sequence number.
    for (const malformed of [
      { type: 'SIGNED_OUT' },
      {
        v: 2,
        type: 'SIGNED_OUT',
        id: 'with-token',
        sender: 'evil-tab',
        seq: latest + 100,
        accessToken: 'eyJ.forged',
      },
      {
        v: 1,
        type: 'SIGNED_OUT',
        id: 'legacy',
        sender: 'old-tab',
        at: Date.now() + 60_000,
      },
      { v: 2, type: 'SIGNED_OUT', id: 'no-seq', sender: 'evil-tab' },
      {
        v: 2,
        type: 'SIGNED_OUT',
        id: 'bad-seq',
        sender: 'evil-tab',
        seq: '999',
      },
    ]) {
      await postSessionMessage(tabA, malformed);
    }
    // Duplicate: the same sign-in twice is checked once in each tab.
    const signedIn = {
      v: 2,
      type: 'SIGNED_IN',
      id: 'duplicate-sign-in',
      sender: 'other-tab',
      seq: latest + 1,
    };
    await postSessionMessage(tabA, signedIn);
    await postSessionMessage(tabA, signedIn);

    await expect.poll(() => api.refreshBodies.length).toBe(refreshes + 2); // one per tab
    await authSettled(tabA);
    await authSettled(tabB);
    expect(api.refreshBodies).toHaveLength(refreshes + 2);
    await expect(tabA).toHaveURL(/\/dashboard$/);
    await expect(tabB).toHaveURL(/\/vehicles$/);
    await expect(accountName(tabB)).toHaveText(userA.fullName);
    expect(api.logoutBodies).toEqual([]);
  });

  test('messages carry no token, cookie, session id or user data (7)', async ({
    page: tabA,
    context,
  }) => {
    const tabB = await openTab(context, api, '/login');
    await signIn(tabA, '/login');
    await expect(accountName(tabB)).toHaveText(userA.fullName);
    await signOutFromMenu(tabA, userA.fullName);
    await expect(tabB).toHaveURL(/\/login\?reason=signed-out/);

    const events = await sessionEvents(tabB);
    expect(events.map((event) => event['type'])).toEqual([
      'SIGNED_IN',
      'SIGNED_OUT',
    ]);
    for (const event of events) {
      expect(Object.keys(event).sort()).toEqual([
        'id',
        'sender',
        'seq',
        'type',
        'v',
      ]);
    }
    const text = JSON.stringify(events);
    const cookies = (await context.cookies()).map((cookie) => cookie.value);
    for (const secret of [
      ...api.issuedTokens,
      ...cookies,
      'eyJ',
      'rt-',
      userA.id,
      userA.email,
      userA.fullName,
      '0193a8c0-0000-7000-8000-0000000000b1', // the session id
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});

test.describe('without BroadcastChannel (8)', () => {
  test('each tab keeps working on its own and learns of changes on its next refresh', async ({
    page: tabA,
    context,
  }) => {
    await removeBroadcastChannel(context);
    const api = new FakeApi(userA, [acme]);
    await api.install(tabA);
    await signIn(tabA);
    await expect(tabA).toHaveURL(/\/dashboard$/);
    const tabB = await openTab(context, api, '/vehicles');
    await expect(accountName(tabB)).toHaveText(userA.fullName);
    expect(await tabB.evaluate(() => typeof window.BroadcastChannel)).toBe(
      'undefined',
    );

    await signOutFromMenu(tabA, userA.fullName);
    await expect(tabA).toHaveURL(/\/login$/);
    expect(api.logoutBodies).toEqual([{}]);

    // Not told: tab B still shows its state until it asks the API.
    await authSettled(tabB);
    await expect(tabB).toHaveURL(/\/vehicles$/);
    await expect(accountName(tabB)).toHaveText(userA.fullName);
    await tabB.reload();
    await expect(tabB).toHaveURL(/\/login\?returnUrl=%2Fvehicles$/);
  });
});

test.describe('a pending request of user A during a switch to user B (10)', () => {
  // Portal only: it is the app that sends protected requests (Admin sends
  // none yet), and the guarantee comes from the shared interceptor, session
  // and organization context, which both apps use unchanged.
  test("is dropped, never retried with B's token, and never reaches B's state", async ({
    page: tabA,
    context,
  }) => {
    await recordSessionEvents(context);
    const acmeOfA = anOrganization({
      id: 'org-acme',
      organizationName: 'Acme Logistics (user A)',
    });
    const globexOfB = anOrganization({
      id: 'org-globex',
      organizationName: 'Globex Freight (user B)',
    });
    const api = new FakeApi(
      userA,
      [],
      { 'planner@example.test': userB },
      { [userA.id]: [acmeOfA], [userB.id]: [globexOfB] },
    );
    await api.install(tabA);
    const organization = tabA.locator(
      'fp-ui-account-menu .account-organization',
    );

    // 1. Tab A is signed in as user A.
    await signIn(tabA);
    await expect(organization).toHaveText(acmeOfA.organizationName);

    // Tab B shows the sign-in page: in the Portal a signed-in tab cannot open
    // it (guest-only route), so here tab B's own session check could not
    // reach the service (503) and its session is unknown.
    const tabB = await context.newPage();
    await api.install(tabB);
    await tabB.route(
      '**/api/auth/refresh-token',
      (route) =>
        route.fulfill({
          status: 503,
          contentType: 'application/problem+json',
          json: { status: 503 },
        }),
      { times: 1 },
    );
    await tabB.goto('/vehicles');
    await expect(tabB).toHaveURL(/\/login\?reason=unavailable/);

    // 2-3. Tab A starts a protected request of user A (its memberships, on a
    // page load), and the network holds it.
    const membershipOwners: (string | null)[] = [];
    let release: (() => Promise<void>) | null = null;
    let heldArrived!: () => void;
    const held = new Promise<void>((resolve) => (heldArrived = resolve));
    const isMemberships = (url: URL) => url.pathname === '/api/organizations';
    await tabA.route(isMemberships, async (route) => {
      const owner = api.ownerOf(route.request().headers()['authorization']);
      membershipOwners.push(owner);
      if (owner === userA.id && !release) {
        release = () =>
          route.fulfill({
            json: {
              items: [acmeOfA],
              page: 1,
              pageSize: 100,
              totalCount: 1,
            },
          });
        heldArrived();
        return;
      }
      await route.fallback();
    });
    const failedMemberships: string[] = [];
    tabA.on('requestfailed', (request) => {
      if (new URL(request.url()).pathname === '/api/organizations') {
        failedMemberships.push(request.failure()?.errorText ?? 'failed');
      }
    });
    await tabA.reload();
    await held;
    await expect(tabA.locator('fp-ui-account-menu .account-name')).toHaveText(
      userA.fullName,
    );

    // 4. Tab B signs in as user B (this replaces the browser's session).
    await tabB
      .getByLabel('E-mail or phone number')
      .fill('planner@example.test');
    await tabB.getByLabel('Password').fill('Correct-horse-42');
    await tabB.getByRole('button', { name: 'Sign in' }).click();
    await expect(tabB).toHaveURL(/\/vehicles$/);

    // 5. Tab A re-checks through the refresh cookie and switches to user B.
    await expect(tabA.locator('fp-ui-account-menu .account-name')).toHaveText(
      userB.fullName,
    );
    await expect(organization).toHaveText(globexOfB.organizationName);
    // User A's request was dropped by the switch, while still pending.
    await expect.poll(() => failedMemberships).toEqual(['net::ERR_ABORTED']);

    // 6. The network now answers user A's request.
    const releaseHeld = release as unknown as () => Promise<void>;
    // (Playwright accepts the answer even though the page dropped the request.)
    await releaseHeld();
    await authSettled(tabA);

    // Nothing of user A reaches user B's state or page.
    await expect(organization).toHaveText(globexOfB.organizationName);
    await expect(
      tabA.getByText(acmeOfA.organizationName, { exact: false }),
    ).toHaveCount(0);
    await tabA.getByRole('button', { name: /Tran Thi B/ }).click();
    await expect(
      tabA.getByRole('menuitem', { name: acmeOfA.organizationName }),
    ).toHaveCount(0);
    await expect(
      tabA.getByRole('menuitem', { name: globexOfB.organizationName }),
    ).toBeVisible();
    await tabA.keyboard.press('Escape');
    // The request was never sent again, with any token: one request of user A
    // (the held one) and one of user B (B's own memberships).
    expect(membershipOwners).toEqual([userA.id, userB.id]);

    // No token or session secret went through BroadcastChannel.
    const text = JSON.stringify(await sessionEvents(tabA));
    for (const secret of [
      ...api.issuedTokens,
      'eyJ',
      'rt-',
      userA.id,
      userB.id,
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});

test.describe('a hidden tab', () => {
  test('re-checks once when shown, however many events it missed, and reaches the latest session', async ({
    page: tabA,
    context,
  }) => {
    await emulateVisibility(context);
    await recordSessionEvents(context);
    const api = new FakeApi(userA, [acme], { 'planner@example.test': userB });
    await api.install(tabA);
    await signIn(tabA);
    await expect(accountName(tabA)).toHaveText(userA.fullName);
    const tabB = await openTab(context, api, '/vehicles');
    await expect(accountName(tabB)).toHaveText(userA.fullName);

    // Count (and, when asked, hold) tab B's refresh-token requests.
    let tabBRefreshes = 0;
    let gate: Promise<void> | null = null;
    let openGate: () => void = () => undefined;
    await tabB.route('**/api/auth/refresh-token', async (route) => {
      tabBRefreshes++;
      await gate;
      await route.fallback();
    });
    const signInEvents = async () =>
      (await sessionEvents(tabB)).filter(
        (event) => event['type'] === 'SIGNED_IN',
      ).length;

    await setHidden(tabB, true);

    // A sign-out clears the hidden tab at once: that needs no request.
    await signOutFromMenu(tabA, userA.fullName);
    await expect(tabB).toHaveURL(
      /\/login\?reason=signed-out&returnUrl=%2Fvehicles$/,
    );

    // Two sign-ins while hidden: user B in tab A, then one from another tab.
    await signIn(tabA, '/login', 'planner@example.test');
    await expect(accountName(tabA)).toHaveText(userB.fullName);
    await postSessionMessage(tabA, await anotherTabsEvent(tabA, 'SIGNED_IN'));
    await expect.poll(signInEvents).toBe(2);
    await authSettled(tabB);
    expect(tabBRefreshes).toBe(0); // told, but not checking while hidden

    // A sign-in numbered now, whose event will arrive late, while the re-check
    // runs (a change made while the re-check holds the lock is impossible).
    const delayed = await anotherTabsEvent(tabA, 'SIGNED_IN');

    // Shown: one re-check, held by the network while it runs.
    gate = new Promise<void>((resolve) => (openGate = resolve));
    await setHidden(tabB, false);
    await expect.poll(() => tabBRefreshes).toBe(1);

    // While it runs: hidden and shown again, and another sign-in event.
    await setHidden(tabB, true);
    await setHidden(tabB, false);
    await postSessionMessage(tabA, delayed);
    await expect.poll(signInEvents).toBe(3);
    openGate();

    // The tab reaches the latest session (user B) and goes where it was.
    await expect(tabB).toHaveURL(/\/vehicles$/);
    await expect(accountName(tabB)).toHaveText(userB.fullName);
    await authSettled(tabB);
    expect(tabBRefreshes).toBe(1); // the running check was not duplicated
  });
});
