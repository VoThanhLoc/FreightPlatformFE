import { expect, test, type Page } from '@playwright/test';
import type { OrganizationMember } from '@freight-platform/models';
import {
  aMember,
  aMembership,
  anOrganization,
  aUser,
} from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const ME = '0193a8c0-0000-7000-8000-0000000000d1';
const acme = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000c001',
  organizationCode: 'ACME',
  organizationName: 'Acme Logistics',
  membership: aMembership(['OWNER'], ME),
});
const globex = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000c002',
  organizationCode: 'GLOBEX',
  organizationName: 'Globex Freight',
  membership: aMembership(['DRIVER']),
});

/** A member of acme who joined on day `day` of December 2026. */
function member(
  day: number,
  overrides: Partial<OrganizationMember> = {},
): OrganizationMember {
  return aMember({
    id: `0193a8c0-0000-7000-8000-${String(day).padStart(12, '0')}`,
    organizationId: acme.id,
    joinedAt: `2026-12-${String(day).padStart(2, '0')}T08:00:00+00:00`,
    ...overrides,
  });
}

const owner = member(1, { id: ME, fullName: 'Nguyen Van A', roles: ['OWNER'] });
const dispatcher = member(2, {
  fullName: 'Tran Thi B',
  roles: ['DISPATCHER', 'DRIVER'],
});
const suspended = member(3, {
  fullName: 'Le Van C',
  roles: ['DRIVER'],
  status: 'SUSPENDED',
  suspendedAt: '2026-12-08T08:00:00+00:00',
});
const removed = member(4, {
  fullName: 'Pham Thi D',
  roles: ['ACCOUNTANT'],
  status: 'REMOVED',
  leftAt: '2026-12-09T08:00:00+00:00',
});
const nameless = member(5, { fullName: null, roles: ['MEMBER'] });

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const tabs = (page: Page) =>
  page.getByRole('navigation', { name: 'Mục của tổ chức' });
const names = (page: Page) => page.locator('tbody .member-name');
const statusFilter = (page: Page) =>
  page.getByRole('combobox', { name: 'Trạng thái' });
const roleFilter = (page: Page) =>
  page.getByRole('combobox', { name: 'Vai trò' });

function apiWith(members: readonly OrganizationMember[]): FakeApi {
  const api = new FakeApi(aUser(), [acme, globex]);
  api.membersByOrganization[acme.id] = members;
  return api;
}

async function openMembers(page: Page, api: FakeApi, query = '') {
  await api.install(page);
  await signIn(
    page,
    `/login?returnUrl=${encodeURIComponent(`/organizations/${acme.id}/members${query}`)}`,
  );
  await expect(heading(page)).toHaveText('Acme Logistics');
}

