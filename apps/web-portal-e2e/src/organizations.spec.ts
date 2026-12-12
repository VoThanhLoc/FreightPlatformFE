import { expect, test, type Page } from '@playwright/test';
import {
  aMembership,
  anOrganization,
  aUser,
} from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const acme = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000a001',
  organizationCode: 'ACME',
  organizationName: 'Acme Logistics',
  organizationType: 'TRANSPORT_COMPANY',
  membership: aMembership(['OWNER']),
});
const globex = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000a002',
  organizationCode: 'GLOBEX',
  organizationName: 'Globex Freight',
  organizationType: 'SHIPPER',
  status: 'SUSPENDED',
  membership: aMembership(['DRIVER']),
});
/** A membership whose roles grant nothing here. */
const initech = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000a003',
  organizationCode: 'INITECH',
  organizationName: 'Initech',
  organizationType: 'OTHER',
  membership: { memberId: 'member-x', roles: ['AUDITOR'], permissions: [] },
});

const rowOf = (page: Page, name: string) =>
  page.getByRole('row').filter({ hasText: name });

async function openList(page: Page, api: FakeApi, url = '/organizations') {
  await api.install(page);
  await signIn(page, `/login?returnUrl=${encodeURIComponent(url)}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tổ chức');
}

test.describe('organization list', () => {
  test('lists the user’s organizations with type, role and status', async ({
    page,
  }) => {
    await openList(page, new FakeApi(aUser(), [acme, globex, initech]));

    await expect(page).toHaveTitle('Tổ chức | FreightPlatform Portal');
    await expect(page.getByRole('row')).toHaveCount(4);
    await expect(rowOf(page, 'Acme Logistics')).toContainText(
      'Công ty vận tải',
    );
    await expect(rowOf(page, 'Acme Logistics')).toContainText('Chủ sở hữu');
    await expect(rowOf(page, 'Acme Logistics')).toContainText('Đang làm việc');
    await expect(rowOf(page, 'Globex Freight')).toContainText('Tạm ngưng');
    await expect(page.getByText('3 tổ chức')).toBeVisible();
  });

  test('offers View only where the membership allows reading the organization', async ({
    page,
  }) => {
    await openList(page, new FakeApi(aUser(), [acme, globex, initech]));

    await expect(rowOf(page, 'Initech').getByRole('link')).toHaveCount(0);
    await rowOf(page, 'Globex Freight')
      .getByRole('link', { name: 'Xem Globex Freight' })
      .click();

    await expect(page).toHaveURL(new RegExp(`/organizations/${globex.id}$`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Globex Freight',
    );
    // Opening another organization does not change the active one (B1).
    await expect(page.locator('.account-organization')).toHaveText(
      'Acme Logistics',
    );
  });

  test('filters by type through the URL', async ({ page }) => {
    const api = new FakeApi(aUser(), [acme, globex, initech]);
    await openList(page, api);

    await page.getByLabel('Loại tổ chức').selectOption('SHIPPER');

    await expect(page).toHaveURL(/\/organizations\?type=SHIPPER$/);
    await expect(page.getByRole('row')).toHaveCount(2);
    await expect(rowOf(page, 'Globex Freight')).toBeVisible();
    expect(api.organizationListQueries).toContain(
      '?type=SHIPPER&page=1&pageSize=20',
    );

    await page.reload();
    await expect(page.getByLabel('Loại tổ chức')).toHaveValue('SHIPPER');
    await expect(page.getByRole('row')).toHaveCount(2);
  });

  test('accepts a lowercase, padded type in the URL, as the API does', async ({
    page,
  }) => {
    const api = new FakeApi(aUser(), [acme, globex, initech]);
    await openList(page, api, '/organizations?type=%20shipper%20');

    await expect(page.getByLabel('Loại tổ chức')).toHaveValue('SHIPPER');
    await expect(page.getByRole('row')).toHaveCount(2);
    await expect(rowOf(page, 'Globex Freight')).toBeVisible();
    expect(api.organizationListQueries).toContain(
      '?type=SHIPPER&page=1&pageSize=20',
    );
  });

  test('shows the list sorted by name, as the API returns it', async ({
    page,
  }) => {
    await openList(page, new FakeApi(aUser(), [initech, globex, acme]));

    await expect(page.locator('tbody .organization-name')).toHaveText([
      'Acme Logistics',
      'Globex Freight',
      'Initech',
    ]);
  });

  test('pages through more organizations than fit on one page', async ({
    page,
  }) => {
    const many = Array.from({ length: 25 }, (_, i) =>
      anOrganization({
        id: `0193a8c0-0000-7000-8000-0000000b${String(i).padStart(4, '0')}`,
        organizationCode: `ORG-${i + 1}`,
        organizationName: `Organization ${String(i + 1).padStart(2, '0')}`,
        membership: aMembership(['MEMBER']),
      }),
    );
    await openList(page, new FakeApi(aUser(), many));

    await expect(page.getByRole('row')).toHaveCount(21);
    await expect(page.getByText('Trang 1 / 2')).toBeVisible();
    // By keyboard: the focused button keeps focus across the page change,
    // even though it stops applying on the last page.
    const next = page.getByRole('button', { name: 'Trang sau' });
    await next.focus();
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(/\/organizations\?page=2$/);
    await expect(page.getByRole('row')).toHaveCount(6);
    await expect(rowOf(page, 'Organization 25')).toBeVisible();
    await expect(next).toBeDisabled();
    await expect(next).toBeFocused();

    await page.keyboard.press('Shift+Tab');
    await expect(
      page.getByRole('button', { name: 'Trang trước' }),
    ).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/organizations$/);
    await expect(page.getByRole('row')).toHaveCount(21);
    await expect(
      page.getByRole('button', { name: 'Trang trước' }),
    ).toBeFocused();

    // Back and Forward follow the URL.
    await page.goBack();
    await expect(page).toHaveURL(/\/organizations\?page=2$/);
    await expect(page.getByRole('row')).toHaveCount(6);
    await page.goForward();
    await expect(page).toHaveURL(/\/organizations$/);
    await expect(page.getByRole('row')).toHaveCount(21);
  });

  test('invites a user without organizations to create one', async ({
    page,
  }) => {
    await openList(page, new FakeApi(aUser(), []));

    await expect(
      page.getByRole('heading', { name: 'Bạn chưa thuộc tổ chức nào' }),
    ).toBeVisible();
    await page
      .locator('fp-ui-empty-state')
      .getByRole('link', { name: 'Tạo tổ chức' })
      .click();

    await expect(page).toHaveURL(/\/organizations\/new$/);
    await expect(
      page.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toContainText('Tổ chức');
  });

  test('recovers from a failed load with Thử lại', async ({ page }) => {
    const api = new FakeApi(aUser(), [acme]);
    await api.install(page);
    await signIn(page, '/login');
    await expect(page).toHaveURL(/\/dashboard$/);
    api.listFailures.push(503);

    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Organizations' })
      .click();

    await expect(page.getByRole('alert')).toContainText(
      'Không tải được danh sách tổ chức',
    );
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(rowOf(page, 'Acme Logistics')).toBeVisible();
  });

  test('shows one card per organization on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openList(page, new FakeApi(aUser(), [acme, globex]));

    const card = rowOf(page, 'Acme Logistics');
    await expect(card).toBeVisible();
    await expect(card).toHaveCSS('display', 'block');
    await expect(
      card.getByRole('link', { name: 'Xem Acme Logistics' }),
    ).toBeVisible();
  });
});
