import { expect, test, type Page } from '@playwright/test';
import {
  aMember,
  aMembership,
  anOrganization,
  aUser,
} from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const ME = '0193a8c0-0000-7000-8000-0000000000e1';
const ME_IN_GLOBEX = '0193a8c0-0000-7000-8000-0000000000e2';
const acme = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000c101',
  organizationCode: 'ACME',
  organizationName: 'Acme Logistics',
  membership: aMembership(['OWNER'], ME),
});
/** Here the user is a DRIVER: no MEMBER.READ. */
const globex = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000c102',
  organizationCode: 'GLOBEX',
  organizationName: 'Globex Freight',
  membership: aMembership(['DRIVER'], ME_IN_GLOBEX),
});

const owner = aMember({
  id: ME,
  organizationId: acme.id,
  fullName: 'Nguyen Van A',
  roles: ['OWNER'],
  joinedAt: '2026-12-01T08:00:00+00:00',
});
const dispatcher = aMember({
  id: '0193a8c0-0000-7000-8000-0000000000e3',
  organizationId: acme.id,
  userId: '0193a8c0-0000-7000-8000-0000000000f3',
  fullName: 'Tran Thi B',
  roles: ['DISPATCHER', 'DRIVER'],
  status: 'SUSPENDED',
  joinedAt: '2026-12-02T08:00:00+00:00',
  suspendedAt: '2026-12-05T08:00:00+00:00',
  updatedAt: '2026-12-05T08:00:00+00:00',
});
const meInGlobex = aMember({
  id: ME_IN_GLOBEX,
  organizationId: globex.id,
  fullName: 'Nguyen Van A',
  roles: ['DRIVER'],
});
const colleagueInGlobex = aMember({
  id: '0193a8c0-0000-7000-8000-0000000000e4',
  organizationId: globex.id,
  fullName: 'Le Van C',
});

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const field = (page: Page, name: string) =>
  page.locator('.field', { has: page.locator('dt', { hasText: name }) });
/** The member status actions (Step 5.3), apart from role management. */
const actions = (page: Page) =>
  page.getByRole('group', { name: 'Thao tác với thành viên' });
const crumbs = (page: Page) =>
  page.getByRole('navigation', { name: 'Breadcrumb' });

function anApi(): FakeApi {
  const api = new FakeApi(aUser(), [acme, globex]);
  api.membersByOrganization[acme.id] = [owner, dispatcher];
  api.membersByOrganization[globex.id] = [meInGlobex, colleagueInGlobex];
  return api;
}

async function openAt(page: Page, api: FakeApi, path: string) {
  await api.install(page);
  await signIn(page, `/login?returnUrl=${encodeURIComponent(path)}`);
}

test.describe('organization member detail', () => {
  test('opens a member from the list, and Back returns to the same list', async ({
    page,
  }) => {
    const api = anApi();
    await openAt(page, api, `/organizations/${acme.id}/members?role=DRIVER`);
    await expect(page.locator('tbody .member-name')).toHaveText(['Tran Thi B']);

    await page.getByRole('link', { name: 'Tran Thi B' }).click();

    await expect(page).toHaveURL(
      new RegExp(`/organizations/${acme.id}/members/${dispatcher.id}$`),
    );
    await expect(heading(page)).toHaveText('Tran Thi B');
    await expect(page.locator('.role')).toHaveText([
      'Điều phối viên',
      'Tài xế',
    ]);
    await expect(page.locator('fp-ui-status-tag')).toHaveText('Tạm ngưng');
    await expect(field(page, 'Mã thành viên').locator('dd')).toHaveText(
      dispatcher.id,
    );
    await expect(field(page, 'Mã người dùng').locator('dd')).toHaveText(
      dispatcher.userId,
    );
    await expect(field(page, 'Ngày tạm ngưng').locator('time')).toHaveAttribute(
      'datetime',
      '2026-12-05T08:00:00+00:00',
    );
    await expect(crumbs(page).locator('.crumb:not(.home)')).toHaveText([
      'Tổ chức',
      'Acme Logistics',
      'Thành viên',
      'Tran Thi B',
    ]);
    expect(api.memberDetailRequests).toEqual([
      `/api/organizations/${acme.id}/members/${dispatcher.id}`,
    ]);
    // An OWNER on a suspended DRIVER: the status changes of Step 5.3
    // (organization-member-actions.spec.ts).
    await expect(actions(page).getByRole('button')).toHaveText([
      'Kích hoạt lại',
      'Xóa khỏi tổ chức',
    ]);

    await page.goBack();
    await expect(page).toHaveURL(
      new RegExp(`/organizations/${acme.id}/members\\?role=DRIVER$`),
    );
    await expect(page.locator('tbody .member-name')).toHaveText(['Tran Thi B']);
    await page.goForward();
    await expect(heading(page)).toHaveText('Tran Thi B');

    await page.getByRole('link', { name: 'Về danh sách thành viên' }).click();
    await expect(page).toHaveURL(
      new RegExp(`/organizations/${acme.id}/members$`),
    );
  });

  test('a DRIVER reads their own membership from the profile, without MEMBER.READ', async ({
    page,
  }) => {
    const api = anApi();
    await openAt(page, api, `/organizations/${globex.id}`);
    await expect(heading(page)).toHaveText('Globex Freight');

    await page
      .getByRole('link', { name: 'Xem chi tiết tư cách thành viên' })
      .click();

    await expect(page).toHaveURL(
      new RegExp(`/organizations/${globex.id}/members/${ME_IN_GLOBEX}$`),
    );
    await expect(heading(page)).toHaveText('Nguyen Van A');
    await expect(page.locator('.me-marker')).toHaveText('Bạn');
    await expect(page.locator('.role')).toHaveText(['Tài xế']);
    await expect(
      page
        .getByRole('navigation', { name: 'Mục của tổ chức' })
        .getByRole('link'),
    ).toHaveText(['Hồ sơ']);
    await expect(
      page.getByRole('link', { name: 'Về hồ sơ tổ chức' }),
    ).toBeVisible();
  });

  test('a DRIVER is refused someone else, and nothing is asked for', async ({
    page,
  }) => {
    const api = anApi();
    await openAt(
      page,
      api,
      `/organizations/${globex.id}/members/${colleagueInGlobex.id}`,
    );

    await expect(
      page.getByRole('heading', {
        name: 'Bạn không có quyền xem thành viên này',
      }),
    ).toBeVisible();
    await expect(page.getByText('Le Van C')).toHaveCount(0);
    expect(api.memberDetailRequests).toEqual([]);
  });

  test('says when the member is not in this organization', async ({ page }) => {
    const api = anApi();
    // A member of globex, asked for under acme.
    await openAt(
      page,
      api,
      `/organizations/${acme.id}/members/${meInGlobex.id}`,
    );

    await expect(
      page.getByRole('heading', { name: 'Không tìm thấy thành viên' }),
    ).toBeVisible();
    await expect(heading(page)).toHaveText('Chi tiết thành viên');
  });

  test('recovers from a server error with Thử lại, never by itself', async ({
    page,
  }) => {
    const api = anApi();
    api.memberDetailFailures.push({ status: 503 });
    await openAt(
      page,
      api,
      `/organizations/${acme.id}/members/${dispatcher.id}`,
    );

    await expect(
      page.getByRole('heading', {
        name: 'Không tải được thông tin thành viên',
      }),
    ).toBeVisible();
    expect(api.memberDetailRequests).toHaveLength(1);

    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(heading(page)).toHaveText('Tran Thi B');
    expect(api.memberDetailRequests).toHaveLength(2);
  });

  test('stacks the sections on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const api = anApi();
    await openAt(
      page,
      api,
      `/organizations/${acme.id}/members/${dispatcher.id}`,
    );
    await expect(heading(page)).toHaveText('Tran Thi B');

    const cards = page.locator('.card');
    await expect(cards).toHaveCount(3);
    const first = await cards.nth(0).boundingBox();
    const second = await cards.nth(1).boundingBox();
    expect(first && second && second.y >= first.y + first.height).toBe(true);
    // Labels above values, and nothing wider than the screen.
    const label = await field(page, 'Mã thành viên')
      .locator('dt')
      .boundingBox();
    const value = await field(page, 'Mã thành viên')
      .locator('dd')
      .boundingBox();
    expect(label && value && value.y >= label.y + label.height).toBe(true);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });
});

