import { expect, test } from '@playwright/test';
import { aPlatformAdmin, aUser } from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';
import { recordSessionEvents, sessionEvents } from './support/session-events';

// Two pages of one browser context: the tabs share the origin, the HttpOnly
// cookie, Web Locks and BroadcastChannel.

const NOT_ADMIN = 'This account does not have platform administrator access.';

test.describe('session synchronization between admin tabs', () => {
  test('switches a tab from user A to user B when B signs in in another tab (4)', async ({
    page: tabA,
    context,
  }) => {
    await recordSessionEvents(context);
    const api = new FakeApi(aUser(), [], {
      'admin@example.test': aPlatformAdmin(),
    });
    await api.install(tabA);

    // User A (not an administrator) is signed in in both tabs.
    await signIn(tabA, 'login');
    await expect(tabA.getByRole('alert')).toHaveText(NOT_ADMIN);
    const tabB = await context.newPage();
    await api.install(tabB);
    await tabB.goto('login');
    await expect(tabB.getByRole('alert')).toHaveText(NOT_ADMIN);
    await expect(tabB.locator('.signed-in-account')).toContainText(
      aUser().fullName,
    );

    // User B, an administrator, signs in in tab A: this replaces the session.
    await signIn(tabA, 'login', 'admin@example.test');
    await expect(tabA).toHaveURL(/\/dashboard$/);

    // Tab B re-checked the session through the cookie and now shows user B.
    await expect(tabB).toHaveURL(/\/dashboard$/);
    await expect(tabB.locator('fp-ui-account-menu .account-name')).toHaveText(
      'Platform Operator',
    );
    await expect(tabB.getByText(aUser().fullName)).toHaveCount(0);
    expect(api.logoutBodies).toEqual([]);
    // Only tab A's sign-in as user B (tab B opened after the first one); tab B
    // announced nothing: the switch was the sign-in tab's to announce.
    expect((await sessionEvents(tabB)).map((event) => event['type'])).toEqual([
      'SIGNED_IN',
    ]);
  });

  test('signing out in one admin tab signs out the other', async ({
    page: tabA,
    context,
  }) => {
    const api = new FakeApi(aPlatformAdmin());
    await api.install(tabA);
    await signIn(tabA, 'login');
    await expect(tabA).toHaveURL(/\/dashboard$/);
    const tabB = await context.newPage();
    await api.install(tabB);
    await tabB.goto('users');
    await expect(tabB.getByRole('heading', { level: 1 })).toHaveText('Users');

    await tabA.getByRole('button', { name: /Platform Operator/ }).click();
    await tabA.getByRole('menuitem', { name: 'Sign out' }).click();

    await expect(tabB).toHaveURL(
      /\/login\?reason=signed-out&returnUrl=%2Fusers$/,
    );
    expect(api.logoutBodies).toEqual([{}]);
  });
});
