import { expect, test, type Page } from '@playwright/test';
import type {
  Organization,
  OrganizationMember,
} from '@freight-platform/models';
import {
  aMember,
  aMembership,
  anOrganization,
  aUser,
} from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const ME = '0193a8c0-0000-7000-8000-0000000000f1';
const acme = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000c301',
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
  id: '0193a8c0-0000-7000-8000-0000000000f2',
  organizationId: acme.id,
  fullName: 'Pham Thi D',
  roles: ['ADMIN'],
  joinedAt: '2026-12-02T08:00:00+00:00',
});
const driver = aMember({
  id: '0193a8c0-0000-7000-8000-0000000000f3',
  organizationId: acme.id,
  fullName: 'Tran Thi B',
  roles: ['DRIVER'],
  joinedAt: '2026-12-03T08:00:00+00:00',
  updatedAt: '2026-12-03T08:00:00+00:00',
});
const manager = aMember({
  id: '0193a8c0-0000-7000-8000-0000000000f4',
  organizationId: acme.id,
  fullName: 'Le Van C',
  roles: ['MANAGER', 'DRIVER'],
  joinedAt: '2026-12-04T08:00:00+00:00',
});

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const detail = (page: Page) =>
  page.locator('fp-organization-member-detail-page');
const chips = (page: Page) => detail(page).locator('.roles .role-label');
const addGroup = (page: Page) =>
  page.getByRole('group', { name: 'Có thể thêm' });
const removeButtons = (page: Page) => detail(page).locator('.role-remove');
const dialog = (page: Page) => page.getByRole('alertdialog');
const statusTag = (page: Page) => detail(page).locator('fp-ui-status-tag');

