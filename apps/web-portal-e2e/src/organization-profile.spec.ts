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
  taxCode: '0101234567',
  email: 'ops@acme.vn',
  phoneNumber: '+84901234567',
  membership: aMembership(['OWNER']),
});
const globex = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000a002',
  organizationCode: 'GLOBEX',
  organizationName: 'Globex Freight',
  organizationType: 'SHIPPER',
  membership: aMembership(['DRIVER']),
});
// SUSPENDED and CLOSED cannot be reached through the API today: fake data only.
const suspended = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000a003',
  organizationCode: 'HOLD-CO',
  organizationName: 'Hold Co',
  status: 'SUSPENDED',
  membership: aMembership(['ADMIN']),
});
const closed = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000a004',
  organizationCode: 'GONE-CO',
  organizationName: 'Gone Co',
  status: 'CLOSED',
  membership: aMembership(['MEMBER']),
});

const all = [acme, globex, suspended, closed];
const crumbs = (page: Page) =>
  page.getByRole('navigation', { name: 'Breadcrumb' });
const field = (page: Page, label: string) =>
  page
    .locator('.field')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('dd');

async function openProfile(page: Page, api: FakeApi, id: string) {
  await api.install(page);
  await signIn(
    page,
    `/login?returnUrl=${encodeURIComponent(`/organizations/${id}`)}`,
  );
}

test.describe('organization profile', () => {
  test('opens from the list and shows the profile and the user’s membership', async ({
    page,
  }) => {
    const api = new FakeApi(aUser(), all);
    await api.install(page);
    await signIn(page, '/login?returnUrl=%2Forganizations');
    await page
      .getByRole('row')
      .filter({ hasText: 'Acme Logistics' })
      .getByRole('link', { name: 'Xem Acme Logistics' })
      .click();

    await expect(page).toHaveURL(new RegExp(`/organizations/${acme.id}$`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Acme Logistics',
    );
    await expect(crumbs(page)).toContainText('Tổ chức');
    await expect(crumbs(page).locator('[aria-current="page"]')).toHaveText(
      'Acme Logistics',
    );
    await expect(field(page, 'Mã tổ chức')).toHaveText('ACME');
    await expect(field(page, 'Loại tổ chức')).toHaveText('Công ty vận tải');
    await expect(field(page, 'Mã số thuế')).toHaveText('0101234567');
    await expect(
      page.getByRole('link', { name: 'ops@acme.vn' }),
    ).toHaveAttribute('href', 'mailto:ops@acme.vn');
    await expect(
      page.getByRole('link', { name: '+84901234567' }),
    ).toHaveAttribute('href', 'tel:+84901234567');
    await expect(page.getByText('Đang hoạt động')).toBeVisible();
    await expect(page.locator('.badges')).toContainText('Đang làm việc');
    await expect(field(page, 'Vai trò')).toHaveText('Chủ sở hữu');
    await expect(page.locator('.permissions li')).toHaveCount(12);
    expect(api.profileRequests).toEqual([acme.id]);
  });

  test('uses the membership of the viewed organization, keeping the active one', async ({
    page,
  }) => {
    await openProfile(page, new FakeApi(aUser(), all), globex.id);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Globex Freight',
    );
    await expect(field(page, 'Vai trò')).toHaveText('Tài xế');
    await expect(page.locator('.permissions li')).toHaveText([
      'Xem thông tin tổ chức',
      'Xem địa chỉ',
    ]);
    await expect(page.locator('.badges')).not.toContainText('Đang làm việc');
    await expect(page.locator('.account-organization')).toHaveText(
      'Acme Logistics',
    );
    await expect(field(page, 'Mã số thuế')).toHaveText('Chưa cập nhật');

    // A deep link survives a reload.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Globex Freight',
    );
  });

  test('shows a suspended organization with a notice', async ({ page }) => {
    await openProfile(page, new FakeApi(aUser(), all), suspended.id);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hold Co');
    await expect(page.locator('.badges')).toContainText('Tạm ngưng');
    await expect(page.locator('.notice')).toContainText(
      'Tổ chức đang bị tạm ngưng.',
    );
    await expect(field(page, 'Mã tổ chức')).toHaveText('HOLD-CO');
  });

  test('shows a closed organization with a notice', async ({ page }) => {
    await openProfile(page, new FakeApi(aUser(), all), closed.id);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gone Co');
    await expect(page.locator('.badges')).toContainText('Đã đóng');
    await expect(page.locator('.notice')).toContainText('Tổ chức đã đóng.');
  });

  test('shows one message for an organization that is not found or not accessible', async ({
    page,
  }) => {
    const unknown = '0193a8c0-0000-7000-8000-00000000ffff';
    await openProfile(page, new FakeApi(aUser(), all), unknown);

    await expect(
      page.getByRole('heading', { name: 'Không tìm thấy tổ chức' }),
    ).toBeVisible();
    await expect(
      page.getByText('Tổ chức không tồn tại hoặc bạn không có quyền truy cập.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);
    await expect(crumbs(page).locator('[aria-current="page"]')).toHaveText(
      'Hồ sơ tổ chức',
    );

    await page.getByRole('link', { name: 'Về danh sách tổ chức' }).click();
    await expect(page).toHaveURL(/\/organizations$/);
  });

  test('recovers from a server error with Thử lại', async ({ page }) => {
    const api = new FakeApi(aUser(), all);
    api.profileFailures.push(503);
    await openProfile(page, api, acme.id);

    await expect(
      page.getByRole('heading', { name: 'Không tải được hồ sơ tổ chức' }),
    ).toBeVisible();
    await expect(page.getByText('Mã tham chiếu: e2e')).toBeVisible();
    await page.getByRole('button', { name: 'Thử lại' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Acme Logistics',
    );
    expect(api.profileRequests).toEqual([acme.id, acme.id]);
  });

  test('switches between organizations without showing the previous one', async ({
    page,
  }) => {
    await openProfile(page, new FakeApi(aUser(), all), acme.id);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Acme Logistics',
    );

    await page.goto(`/organizations/${globex.id}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Globex Freight',
    );
    await expect(field(page, 'Mã tổ chức')).toHaveText('GLOBEX');

    await page.goBack();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Acme Logistics',
    );
    await expect(crumbs(page).locator('[aria-current="page"]')).toHaveText(
      'Acme Logistics',
    );
  });

  test('stacks the sections on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openProfile(page, new FakeApi(aUser(), all), acme.id);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Acme Logistics',
    );

    const general = await page.locator('section.card').nth(0).boundingBox();
    const contact = await page.locator('section.card').nth(1).boundingBox();
    expect(general && contact && contact.y > general.y).toBe(true);
    expect(general?.x).toBe(contact?.x);
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(width).toBeLessThanOrEqual(390);
  });
});
