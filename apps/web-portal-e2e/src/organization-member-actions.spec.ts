import { expect, test, type Page } from '@playwright/test';
import type { Organization } from '@freight-platform/models';
import {
  aMember,
  aMembership,
  anOrganization,
  aUser,
} from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const ME = '0193a8c0-0000-7000-8000-0000000000e1';
const acme = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000c201',
  organizationCode: 'ACME',
  organizationName: 'Acme Logistics',
  membership: aMembership(['OWNER'], ME),
});

const owner = aMember({
  id: ME,
  organizationId: acme.id,
  fullName: 'Nguyen Van A',
  roles: ['OWNER'],
  joinedAt: '2026-12-01T08:00:00+00:00',
});
const admin = aMember({
  id: '0193a8c0-0000-7000-8000-0000000000e2',
  organizationId: acme.id,
  fullName: 'Pham Thi D',
  roles: ['ADMIN'],
  joinedAt: '2026-12-02T08:00:00+00:00',
});
const driver = aMember({
  id: '0193a8c0-0000-7000-8000-0000000000e3',
  organizationId: acme.id,
  fullName: 'Tran Thi B',
  roles: ['DRIVER'],
  joinedAt: '2026-12-03T08:00:00+00:00',
});

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const detail = (page: Page) =>
  page.locator('fp-organization-member-detail-page');
const actions = (page: Page) =>
  page.getByRole('group', { name: 'Thao tác với thành viên' });
const dialog = (page: Page) => page.getByRole('alertdialog');
const statusTag = (page: Page) => detail(page).locator('fp-ui-status-tag');

/** Acme with the viewer as `roles` (their own membership is `ME`). */
function anApi(
  organization: Organization = acme,
  members = [owner, admin, driver],
): FakeApi {
  const api = new FakeApi(aUser(), [organization]);
  api.membersByOrganization[organization.id] = members;
  return api;
}

async function openMember(page: Page, api: FakeApi, memberId: string) {
  await api.install(page);
  await signIn(
    page,
    `/login?returnUrl=${encodeURIComponent(`/organizations/${acme.id}/members/${memberId}`)}`,
  );
}

