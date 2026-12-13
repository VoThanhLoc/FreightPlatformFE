import { expect, test } from '@playwright/test';
import { anOrganization, aUser } from '@freight-platform/models/testing';
import { FakeApi, REFRESH_COOKIE, signIn } from './support/fake-api';

const user = aUser();
const acme = anOrganization({
  id: 'org-acme',
  organizationName: 'Acme Logistics',
});
const globex = anOrganization({
  id: 'org-globex',
  organizationName: 'Globex Freight',
});

test.describe('authentication', () => {
  let api: FakeApi;

  test.beforeEach(async ({ page }) => {
    api = new FakeApi(user, [acme, globex]);
    await api.install(page);
  });

  test('sends signed-out users to the login page and back after sign-in', async ({
    page,
  }) => {
    await page.goto('/vehicles');
    await expect(page).toHaveURL(/\/login\?returnUrl=%2Fvehicles$/);

    await signIn(page, page.url());

    await expect(page).toHaveURL(/\/vehicles$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Phương tiện',
    );
    expect(api.loginBodies).toEqual([
      {
        identifier: 'dispatcher@example.test',
        password: 'Correct-horse-42',
        deviceName: 'FreightPlatform Web Portal',
      },
    ]);
  });

  test('shows the account and active organization, and calls the API with the access token', async ({
    page,
  }) => {
    await signIn(page);

    const account = page.locator('fp-ui-account-menu');
    await expect(account.locator('.account-name')).toHaveText(user.fullName);
    await expect(account.locator('.account-organization')).toHaveText(
      'Acme Logistics',
    );
    expect(api.organizationAuthHeaders[0]).toMatch(/^Bearer ey/);
  });

  test('switches organization and keeps the choice after a reload', async ({
    page,
  }) => {
    await signIn(page);
    await page.getByRole('button', { name: /Nguyen Van A/ }).click();
    await page.getByRole('menuitem', { name: 'Globex Freight' }).click();

    const organization = page.locator(
      'fp-ui-account-menu .account-organization',
    );
    await expect(organization).toHaveText('Globex Freight');

    await page.reload();
    await expect(organization).toHaveText('Globex Freight');
  });

  test('does not call the API at startup when no session may exist', async ({
    page,
  }) => {
    await page.goto('/vehicles');

    await expect(page).toHaveURL(/\/login\?returnUrl=%2Fvehicles$/);
    expect(api.refreshBodies).toEqual([]);
  });

  test('keeps the session across a reload through the HttpOnly cookie, storing no token', async ({
    page,
    context,
  }) => {
    await signIn(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Dashboard',
    );
    const stored = () =>
      page.evaluate(() =>
        JSON.stringify({ ...sessionStorage, ...localStorage }),
      );
    const cookie = (await context.cookies()).find(
      (c) => c.name === REFRESH_COOKIE,
    );
    expect(cookie).toMatchObject({ httpOnly: true, path: '/api/auth' });
    expect(await page.evaluate(() => document.cookie)).not.toContain(
      REFRESH_COOKIE,
    );

    await page.reload();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Dashboard',
    );
    expect(api.refreshBodies).toEqual([{}]);
    const storage = await stored();
    expect(storage).not.toContain('rt-'); // refresh token
    expect(storage).not.toContain('eyJ'); // access token
    expect(JSON.parse(storage)).toMatchObject({ 'fp.session-may-exist': '1' });
  });

  test('shares the browser session with a new tab', async ({
    page,
    context,
  }) => {
    await signIn(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Dashboard',
    );

    const other = await context.newPage();
    await api.install(other);
    await other.goto('/vehicles');

    await expect(other).toHaveURL(/\/vehicles$/);
    await expect(other.locator('fp-ui-account-menu .account-name')).toHaveText(
      user.fullName,
    );
    // The first tab keeps working with the rotated cookie.
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test('signs out with {} in browser mode and stays signed out after a reload', async ({
    page,
    context,
  }) => {
    await signIn(page);
    await page.getByRole('button', { name: /Nguyen Van A/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();

    await expect(page).toHaveURL(/\/login$/);
    expect(api.logoutBodies).toEqual([{}]);
    expect(
      (await context.cookies()).some((c) => c.name === REFRESH_COOKIE),
    ).toBe(false);

    await page.reload();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login\?returnUrl=%2Fdashboard$/);
  });

  test('treats an unreachable service as unknown, not as signed out', async ({
    page,
  }) => {
    await signIn(page);
    await expect(page).toHaveURL(/\/dashboard$/);

    api.refreshFailure = 503;
    await page.reload();

    await expect(page).toHaveURL(
      /\/login\?reason=unavailable&returnUrl=%2Fdashboard$/,
    );
    await expect(page.getByRole('status')).toContainText(
      "couldn't check your session",
    );
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(api.logoutBodies).toEqual([]);

    // The session was kept: once the service answers, it is found again.
    api.refreshFailure = null;
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test('returns to the login page when the session was revoked on the server', async ({
    page,
  }) => {
    await signIn(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Dashboard',
    );

    api.revokeSession = true;
    await page.reload();

    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });

  test('shows a failed sign-in without revealing whether the account exists', async ({
    page,
  }) => {
    await page.route('**/api/auth/login', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/problem+json',
        json: { status: 401, errorCode: 'Auth.InvalidCredentials' },
      }),
    );
    await signIn(page, '/login');

    await expect(page.getByRole('alert')).toHaveText(
      /identifier or password is incorrect, or the account is temporarily locked/,
    );
    await expect(page.getByLabel('Password')).toHaveValue('');
  });
});