/**
 * The fake API itself: the tests above rely on it answering like
 * GetMemberHandler. These call it directly (from the page, so its route
 * handler answers), with an access token it issued to the signed-in user.
 */
test.describe('fake API: GET /api/organizations/{id}/members/{memberId}', () => {
  async function signedIn(page: Page) {
    const api = anApi();
    await openAt(page, api, `/organizations/${acme.id}`);
    await expect(heading(page)).toHaveText('Acme Logistics');
    // issueTokens records the access token, then the refresh token.
    const token = api.issuedTokens.at(-2) ?? '';
    const get = (path: string, auth = `Bearer ${token}`) =>
      page.evaluate(
        async ({ path, auth }) => {
          const response = await fetch(path, {
            headers: { Authorization: auth },
          });
          const text = await response.text();
          return {
            status: response.status,
            errorCode: text ? (JSON.parse(text).errorCode ?? null) : null,
            id: text ? (JSON.parse(text).id ?? null) : null,
          };
        },
        { path, auth },
      );
    return { api, get };
  }
  const url = (organizationId: string, memberId: string) =>
    `/api/organizations/${organizationId}/members/${memberId}`;

  test('answers in GetMemberHandler’s order; a queued failure hides none of it', async ({
    page,
  }) => {
    const { api, get } = await signedIn(page);
    api.memberDetailFailures.push({ status: 503 });

    expect(
      (await get(url(acme.id, dispatcher.id), 'Bearer unknown')).status,
    ).toBe(401);
    expect(
      await get(url('0193a8c0-0000-7000-8000-00000000beef', dispatcher.id)),
    ).toEqual({ status: 404, errorCode: 'Organization.NotFound', id: null });
    // A DRIVER in globex: someone else is refused, their own is not.
    expect(await get(url(globex.id, colleagueInGlobex.id))).toEqual({
      status: 403,
      errorCode: 'Organization.Forbidden',
      id: null,
    });
    expect(await get(url(acme.id, meInGlobex.id))).toEqual({
      status: 404,
      errorCode: 'OrganizationMember.NotFound',
      id: null,
    });
    expect((await get(url(acme.id, 'not-a-guid'))).status).toBe(404);
    expect(await get(url('not-a-guid', dispatcher.id))).toEqual({
      status: 404,
      errorCode: null,
      id: null,
    });
    expect(api.memberDetailFailures).toHaveLength(1);

    // The first request that passes every check gets the queued failure.
    expect((await get(url(globex.id, ME_IN_GLOBEX))).status).toBe(503);
    expect(await get(url(globex.id, ME_IN_GLOBEX.toUpperCase()))).toEqual({
      status: 200,
      errorCode: null,
      id: ME_IN_GLOBEX,
    });
  });
});