test.describe('member status changes', () => {
  test('an OWNER suspends and reactivates a member, and the list follows', async ({
    page,
  }) => {
    const api = anApi();
    await openMember(page, api, driver.id);
    await expect(heading(page)).toHaveText('Tran Thi B');
    await expect(actions(page).getByRole('button')).toHaveText([
      'Tạm ngưng',
      'Xóa khỏi tổ chức',
    ]);

    await actions(page).getByRole('button', { name: 'Tạm ngưng' }).click();
    await expect(dialog(page)).toContainText('Tạm ngưng thành viên?');
    expect(api.memberStatusRequests).toEqual([]); // Not before confirming.
    await dialog(page).getByRole('button', { name: 'Tạm ngưng' }).click();

    await expect(dialog(page)).toHaveCount(0);
    await expect(statusTag(page)).toHaveText('Tạm ngưng');
    await expect(page.getByRole('status')).toHaveText(
      'Đã tạm ngưng thành viên.',
    );
    await expect(
      page.locator('.field', { hasText: 'Ngày tạm ngưng' }).locator('time'),
    ).toHaveCount(1);
    expect(api.memberStatusRequests).toEqual([
      `POST /api/organizations/${acme.id}/members/${driver.id}/suspend`,
    ]);

    await page.getByRole('link', { name: 'Về danh sách thành viên' }).click();
    const row = page.locator('tbody tr', { hasText: 'Tran Thi B' });
    await expect(row.locator('fp-ui-status-tag')).toHaveText('Tạm ngưng');

    await page.goBack();
    await expect(heading(page)).toHaveText('Tran Thi B');
    await actions(page).getByRole('button', { name: 'Kích hoạt lại' }).click();
    await dialog(page).getByRole('button', { name: 'Kích hoạt lại' }).click();
    await expect(statusTag(page)).toHaveText('Đang hoạt động');
    await expect(actions(page).getByRole('button')).toHaveText([
      'Tạm ngưng',
      'Xóa khỏi tổ chức',
    ]);
  });

  test('an OWNER removes a member after a clear confirmation', async ({
    page,
  }) => {
    const api = anApi();
    await openMember(page, api, driver.id);
    await actions(page)
      .getByRole('button', { name: 'Xóa khỏi tổ chức' })
      .click();

    await expect(dialog(page)).toContainText('Xóa thành viên khỏi tổ chức?');
    await expect(dialog(page)).toContainText(
      'Tài khoản người dùng của họ không bị xóa',
    );
    await dialog(page)
      .getByRole('button', { name: 'Xóa khỏi tổ chức' })
      .click();

    await expect(statusTag(page)).toHaveText('Đã rời tổ chức');
    await expect(actions(page)).toHaveCount(0);
    expect(api.memberStatusRequests).toEqual([
      `DELETE /api/organizations/${acme.id}/members/${driver.id}`,
    ]);

    // No longer a current member: only under "Đã rời tổ chức".
    await page.getByRole('link', { name: 'Về danh sách thành viên' }).click();
    await expect(page.locator('tbody .member-name')).toHaveText([
      'Nguyen Van A',
      'Pham Thi D',
    ]);
    await page
      .getByRole('combobox', { name: 'Trạng thái' })
      .selectOption('REMOVED');
    await expect(page.locator('tbody .member-name')).toHaveText(['Tran Thi B']);
  });

  test('cancelling sends nothing', async ({ page }) => {
    const api = anApi();
    await openMember(page, api, driver.id);
    await actions(page)
      .getByRole('button', { name: 'Xóa khỏi tổ chức' })
      .click();
    // Focus moves into the dialog, Cancel first (Enter never confirms by
    // accident); Escape cancels.
    await expect(
      dialog(page).getByRole('button', { name: 'Hủy' }),
    ).toBeFocused();
    await page.keyboard.press('Escape');

    await expect(dialog(page)).toHaveCount(0);
    await expect(statusTag(page)).toHaveText('Đang hoạt động');
    expect(api.memberStatusRequests).toEqual([]);
  });

  test('an ADMIN may change lower ranks only; nobody changes themselves', async ({
    page,
  }) => {
    const asAdmin = { ...acme, membership: aMembership(['ADMIN'], admin.id) };
    const api = anApi(asAdmin);
    await openMember(page, api, owner.id);
    await expect(heading(page)).toHaveText('Nguyen Van A');
    await expect(actions(page)).toHaveCount(0);

    await page.goto(`/organizations/${acme.id}/members/${admin.id}`);
    await expect(heading(page)).toHaveText('Pham Thi D');
    await expect(detail(page).locator('.me-marker')).toHaveText('Bạn');
    await expect(actions(page)).toHaveCount(0);

    await page.goto(`/organizations/${acme.id}/members/${driver.id}`);
    await expect(heading(page)).toHaveText('Tran Thi B');
    await expect(actions(page).getByRole('button')).toHaveText([
      'Tạm ngưng',
      'Xóa khỏi tổ chức',
    ]);
    expect(api.memberStatusRequests).toEqual([]);
  });

  test('a member without MEMBER.MANAGE is offered nothing', async ({
    page,
  }) => {
    const asManager = {
      ...acme,
      membership: aMembership(['MANAGER'], 'm-x'),
    };
    const api = anApi(asManager);
    await openMember(page, api, driver.id);
    await expect(heading(page)).toHaveText('Tran Thi B');
    await expect(actions(page)).toHaveCount(0);
    expect(api.roleRequests).toEqual([]);
  });

  test('a suspended organization stays readable but offers no change', async ({
    page,
  }) => {
    const api = anApi({ ...acme, status: 'SUSPENDED' });
    await openMember(page, api, driver.id);
    await expect(heading(page)).toHaveText('Tran Thi B');
    await expect(actions(page)).toHaveCount(0);
    expect(api.roleRequests).toEqual([]);
  });

  test('after a server error the dialog stays open, and only Thử lại resends', async ({
    page,
  }) => {
    const api = anApi();
    api.memberStatusFailures.push({ status: 503 });
    await openMember(page, api, driver.id);
    await actions(page).getByRole('button', { name: 'Tạm ngưng' }).click();
    await dialog(page).getByRole('button', { name: 'Tạm ngưng' }).click();

    await expect(dialog(page)).toContainText('Chưa xác nhận được kết quả');
    await expect(statusTag(page)).toHaveText('Đang hoạt động');
    expect(api.memberStatusRequests).toHaveLength(1);

    await dialog(page).getByRole('button', { name: 'Thử lại' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(statusTag(page)).toHaveText('Tạm ngưng');
    expect(api.memberStatusRequests).toHaveLength(2);
  });

  test('a retry after a lost answer shows the change that was made', async ({
    page,
  }) => {
    const api = anApi();
    // The suspension IS made, but its answer is lost.
    api.memberStatusFailures.push({ status: 502, applied: true });
    await openMember(page, api, driver.id);
    await actions(page).getByRole('button', { name: 'Tạm ngưng' }).click();
    await dialog(page).getByRole('button', { name: 'Tạm ngưng' }).click();
    await expect(dialog(page)).toContainText('Chưa xác nhận được kết quả');

    await dialog(page).getByRole('button', { name: 'Thử lại' }).click();

    // The API refuses (already suspended); the page reads the member again.
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByRole('alert')).toContainText(
      'Thành viên không ở trạng thái hoạt động.',
    );
    await expect(statusTag(page)).toHaveText('Tạm ngưng');
    await expect(actions(page).getByRole('button')).toHaveText([
      'Kích hoạt lại',
      'Xóa khỏi tổ chức',
    ]);
  });

  test('a conflict explains and shows the latest member', async ({ page }) => {
    const api = anApi();
    api.memberStatusFailures.push({
      status: 409,
      errorCode: 'Organization.ConcurrentModification',
    });
    await openMember(page, api, driver.id);
    await actions(page)
      .getByRole('button', { name: 'Xóa khỏi tổ chức' })
      .click();
    await dialog(page)
      .getByRole('button', { name: 'Xóa khỏi tổ chức' })
      .click();

    await expect(page.getByRole('alert')).toContainText(
      'Thông tin thành viên đã được tải lại.',
    );
    await expect(statusTag(page)).toHaveText('Đang hoạt động');
    expect(api.memberStatusRequests).toHaveLength(1);
  });

  test('works on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const api = anApi();
    await openMember(page, api, driver.id);
    await actions(page)
      .getByRole('button', { name: 'Xóa khỏi tổ chức' })
      .click();

    const box = await dialog(page).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
    await dialog(page)
      .getByRole('button', { name: 'Xóa khỏi tổ chức' })
      .click();
    await expect(statusTag(page)).toHaveText('Đã rời tổ chức');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });
});

