import { expect, test, type Page } from '@playwright/test';
import { aPlatformAdmin, aUser } from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const TARGET_ID = '0193a8c0-0000-7000-8000-0000000000c1';
const UNKNOWN_ID = '0193a8c0-0000-7000-8000-0000000000ff';

/** A `UserDto` the lookup can find. */
const target = aUser({
  id: TARGET_ID,
  email: 'carrier@example.test',
  emailVerified: true,
  phoneNumber: '+84901234567',
  fullName: 'Tran Thi B',
});

async function lookUp(page: Page, userId: string) {
  await page.getByLabel('User ID').fill(userId);
  await page.getByRole('button', { name: 'Search' }).click();
}

const result = (page: Page) => page.locator('section.result');

test.describe('user lookup', () => {
  let api: FakeApi;

  test.beforeEach(async ({ page }) => {
    api = new FakeApi(aPlatformAdmin());
    api.users.set(TARGET_ID, target);
    await api.install(page);
    await signIn(page, 'login?returnUrl=%2Fusers');
    await expect(page).toHaveURL(/\/users$/);
  });

  test('shows the account the API returns', async ({ page }) => {
    await lookUp(page, TARGET_ID);

    await expect(
      result(page).getByRole('heading', { name: 'Tran Thi B' }),
    ).toBeVisible();
    await expect(result(page)).toContainText('carrier@example.test (verified)');
    await expect(result(page)).toContainText('+84901234567 (not verified)');
    await expect(result(page)).toContainText('Active');
    expect(api.userLookupAuthHeaders).toHaveLength(1);
    expect(api.userLookupAuthHeaders[0]).toMatch(/^Bearer /);
    // The page is read-only: the only button is Search.
    await expect(page.locator('main button')).toHaveCount(1);
  });

  test('shows "User not found" for an unknown ID', async ({ page }) => {
    await lookUp(page, UNKNOWN_ID);

    await expect(result(page)).toContainText('User not found');
    await expect(result(page).locator('article')).toHaveCount(0);
  });

  test('rejects a malformed ID without asking the API', async ({ page }) => {
    await lookUp(page, 'not-a-user-id');

    await expect(page.getByLabel('User ID')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(page.locator('fp-ui-field-error')).toContainText(
      'Enter a user ID',
    );
    expect(api.userLookupAuthHeaders).toHaveLength(0);
  });

  test('shows "Permission denied" when the API refuses the lookup', async ({
    page,
  }) => {
    api.userLookupFailures.push(403);
    await lookUp(page, TARGET_ID);

    await expect(result(page)).toContainText('Permission denied');
    await expect(result(page).getByRole('button')).toHaveCount(0);
  });

  test('recovers from a failure with Try again', async ({ page }) => {
    api.userLookupFailures.push(503);
    await lookUp(page, TARGET_ID);

    await expect(result(page)).toContainText('The lookup failed');
    await result(page).getByRole('button', { name: 'Try again' }).click();

    await expect(
      result(page).getByRole('heading', { name: 'Tran Thi B' }),
    ).toBeVisible();
    await expect(result(page)).not.toContainText('The lookup failed');
    expect(api.userLookupAuthHeaders).toHaveLength(2);
  });

  test('explains a rate limit with Retry-After and retries', async ({
    page,
  }) => {
    api.userLookupFailures.push(429);
    await lookUp(page, TARGET_ID);

    await expect(result(page)).toContainText('Try again in 30 seconds.');
    await result(page).getByRole('button', { name: 'Try again' }).click();

    await expect(
      result(page).getByRole('heading', { name: 'Tran Thi B' }),
    ).toBeVisible();
  });

  test('clears the previous account when a new lookup returns nothing', async ({
    page,
  }) => {
    await lookUp(page, TARGET_ID);
    await expect(
      result(page).getByRole('heading', { name: 'Tran Thi B' }),
    ).toBeVisible();

    await lookUp(page, UNKNOWN_ID);

    await expect(result(page)).toContainText('User not found');
    await expect(result(page)).not.toContainText('Tran Thi B');
  });
});

test('an administrator without IDENTITY.USER.READ is denied the page', async ({
  page,
}) => {
  const api = new FakeApi(aPlatformAdmin({ permissions: [] }));
  await api.install(page);
  await signIn(page, 'login');
  await expect(page).toHaveURL(/\/dashboard$/);

  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Users' })
    .click();

  await expect(page).toHaveURL(/\/access-denied$/);
  await expect(
    page.getByRole('heading', { name: 'Access denied' }),
  ).toBeVisible();
  expect(api.userLookupAuthHeaders).toHaveLength(0);
});
