import { expect, test } from '@playwright/test';
import { aPlatformAdmin, aUser } from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

test.describe('administrator authentication', () => {
  test('signs a platform administrator in and back to the requested page', async ({
    page,
  }) => {
    const api = new FakeApi(aPlatformAdmin());
    await api.install(page);
    await page.goto('users');
    await expect(page).toHaveURL(/\/login\?returnUrl=%2Fusers$/);

    await signIn(page, page.url());

    await expect(page).toHaveURL(/\/users$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Users');
    await expect(page.locator('fp-ui-account-menu .account-name')).toHaveText(
      'Platform Operator',
    );
    expect(api.loginBodies[0]).toMatchObject({
      deviceName: 'FreightPlatform Web Admin',
    });
    // Platform administrators have no implicit organization access.
    expect(api.organizationAuthHeaders).toEqual([]);
  });

  test('keeps a non-admin session, explains it and signs out only on request', async ({
    page,
  }) => {
    const api = new FakeApi(aUser());
    await api.install(page);

    await signIn(page, 'login');

    await expect(page.getByRole('alert')).toHaveText(
      'This account does not have platform administrator access.',
    );
    await expect(page.locator('.signed-in-account')).toContainText(
      'replaces the session that the Portal and Admin share',
    );
    await expect(page).toHaveURL(/\/login$/);
    expect(api.logoutBodies).toEqual([]);

    // A reload finds the same (shared) session; it is still not an administrator.
    await page.goto('dashboard');
    await expect(page).toHaveURL(/\/login\?returnUrl=%2Fdashboard$/);
    await expect(page.getByRole('alert')).toHaveText(
      'This account does not have platform administrator access.',
    );
    expect(api.logoutBodies).toEqual([]);

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    // Local state is cleared first; the logout request follows.
    await expect.poll(() => api.logoutBodies).toEqual([{}]);
  });

  test('signs out from the account menu', async ({ page }) => {
    const api = new FakeApi(aPlatformAdmin());
    await api.install(page);
    await signIn(page, 'login');
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.getByRole('button', { name: /Platform Operator/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();

    await expect(page).toHaveURL(/\/login$/);
    expect(api.logoutBodies).toEqual([{}]);
  });
});