test.describe('organization members', () => {
  test('opens from the profile tab and lists the current members', async ({
    page,
  }) => {
    const api = apiWith([owner, dispatcher, suspended, removed, nameless]);
    await api.install(page);
    await signIn(
      page,
      `/login?returnUrl=${encodeURIComponent(`/organizations/${acme.id}`)}`,
    );
    await expect(heading(page)).toHaveText('Acme Logistics');
    await tabs(page).getByRole('link', { name: 'Thành viên' }).click();

    await expect(page).toHaveURL(
      new RegExp(`/organizations/${acme.id}/members$`),
    );
    await expect(names(page)).toHaveText([
      'Nguyen Van A',
      'Tran Thi B',
      'Le Van C',
      'Người dùng không xác định',
    ]);
    // Current members by default: no status sent, REMOVED left out.
    expect(api.memberListQueries).toEqual(['?page=1&pageSize=20']);
    const second = page.locator('tbody tr').nth(1);
    await expect(second.locator('.role')).toHaveText([
      'Điều phối viên',
      'Tài xế',
    ]);
    await expect(second.locator('fp-ui-status-tag')).toHaveText(
      'Đang hoạt động',
    );
    await expect(
      page.locator('tbody tr').nth(2).locator('fp-ui-status-tag'),
    ).toHaveText('Tạm ngưng');
    await expect(page.locator('tbody tr').first()).toContainText('Bạn');
    await expect(page.getByText('4 thành viên')).toBeVisible();
    await expect(
      tabs(page).getByRole('link', { name: 'Thành viên' }),
    ).toHaveAttribute('aria-current', 'page');
    await expect(
      page
        .getByRole('navigation', { name: 'Breadcrumb' })
        .locator('[aria-current="page"]'),
    ).toHaveText('Thành viên');
  });

  test('orders by the instant joined, whatever the UTC offset, then by id', async ({
    page,
  }) => {
    // As text the order would be sameInstant, late, early.
    const early = member(1, {
      id: '0193a8c0-0000-7000-8000-0000000000a2',
      fullName: 'Early +07',
      joinedAt: '2026-12-01T09:00:00+07:00', // 02:00Z
    });
    const sameInstant = member(1, {
      id: '0193a8c0-0000-7000-8000-0000000000a1',
      fullName: 'Same instant Z',
      joinedAt: '2026-12-01T02:00:00+00:00', // 02:00Z, lower id
    });
    const late = member(1, {
      id: '0193a8c0-0000-7000-8000-0000000000a0',
      fullName: 'Late Z',
      joinedAt: '2026-12-01T05:00:00Z', // 05:00Z
    });
    await openMembers(page, apiWith([late, early, sameInstant]));

    await expect(names(page)).toHaveText([
      'Same instant Z',
      'Early +07',
      'Late Z',
    ]);
  });

  test('a member without MEMBER.READ gets no tab, and the URL asks for nothing', async ({
    page,
  }) => {
    const api = apiWith([owner]);
    await api.install(page);
    await signIn(
      page,
      `/login?returnUrl=${encodeURIComponent(`/organizations/${globex.id}`)}`,
    );
    await expect(heading(page)).toHaveText('Globex Freight');
    await expect(tabs(page).getByRole('link')).toHaveText(['Hồ sơ']);

    await page.goto(`/organizations/${globex.id}/members`);
    await expect(
      page.getByRole('heading', { name: 'Bạn không có quyền xem thành viên' }),
    ).toBeVisible();
    await expect(page.locator('table')).toHaveCount(0);
    expect(api.memberListQueries).toEqual([]);
  });

  test('filters by status, back to page 1, and in the URL', async ({
    page,
  }) => {
    const api = apiWith([owner, dispatcher, suspended, removed]);
    await openMembers(page, api);
    await expect(names(page)).toHaveCount(3);

    await statusFilter(page).selectOption('REMOVED');
    await expect(page).toHaveURL(/members\?status=REMOVED$/);
    await expect(names(page)).toHaveText(['Pham Thi D']);
    await expect(page.locator('tbody fp-ui-status-tag')).toHaveText(
      'Đã rời tổ chức',
    );

    await statusFilter(page).selectOption('SUSPENDED');
    await expect(names(page)).toHaveText(['Le Van C']);
    await statusFilter(page).selectOption('ACTIVE');
    await expect(names(page)).toHaveText(['Nguyen Van A', 'Tran Thi B']);
    await statusFilter(page).selectOption('');
    await expect(names(page)).toHaveCount(3);
    expect(api.memberListQueries).toEqual([
      '?page=1&pageSize=20',
      '?status=REMOVED&page=1&pageSize=20',
      '?status=SUSPENDED&page=1&pageSize=20',
      '?status=ACTIVE&page=1&pageSize=20',
      '?page=1&pageSize=20',
    ]);
  });

  test('filters by role', async ({ page }) => {
    const api = apiWith([owner, dispatcher, suspended, removed]);
    await openMembers(page, api);

    await roleFilter(page).selectOption('DRIVER');
    await expect(page).toHaveURL(/members\?role=DRIVER$/);
    await expect(names(page)).toHaveText(['Tran Thi B', 'Le Van C']);
    expect(api.memberListQueries.at(-1)).toBe(
      '?role=DRIVER&page=1&pageSize=20',
    );
  });

  test('pages on the server, and a filter goes back to page 1', async ({
    page,
  }) => {
    const many = Array.from({ length: 45 }, (_, i) =>
      member(i + 1, { fullName: `Member ${i + 1}`, roles: ['DRIVER'] }),
    );
    const api = apiWith(many);
    await openMembers(page, api);
    await expect(page.locator('.page-info')).toHaveText('Trang 1 / 3');
    await expect(names(page).first()).toHaveText('Member 1');

    await page.getByRole('button', { name: 'Trang sau' }).click();
    await expect(page).toHaveURL(/members\?page=2$/);
    await expect(page.locator('.page-info')).toHaveText('Trang 2 / 3');
    await expect(names(page).first()).toHaveText('Member 21');

    await page.goBack();
    await expect(page.locator('.page-info')).toHaveText('Trang 1 / 3');
    await page.goForward();
    await expect(page.locator('.page-info')).toHaveText('Trang 2 / 3');

    await roleFilter(page).selectOption('DRIVER');
    await expect(page).toHaveURL(/members\?role=DRIVER$/);
    await expect(page.locator('.page-info')).toHaveText('Trang 1 / 3');
    expect(api.memberListQueries.at(-1)).toBe(
      '?role=DRIVER&page=1&pageSize=20',
    );
  });

  test('explains an empty result and clears the filters', async ({ page }) => {
    const api = apiWith([owner, dispatcher]);
    await openMembers(page, api, '?role=ACCOUNTANT');

    await expect(
      page.getByRole('heading', { name: 'Không có thành viên phù hợp' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Xóa bộ lọc' }).click();
    await expect(page).toHaveURL(
      new RegExp(`/organizations/${acme.id}/members$`),
    );
    await expect(names(page)).toHaveCount(2);
  });

  test('recovers from a server error with Thử lại', async ({ page }) => {
    const api = apiWith([owner]);
    api.memberFailures.push({ status: 503 });
    await openMembers(page, api);

    await expect(
      page.getByRole('heading', {
        name: 'Không tải được danh sách thành viên',
      }),
    ).toBeVisible();
    await expect(page.getByText('Mã tham chiếu')).toContainText('e2e');
    expect(api.memberListQueries).toHaveLength(1); // No automatic retry.
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(names(page)).toHaveText(['Nguyen Van A']);
    expect(api.memberListQueries).toHaveLength(2);
  });

  test('shows the members as cards on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openMembers(page, apiWith([owner, dispatcher]));

    await expect(names(page)).toHaveCount(2);
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(width).toBeLessThanOrEqual(390);
    const status = await statusFilter(page).boundingBox();
    const role = await roleFilter(page).boundingBox();
    expect(status && role && role.y >= status.y).toBe(true);
  });
});
