import { expect, test } from '@playwright/test';
import { anOrganization, aUser } from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const APP_TITLE = 'FreightPlatform Portal';

// The shell is only reachable signed in: sign in through the login page first.
test.beforeEach(async ({ page }) => {
  await new FakeApi(aUser(), [anOrganization()]).install(page);
  await signIn(page, '/login');
  await expect(page).toHaveURL(/\/dashboard$/);
});

test.describe('application shell', () => {
  test('redirects to the dashboard inside the shell', async ({ page }) => {
    await page.goto('/');

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page).toHaveTitle(`Dashboard | ${APP_TITLE}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Dashboard',
    );
    await expect(
      page.getByRole('navigation', { name: 'Main navigation' }),
    ).toBeVisible();
  });

  test('navigates with the sidebar and updates the breadcrumb', async ({
    page,
  }) => {
    await page.goto('/dashboard');

    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Vehicles' })
      .click();

    await expect(page).toHaveURL(/\/vehicles$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Phương tiện',
    );
    await expect(
      page
        .getByRole('navigation', { name: 'Breadcrumb' })
        .locator('[aria-current="page"]'),
    ).toHaveText('Phương tiện');
  });

  test('collapses the desktop sidebar to an icon rail', async ({ page }) => {
    await page.goto('/dashboard');
    const toggle = page.getByRole('button', { name: 'Toggle navigation' });

    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();

    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('aside .label')).toHaveCount(0);
  });

  test('shows the Not Found page for unknown URLs', async ({ page }) => {
    await page.goto('/this-page-does-not-exist');

    await expect(page).toHaveTitle(`Page not found | ${APP_TITLE}`);
    await expect(
      page.getByRole('heading', { name: 'Page not found' }),
    ).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'Main navigation' }),
    ).toBeVisible();
  });

  test('shows the Access Denied page', async ({ page }) => {
    await page.goto('/access-denied');

    await expect(
      page.getByRole('heading', { name: 'Access denied' }),
    ).toBeVisible();
  });
});

test.describe('tablet layout', () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test('uses an off-canvas drawer for navigation', async ({ page }) => {
    await page.goto('/dashboard');
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    const toggle = page.getByRole('button', { name: 'Toggle navigation' });

    await expect(nav).toBeHidden();
    await toggle.click();
    await expect(nav).toBeVisible();

    await nav.getByRole('link', { name: 'Shipments' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Shipments',
    );
    await expect(nav).toBeHidden();
  });

  test('closes the drawer with Escape', async ({ page }) => {
    await page.goto('/dashboard');
    const nav = page.getByRole('navigation', { name: 'Main navigation' });

    await page.getByRole('button', { name: 'Toggle navigation' }).click();
    await expect(nav).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(nav).toBeHidden();
  });
});