/**
 * The fake API itself: the tests above rely on it answering like
 * ChangeMemberStatusHandler. These call it directly (from the page, so its
 * route handler answers), with an access token it issued to the user.
 */
test.describe('fake API: member status changes', () => {
  async function signedIn(page: Page, organization: Organization = acme) {
    const api = anApi(organization);
    await openMember(page, api, driver.id);
    await expect(heading(page)).toHaveText('Tran Thi B');
    const token = api.issuedTokens.at(-2) ?? '';
    const send = (method: string, path: string, auth = `Bearer ${token}`) =>
      page.evaluate(
        async ({ method, path, auth }) => {
          const response = await fetch(path, {
            method,
            headers: { Authorization: auth },
          });
          const text = await response.text();
          const body = text ? JSON.parse(text) : null;
          return {
            status: response.status,
            errorCode: body?.errorCode ?? null,
            memberStatus: body?.status && !body?.errorCode ? body.status : null,
          };
        },
        { method, path, auth },
      );
    return { api, send };
  }
  const base = `/api/organizations/${acme.id}/members`;

  test('answers in ChangeMemberStatusHandler’s order; a queued failure hides none of it', async ({
    page,
  }) => {
    const { api, send } = await signedIn(page);
    api.memberStatusFailures.push({ status: 503 });

    expect(
      (await send('POST', `${base}/${driver.id}/suspend`, 'Bearer unknown'))
        .status,
    ).toBe(401);
    expect(
      await send(
        'POST',
        `/api/organizations/0193a8c0-0000-7000-8000-00000000beef/members/${driver.id}/suspend`,
      ),
    ).toEqual({
      status: 404,
      errorCode: 'Organization.NotFound',
      memberStatus: null,
    });
    expect(
      await send(
        'POST',
        `${base}/0193a8c0-0000-7000-8000-00000000beef/suspend`,
      ),
    ).toEqual({
      status: 404,
      errorCode: 'OrganizationMember.NotFound',
      memberStatus: null,
    });
    expect(await send('POST', `${base}/${ME}/suspend`)).toEqual({
      status: 422,
      errorCode: 'OrganizationMember.CannotManageSelf',
      memberStatus: null,
    });
    expect(await send('POST', `${base}/${driver.id}/reactivate`)).toEqual({
      status: 422,
      errorCode: 'OrganizationMember.NotSuspended',
      memberStatus: null,
    });
    expect((await send('POST', `${base}/not-a-guid/suspend`)).status).toBe(404);
    expect(api.memberStatusFailures).toHaveLength(1);

    expect((await send('POST', `${base}/${driver.id}/suspend`)).status).toBe(
      503,
    );
    expect(await send('POST', `${base}/${driver.id}/suspend`)).toEqual({
      status: 200,
      errorCode: null,
      memberStatus: 'SUSPENDED',
    });
    expect(await send('POST', `${base}/${driver.id}/suspend`)).toEqual({
      status: 422,
      errorCode: 'OrganizationMember.NotActive',
      memberStatus: null,
    });
    expect(await send('DELETE', `${base}/${driver.id}`)).toEqual({
      status: 200,
      errorCode: null,
      memberStatus: 'REMOVED',
    });
    // `FindMember` skips REMOVED members: 404, not 422 AlreadyRemoved.
    expect(await send('DELETE', `${base}/${driver.id}`)).toEqual({
      status: 404,
      errorCode: 'OrganizationMember.NotFound',
      memberStatus: null,
    });
  });

  test('refuses an ADMIN on a higher rank', async ({ page }) => {
    const asAdmin = { ...acme, membership: aMembership(['ADMIN'], admin.id) };
    const { send } = await signedIn(page, asAdmin);
    expect(await send('POST', `${base}/${owner.id}/suspend`)).toEqual({
      status: 403,
      errorCode: 'OrganizationMember.NotManageable',
      memberStatus: null,
    });
  });

  test('refuses changes in a suspended organization, and without MEMBER.MANAGE', async ({
    page,
    browser,
  }) => {
    const { send } = await signedIn(page, { ...acme, status: 'SUSPENDED' });
    expect(await send('POST', `${base}/${driver.id}/suspend`)).toEqual({
      status: 422,
      errorCode: 'Organization.NotActive',
      memberStatus: null,
    });

    const other = await browser.newPage();
    const asManager = { ...acme, membership: aMembership(['MANAGER'], 'm-x') };
    const { send: sendAsManager } = await signedIn(other, asManager);
    expect(await sendAsManager('DELETE', `${base}/${driver.id}`)).toEqual({
      status: 403,
      errorCode: 'Organization.Forbidden',
      memberStatus: null,
    });
    await other.close();
  });
});