function anApi(
  organization: Organization = acme,
  members: OrganizationMember[] = [owner, admin, driver, manager],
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

const rolePath = (memberId: string, role: string) =>
  `/api/organizations/${acme.id}/members/${memberId}/roles/${role}`;

test.describe('member role changes', () => {
  test('an OWNER assigns a role straight away, and the list follows', async ({
    page,
  }) => {
    const api = anApi();
    await openMember(page, api, driver.id);
    await expect(heading(page)).toHaveText('Tran Thi B');
    await expect(chips(page)).toHaveText(['Tài xế']);
    // Every role below OWNER that the member lacks; never OWNER.
    await expect(addGroup(page).getByRole('button')).toHaveText([
      'Quản trị viên',
      'Quản lý',
      'Kế toán',
      'Điều phối viên',
      'Thành viên',
    ]);

    await addGroup(page)
      .getByRole('button', { name: 'Thêm vai trò Quản lý' })
      .click();

    await expect(chips(page)).toHaveText(['Quản lý', 'Tài xế']);
    await expect(page.getByRole('status')).toHaveText(
      'Đã thêm vai trò Quản lý.',
    );
    await expect(dialog(page)).toHaveCount(0);
    await expect(statusTag(page)).toHaveText('Đang hoạt động');
    await expect(
      addGroup(page).getByRole('button', { name: 'Thêm vai trò Quản lý' }),
    ).toHaveCount(0);
    expect(api.roleChangeRequests).toEqual([
      `PUT ${rolePath(driver.id, 'MANAGER')}`,
    ]);

    await page.getByRole('link', { name: 'Về danh sách thành viên' }).click();
    const row = page.locator('tbody tr', { hasText: 'Tran Thi B' });
    await expect(row).toContainText('Quản lý');
    await page.goBack();
    await expect(chips(page)).toHaveText(['Quản lý', 'Tài xế']);
  });

  test('an OWNER removes a role after a confirmation; the last one stays', async ({
    page,
  }) => {
    const api = anApi();
    await openMember(page, api, manager.id);
    await expect(chips(page)).toHaveText(['Quản lý', 'Tài xế']);

    await page.getByRole('button', { name: 'Gỡ vai trò Quản lý' }).click();
    await expect(dialog(page)).toContainText('Gỡ vai trò?');
    await expect(dialog(page)).toContainText('Le Van C');
    expect(api.roleChangeRequests).toEqual([]); // Not before confirming.
    await dialog(page).getByRole('button', { name: 'Gỡ vai trò' }).click();

    await expect(dialog(page)).toHaveCount(0);
    await expect(chips(page)).toHaveText(['Tài xế']);
    await expect(page.getByRole('status')).toHaveText('Đã gỡ vai trò Quản lý.');
    // The last role cannot be removed; the page says why.
    await expect(removeButtons(page)).toHaveCount(0);
    await expect(detail(page).locator('.role-hint')).toContainText(
      'ít nhất một vai trò',
    );
    expect(api.roleChangeRequests).toEqual([
      `DELETE ${rolePath(manager.id, 'MANAGER')}`,
    ]);
  });

  test('cancelling a removal sends nothing; Escape too', async ({ page }) => {
    const api = anApi();
    await openMember(page, api, manager.id);
    await page.getByRole('button', { name: 'Gỡ vai trò Tài xế' }).click();
    await dialog(page).getByRole('button', { name: 'Hủy' }).click();
    await expect(dialog(page)).toHaveCount(0);

    await page.getByRole('button', { name: 'Gỡ vai trò Tài xế' }).click();
    await expect(
      dialog(page).getByRole('button', { name: 'Hủy' }),
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    expect(api.roleChangeRequests).toEqual([]);
  });

  test('an ADMIN may change lower ranks only (never ADMIN), and nobody themselves', async ({
    page,
  }) => {
    const asAdmin = { ...acme, membership: aMembership(['ADMIN'], admin.id) };
    const api = anApi(asAdmin);
    await openMember(page, api, owner.id);
    await expect(heading(page)).toHaveText('Nguyen Van A');
    await expect(addGroup(page)).toHaveCount(0);
    await expect(removeButtons(page)).toHaveCount(0);

    await page.goto(`/organizations/${acme.id}/members/${admin.id}`);
    await expect(heading(page)).toHaveText('Pham Thi D');
    await expect(addGroup(page)).toHaveCount(0);
    await expect(removeButtons(page)).toHaveCount(0);

    await page.goto(`/organizations/${acme.id}/members/${manager.id}`);
    await expect(heading(page)).toHaveText('Le Van C');
    await expect(addGroup(page).getByRole('button')).toHaveText([
      'Kế toán',
      'Điều phối viên',
      'Thành viên',
    ]);
    await expect(removeButtons(page)).toHaveCount(2);
    expect(api.roleChangeRequests).toEqual([]);
  });

  test('a member without ROLE.ASSIGN is offered nothing, and nothing is sent', async ({
    page,
  }) => {
    const asManager = {
      ...acme,
      membership: aMembership(['MANAGER'], 'm-x'),
    };
    const api = anApi(asManager);
    await openMember(page, api, manager.id);
    await expect(heading(page)).toHaveText('Le Van C');
    await expect(chips(page)).toHaveText(['Quản lý', 'Tài xế']);
    await expect(addGroup(page)).toHaveCount(0);
    await expect(removeButtons(page)).toHaveCount(0);
    expect(api.roleRequests).toEqual([]);
    expect(api.roleChangeRequests).toEqual([]);
  });

  test('a suspended member’s roles may change; a suspended organization offers nothing', async ({
    page,
    browser,
  }) => {
    const suspendedDriver: OrganizationMember = {
      ...driver,
      status: 'SUSPENDED',
      suspendedAt: '2026-12-05T08:00:00+00:00',
    };
    const api = anApi(acme, [owner, suspendedDriver]);
    await openMember(page, api, driver.id);
    await addGroup(page)
      .getByRole('button', { name: 'Thêm vai trò Thành viên' })
      .click();
    await expect(chips(page)).toHaveText(['Tài xế', 'Thành viên']);
    await expect(statusTag(page)).toHaveText('Tạm ngưng');

    const frozen = anApi({ ...acme, status: 'SUSPENDED' });
    const other = await browser.newPage();
    await openMember(other, frozen, manager.id);
    await expect(heading(other)).toHaveText('Le Van C');
    await expect(addGroup(other)).toHaveCount(0);
    await expect(removeButtons(other)).toHaveCount(0);
    expect(frozen.roleRequests).toEqual([]);
    await other.close();
  });

  test('after a server error the dialog explains, and only Thử lại resends', async ({
    page,
  }) => {
    const api = anApi();
    api.roleChangeFailures.push({ status: 503 });
    await openMember(page, api, driver.id);
    await addGroup(page)
      .getByRole('button', { name: 'Thêm vai trò Thành viên' })
      .click();

    await expect(dialog(page)).toContainText('Thêm vai trò?');
    await expect(dialog(page)).toContainText('Chưa xác nhận được kết quả');
    await expect(chips(page)).toHaveText(['Tài xế']);
    expect(api.roleChangeRequests).toHaveLength(1);

    await dialog(page).getByRole('button', { name: 'Thử lại' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(chips(page)).toHaveText(['Tài xế', 'Thành viên']);
    expect(api.roleChangeRequests).toHaveLength(2);
  });

  test('a retry after a lost answer shows the role, as the API answers it (idempotent)', async ({
    page,
  }) => {
    const api = anApi();
    // The role IS assigned, but its answer is lost.
    api.roleChangeFailures.push({ status: 502, applied: true });
    await openMember(page, api, driver.id);
    await addGroup(page)
      .getByRole('button', { name: 'Thêm vai trò Thành viên' })
      .click();
    await expect(dialog(page)).toContainText('Chưa xác nhận được kết quả');

    await dialog(page).getByRole('button', { name: 'Thử lại' }).click();
    // Already held: the API answers 200 with the member as it is.
    await expect(dialog(page)).toHaveCount(0);
    await expect(chips(page)).toHaveText(['Tài xế', 'Thành viên']);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('a conflict explains and shows the latest member', async ({ page }) => {
    const api = anApi();
    api.roleChangeFailures.push({
      status: 409,
      errorCode: 'Organization.ConcurrentModification',
    });
    await openMember(page, api, manager.id);
    await page.getByRole('button', { name: 'Gỡ vai trò Quản lý' }).click();
    await dialog(page).getByRole('button', { name: 'Gỡ vai trò' }).click();

    await expect(page.getByRole('alert')).toContainText(
      'Thông tin thành viên đã được tải lại.',
    );
    await expect(chips(page)).toHaveText(['Quản lý', 'Tài xế']);
    expect(api.roleChangeRequests).toHaveLength(1);
  });

  test('works on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const api = anApi();
    await openMember(page, api, manager.id);
    await expect(addGroup(page).getByRole('button')).toHaveCount(4);
    await page.getByRole('button', { name: 'Gỡ vai trò Tài xế' }).click();
    const box = await dialog(page).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
    await dialog(page).getByRole('button', { name: 'Gỡ vai trò' }).click();
    await expect(chips(page)).toHaveText(['Quản lý']);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });
});

/**
 * The fake API itself: the tests above rely on it answering like
 * MemberRolesHandler. These call it directly (from the page, so its route
 * handler answers), with an access token it issued to the user.
 */
test.describe('fake API: member role changes', () => {
  async function signedIn(
    page: Page,
    organization: Organization = acme,
    members?: OrganizationMember[],
  ) {
    const api = anApi(organization, members);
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
            roles: body && !body.errorCode && body.roles ? body.roles : null,
            updatedAt:
              body && !body.errorCode && body.updatedAt ? body.updatedAt : null,
          };
        },
        { method, path, auth },
      );
    return { api, send };
  }
  const refused = (status: number, errorCode: string) => ({
    status,
    errorCode,
    roles: null,
    updatedAt: null,
  });

  test('answers in MemberRolesHandler’s order; a queued failure hides none of it', async ({
    page,
  }) => {
    const { api, send } = await signedIn(page);
    api.roleChangeFailures.push({ status: 503 });

    expect(
      (await send('PUT', rolePath(driver.id, 'MEMBER'), 'Bearer unknown'))
        .status,
    ).toBe(401);
    expect(
      await send(
        'PUT',
        `/api/organizations/0193a8c0-0000-7000-8000-00000000beef/members/${driver.id}/roles/MEMBER`,
      ),
    ).toEqual(refused(404, 'Organization.NotFound'));
    // The role is checked before the member.
    expect(
      await send(
        'PUT',
        rolePath('0193a8c0-0000-7000-8000-00000000beef', 'SUPERVISOR'),
      ),
    ).toEqual(refused(400, 'OrganizationRole.Unknown'));
    expect(
      await send(
        'PUT',
        rolePath('0193a8c0-0000-7000-8000-00000000beef', 'MEMBER'),
      ),
    ).toEqual(refused(404, 'OrganizationMember.NotFound'));
    expect(await send('PUT', rolePath(ME, 'MEMBER'))).toEqual(
      refused(422, 'OrganizationMember.CannotManageSelf'),
    );
    expect(await send('PUT', rolePath(driver.id, 'OWNER'))).toEqual(
      refused(403, 'OrganizationRole.NotGrantable'),
    );
    expect(await send('DELETE', rolePath(driver.id, 'DRIVER'))).toEqual(
      refused(422, 'OrganizationMember.RoleRequired'),
    );
    expect((await send('PUT', rolePath('not-a-guid', 'MEMBER'))).status).toBe(
      404,
    );
    expect(api.roleChangeFailures).toHaveLength(1);

    expect((await send('PUT', rolePath(driver.id, 'MEMBER'))).status).toBe(503);
    const assigned = await send('PUT', rolePath(driver.id, ' member '));
    expect(assigned.status).toBe(200);
    expect(assigned.roles).toEqual(['DRIVER', 'MEMBER']);
    expect(assigned.updatedAt).not.toBe(driver.updatedAt);
  });

  test('assigning a held role or removing an absent one answers 200, unchanged', async ({
    page,
  }) => {
    const { send } = await signedIn(page);
    expect(await send('PUT', rolePath(driver.id, 'DRIVER'))).toEqual({
      status: 200,
      errorCode: null,
      roles: ['DRIVER'],
      updatedAt: driver.updatedAt,
    });
    expect(await send('DELETE', rolePath(driver.id, 'MEMBER'))).toEqual({
      status: 200,
      errorCode: null,
      roles: ['DRIVER'],
      updatedAt: driver.updatedAt,
    });
  });

  test('returns roles highest rank first, then by code', async ({ page }) => {
    const { send } = await signedIn(page);
    await send('PUT', rolePath(driver.id, 'MEMBER'));
    await send('PUT', rolePath(driver.id, 'DISPATCHER'));
    const result = await send('PUT', rolePath(driver.id, 'ACCOUNTANT'));
    expect(result.roles).toEqual([
      'ACCOUNTANT',
      'DISPATCHER',
      'DRIVER',
      'MEMBER',
    ]);
  });

  test('refuses an ADMIN on an ADMIN or OWNER, and granting ADMIN', async ({
    page,
  }) => {
    const asAdmin = { ...acme, membership: aMembership(['ADMIN'], admin.id) };
    const { send } = await signedIn(page, asAdmin);
    expect(await send('PUT', rolePath(owner.id, 'MEMBER'))).toEqual(
      refused(403, 'OrganizationMember.NotManageable'),
    );
    expect(await send('PUT', rolePath(driver.id, 'ADMIN'))).toEqual(
      refused(403, 'OrganizationRole.NotGrantable'),
    );
    expect((await send('PUT', rolePath(driver.id, 'MANAGER'))).status).toBe(
      200,
    );
  });

  test('lets a suspended member’s roles change, but not a removed one’s', async ({
    page,
  }) => {
    const { send } = await signedIn(page, acme, [
      owner,
      { ...driver, status: 'SUSPENDED', suspendedAt: driver.updatedAt },
      { ...manager, status: 'REMOVED', leftAt: driver.updatedAt },
    ]);
    expect((await send('PUT', rolePath(driver.id, 'MEMBER'))).status).toBe(200);
    expect(await send('DELETE', rolePath(manager.id, 'DRIVER'))).toEqual(
      refused(404, 'OrganizationMember.NotFound'),
    );
  });

  test('refuses changes in a suspended organization, and without ROLE.ASSIGN', async ({
    page,
    browser,
  }) => {
    const { send } = await signedIn(page, { ...acme, status: 'SUSPENDED' });
    expect(await send('PUT', rolePath(driver.id, 'MEMBER'))).toEqual(
      refused(422, 'Organization.NotActive'),
    );

    const other = await browser.newPage();
    const asManager = { ...acme, membership: aMembership(['MANAGER'], 'm-x') };
    const { send: sendAsManager } = await signedIn(other, asManager);
    expect(await sendAsManager('PUT', rolePath(driver.id, 'MEMBER'))).toEqual(
      refused(403, 'Organization.Forbidden'),
    );
    await other.close();
  });
});
