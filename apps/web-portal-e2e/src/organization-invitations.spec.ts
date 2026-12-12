import { expect, test, type Page } from '@playwright/test';
import {
  aMembership,
  anInvitation,
  anOrganization,
  aUser,
} from '@freight-platform/models/testing';
import type { Organization } from '@freight-platform/models';
import { FakeApi, signIn } from './support/fake-api';

const ME = '0193a8c0-0000-7000-8000-0000000000e1';
const acme = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000c101',
  organizationCode: 'ACME',
  organizationName: 'Acme Logistics',
  membership: aMembership(['OWNER'], ME),
});
/** Here the user is a DRIVER: neither invitation permission. */
const globex = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000c102',
  organizationCode: 'GLOBEX',
  organizationName: 'Globex Freight',
  membership: aMembership(['DRIVER'], '0193a8c0-0000-7000-8000-0000000000e2'),
});
/** Here the user is a MANAGER: READ and MANAGE, ranked below ADMIN. */
const initech = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000c103',
  organizationCode: 'INITECH',
  organizationName: 'Initech Cargo',
  membership: aMembership(['MANAGER'], '0193a8c0-0000-7000-8000-0000000000e3'),
});

/** Here the user is the OWNER of a SUSPENDED organization. */
const dormant = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000c104',
  organizationCode: 'DORMANT',
  organizationName: 'Dormant Haulage',
  status: 'SUSPENDED',
  membership: aMembership(['OWNER'], '0193a8c0-0000-7000-8000-0000000000e4'),
});

const FUTURE = '2099-01-01T08:00:00+00:00';
const PAST = '2020-01-08T08:00:00+00:00';
const pendingDriver = anInvitation({
  id: '0193a8c0-0000-7000-8000-0000000000a1',
  organizationId: acme.id,
  recipient: 'driver@example.test',
  roles: ['DRIVER'],
  expiresAt: FUTURE,
  createdAt: '2026-12-03T08:00:00+00:00',
});
/** Still PENDING in storage, but past its expiry: listed as EXPIRED. */
const overdue = anInvitation({
  id: '0193a8c0-0000-7000-8000-0000000000a2',
  organizationId: acme.id,
  recipient: 'late@example.test',
  expiresAt: PAST,
  createdAt: '2020-01-01T08:00:00+00:00',
});
const revoked = anInvitation({
  id: '0193a8c0-0000-7000-8000-0000000000a3',
  organizationId: acme.id,
  recipientType: 'PHONE',
  recipient: '+84901234567',
  status: 'REVOKED',
  expiresAt: FUTURE,
  createdAt: '2026-12-02T08:00:00+00:00',
  respondedAt: '2026-12-02T09:00:00+00:00',
  revokedByUserId: ME,
});
const pendingManager = anInvitation({
  id: '0193a8c0-0000-7000-8000-0000000000a4',
  organizationId: initech.id,
  recipient: 'boss@example.test',
  roles: ['MANAGER'],
  expiresAt: FUTURE,
  createdAt: '2026-12-04T08:00:00+00:00',
});
const pendingMember = anInvitation({
  id: '0193a8c0-0000-7000-8000-0000000000a5',
  organizationId: initech.id,
  recipient: 'member@example.test',
  roles: ['MEMBER'],
  expiresAt: FUTURE,
  createdAt: '2026-12-03T08:00:00+00:00',
});

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const recipients = (page: Page) => page.locator('tbody .recipient-value');
const statuses = (page: Page) => page.locator('tbody .status');
const dialog = (page: Page) => page.getByRole('alertdialog');
const panel = (page: Page) => page.locator('fp-invitation-create-panel');
const tokenField = (page: Page) => page.locator('#fp-invite-token');
const invitationsPath = (organization: Organization) =>
  `/organizations/${organization.id}/invitations`;

function anApi(organizations: Organization[] = [acme, globex, initech]) {
  const api = new FakeApi(aUser(), organizations);
  api.invitationsByOrganization[acme.id] = [pendingDriver, overdue, revoked];
  api.invitationsByOrganization[initech.id] = [pendingManager, pendingMember];
  return api;
}

async function openAt(page: Page, api: FakeApi, path: string) {
  await api.install(page);
  await signIn(page, `/login?returnUrl=${encodeURIComponent(path)}`);
}

/** Every trace of `token` outside the page's DOM: storage and the URL. */
async function tokenTraces(page: Page, token: string) {
  return page.evaluate((secret) => {
    const found: string[] = [];
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i) ?? '';
        if ((key + (store.getItem(key) ?? '')).includes(secret)) {
          found.push(`storage:${key}`);
        }
      }
    }
    if (location.href.includes(secret)) found.push('url');
    if (JSON.stringify(history.state ?? null).includes(secret)) {
      found.push('history.state');
    }
    if (document.cookie.includes(secret)) found.push('cookie');
    return found;
  }, token);
}

test.describe('organization invitations', () => {
  test('shows the tab to those who may see invitations, and lists them', async ({
    page,
  }) => {
    const api = anApi();
    await openAt(page, api, `/organizations/${acme.id}`);
    await expect(heading(page)).toHaveText('Acme Logistics');

    await page.getByRole('link', { name: 'Lời mời' }).click();
    await expect(page).toHaveURL(new RegExp(`${invitationsPath(acme)}$`));
    await expect(heading(page)).toHaveText('Acme Logistics');
    // Newest first; the overdue PENDING one is reported EXPIRED.
    await expect(recipients(page)).toHaveText([
      'driver@example.test',
      '+84901234567',
      'late@example.test',
    ]);
    await expect(statuses(page)).toHaveText([
      'Đang chờ',
      'Đã thu hồi',
      'Đã hết hạn',
    ]);
    await expect(page.locator('tbody .recipient-type')).toHaveText([
      'E-mail',
      'Số điện thoại',
      'E-mail',
    ]);
    // Only the pending one may be revoked.
    await expect(page.locator('tbody .row-actions button')).toHaveCount(1);
    await expect(
      page.getByRole('button', {
        name: 'Thu hồi lời mời gửi tới driver@example.test',
      }),
    ).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toContainText('Lời mời');
  });

  test('filters by status in the URL and keeps Back and Forward', async ({
    page,
  }) => {
    const api = anApi();
    await openAt(page, api, invitationsPath(acme));
    await expect(recipients(page)).toHaveCount(3);

    await page.getByLabel('Trạng thái').selectOption('REVOKED');
    await expect(page).toHaveURL(/status=REVOKED/);
    await expect(recipients(page)).toHaveText(['+84901234567']);
    expect(api.invitationListQueries.at(-1)).toContain('status=REVOKED');

    await page.goBack();
    await expect(recipients(page)).toHaveCount(3);
    await page.goForward();
    await expect(recipients(page)).toHaveText(['+84901234567']);
  });

  test('a member without either permission sees no tab and sends no request', async ({
    page,
  }) => {
    const api = anApi();
    await openAt(page, api, `/organizations/${globex.id}`);
    await expect(heading(page)).toHaveText('Globex Freight');
    await expect(page.getByRole('link', { name: 'Lời mời' })).toHaveCount(0);

    await page.goto(invitationsPath(globex));
    await expect(
      page.getByRole('heading', { name: 'Bạn không có quyền xem lời mời' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Tạo lời mời' })).toHaveCount(
      0,
    );
    expect(api.invitationListQueries).toEqual([]);
    expect(api.invitationBodies).toEqual([]);
  });

  test('creates an e-mail invitation, shows and copies its one-time token, then drops it', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const api = anApi();
    await openAt(page, api, invitationsPath(acme));
    await expect(recipients(page)).toHaveCount(3);
    const listAnswers: string[] = [];
    page.on('response', async (response) => {
      if (
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/api${invitationsPath(acme)}`
      ) {
        listAnswers.push(await response.text());
      }
    });

    await page.getByRole('button', { name: 'Tạo lời mời' }).click();
    await page
      .getByLabel('E-mail người nhận')
      .fill('  New.Person@Example.TEST ');
    await panel(page).getByRole('button', { name: 'Tạo lời mời' }).click();

    await expect(panel(page).getByRole('status')).toContainText(
      'new.person@example.test',
    );
    // One request, the e-mail only, no roles (the API's default MEMBER).
    expect(api.invitationBodies).toEqual([
      { email: 'new.person@example.test', phoneNumber: null },
    ]);
    const token = api.issuedInvitationTokens[0];
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await expect(tokenField(page)).toHaveValue(token);
    await expect(panel(page).locator('.delivery')).toHaveAttribute(
      'data-delivery',
      'NOT_SENT',
    );
    await expect(panel(page).locator('.delivery')).toContainText(
      'chưa được gửi',
    );
    await expect(page.locator('body')).not.toContainText(/đã gửi/i);
    await expect(panel(page)).toContainText('Mã này chỉ hiển thị một lần');
    await expect(panel(page)).toContainText('Thành viên');

    await panel(page).getByRole('button', { name: 'Sao chép mã' }).click();
    await expect(panel(page)).toContainText('Đã sao chép mã lời mời.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      token,
    );

    // The list is read again: the new invitation, without its token.
    await expect(recipients(page)).toHaveText([
      'new.person@example.test',
      'driver@example.test',
      '+84901234567',
      'late@example.test',
    ]);
    expect(listAnswers.length).toBeGreaterThan(0);
    for (const answer of listAnswers) {
      expect(answer).not.toContain(token);
      expect(answer).not.toContain('"token"');
    }
    expect(await tokenTraces(page, token)).toEqual([]);

    await panel(page).getByRole('button', { name: 'Đóng' }).click();
    await expect(panel(page)).toHaveCount(0);
    expect(await page.content()).not.toContain(token);
    // Opening again starts afresh: the token is gone for good.
    await page.getByRole('button', { name: 'Tạo lời mời' }).click();
    await expect(tokenField(page)).toHaveCount(0);
    expect(await page.content()).not.toContain(token);
  });

  test('creates a phone invitation with chosen roles; OWNER is never offered', async ({
    page,
  }) => {
    const api = anApi();
    await openAt(page, api, invitationsPath(acme));
    await page.getByRole('button', { name: 'Tạo lời mời' }).click();

    const choices = panel(page).locator('.role-choices label');
    await expect(choices).toHaveText([
      'Quản trị viên',
      'Quản lý',
      'Kế toán',
      'Điều phối viên',
      'Tài xế',
      'Thành viên',
    ]);
    await page.getByRole('radio', { name: 'Số điện thoại' }).check();
    await page
      .getByLabel('Số điện thoại người nhận')
      .fill('0084 (90) 765-43.21');
    await page.getByRole('checkbox', { name: 'Tài xế' }).check();
    await page.getByRole('checkbox', { name: 'Quản lý' }).check();
    await panel(page).getByRole('button', { name: 'Tạo lời mời' }).click();

    await expect(panel(page).getByRole('status')).toContainText('+84907654321');
    expect(api.invitationBodies).toEqual([
      {
        email: null,
        phoneNumber: '+84907654321',
        roles: ['MANAGER', 'DRIVER'],
      },
    ]);
    await expect(panel(page)).toContainText('Quản lý, Tài xế');
    await expect(tokenField(page)).toHaveValue(api.issuedInvitationTokens[0]);

    // "Tạo lời mời khác" drops the token and starts an empty form.
    await panel(page).getByRole('button', { name: 'Tạo lời mời khác' }).click();
    await expect(tokenField(page)).toHaveCount(0);
    await expect(page.getByLabel('E-mail người nhận')).toHaveValue('');
    expect(await page.content()).not.toContain(api.issuedInvitationTokens[0]);
  });

  test('a MANAGER may grant only lower roles and revoke only invitations it could grant', async ({
    page,
  }) => {
    const api = anApi();
    await openAt(page, api, invitationsPath(initech));
    await expect(recipients(page)).toHaveText([
      'boss@example.test',
      'member@example.test',
    ]);
    await expect(page.locator('tbody .row-actions button')).toHaveCount(1);
    await expect(
      page.getByRole('button', {
        name: 'Thu hồi lời mời gửi tới member@example.test',
      }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Tạo lời mời' }).click();
    await expect(panel(page).locator('.role-choices label')).toHaveText([
      'Kế toán',
      'Điều phối viên',
      'Tài xế',
      'Thành viên',
    ]);
  });

  test('checks the form before sending, and shows the API’s field errors', async ({
    page,
  }) => {
    const api = anApi();
    await openAt(page, api, invitationsPath(acme));
    await page.getByRole('button', { name: 'Tạo lời mời' }).click();

    await panel(page).getByRole('button', { name: 'Tạo lời mời' }).click();
    await expect(panel(page)).toContainText(
      'Vui lòng nhập e-mail của người nhận.',
    );
    await page.getByLabel('E-mail người nhận').fill('someone@localhost');
    await panel(page).getByRole('button', { name: 'Tạo lời mời' }).click();
    await expect(panel(page)).toContainText('E-mail người nhận không hợp lệ.');
    expect(api.invitationBodies).toEqual([]);

    // A pending invitation exists for this recipient: 409 on the field.
    await page.getByLabel('E-mail người nhận').fill('driver@example.test');
    await panel(page).getByRole('button', { name: 'Tạo lời mời' }).click();
    await expect(
      panel(page).locator('.field fp-ui-field-error'),
    ).not.toBeEmpty();
    await expect(page.getByLabel('E-mail người nhận')).toHaveValue(
      'driver@example.test',
    );
    expect(api.invitationBodies).toHaveLength(1);
    await expect(tokenField(page)).toHaveCount(0);
  });

  test('an unconfirmed create is never resent: the list shows what happened', async ({
    page,
  }) => {
    const api = anApi();
    // The server creates it, then the answer is lost (502).
    api.invitationCreateFailures.push({ status: 502, applied: true });
    await openAt(page, api, invitationsPath(acme));
    await page.getByRole('button', { name: 'Tạo lời mời' }).click();
    await page.getByLabel('E-mail người nhận').fill('lost@example.test');
    await panel(page).getByRole('button', { name: 'Tạo lời mời' }).click();

    await expect(panel(page).getByRole('alert')).toContainText(
      'Không xác nhận được kết quả tạo lời mời',
    );
    await expect(
      panel(page).getByRole('button', { name: 'Thử lại' }),
    ).toHaveCount(0);
    await expect(tokenField(page)).toHaveCount(0);
    // Read again: it was created; its token was never seen.
    await expect(recipients(page).first()).toHaveText('lost@example.test');
    expect(api.invitationBodies).toHaveLength(1);
    expect(await page.content()).not.toContain(api.issuedInvitationTokens[0]);
  });

  test('revokes a pending invitation after confirmation', async ({ page }) => {
    const api = anApi();
    await openAt(page, api, invitationsPath(acme));
    await page
      .getByRole('button', {
        name: 'Thu hồi lời mời gửi tới driver@example.test',
      })
      .click();

    await expect(dialog(page)).toContainText('không thể khôi phục');
    await dialog(page).getByRole('button', { name: 'Hủy' }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(api.invitationRevokeRequests).toEqual([]);

    await page
      .getByRole('button', {
        name: 'Thu hồi lời mời gửi tới driver@example.test',
      })
      .click();
    await dialog(page).getByRole('button', { name: 'Thu hồi lời mời' }).click();

    await expect(page.locator('.notice')).toHaveText(
      'Đã thu hồi lời mời gửi tới driver@example.test.',
    );
    await expect(statuses(page)).toHaveText([
      'Đã thu hồi',
      'Đã thu hồi',
      'Đã hết hạn',
    ]);
    await expect(page.locator('tbody .row-actions button')).toHaveCount(0);
    expect(api.invitationRevokeRequests).toHaveLength(1);
  });

  test('an invitation no longer pending is explained and the list read again', async ({
    page,
  }) => {
    const api = anApi();
    await openAt(page, api, invitationsPath(acme));
    await expect(recipients(page)).toHaveCount(3);
    // Accepted elsewhere after the list was read.
    api.invitationsByOrganization[acme.id] = [
      { ...pendingDriver, status: 'ACCEPTED', respondedAt: FUTURE },
      overdue,
      revoked,
    ];

    await page
      .getByRole('button', {
        name: 'Thu hồi lời mời gửi tới driver@example.test',
      })
      .click();
    await dialog(page).getByRole('button', { name: 'Thu hồi lời mời' }).click();

    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator('.notice')).toContainText(
      'Danh sách lời mời đã được tải lại.',
    );
    await expect(statuses(page).first()).toHaveText('Đã chấp nhận');
    await expect(page.locator('tbody .row-actions button')).toHaveCount(0);
    expect(api.invitationRevokeRequests).toHaveLength(1);
  });

  test('a 5xx on revoke keeps the dialog; Retry is the user’s choice', async ({
    page,
  }) => {
    const api = anApi();
    api.invitationRevokeFailures.push({ status: 503 });
    await openAt(page, api, invitationsPath(acme));
    await page
      .getByRole('button', {
        name: 'Thu hồi lời mời gửi tới driver@example.test',
      })
      .click();
    await dialog(page).getByRole('button', { name: 'Thu hồi lời mời' }).click();

    await expect(dialog(page).getByRole('alert')).toContainText(
      'Chưa xác nhận được kết quả',
    );
    expect(api.invitationRevokeRequests).toHaveLength(1);
    await dialog(page).getByRole('button', { name: 'Thử lại' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(statuses(page).first()).toHaveText('Đã thu hồi');
    expect(api.invitationRevokeRequests).toHaveLength(2);
  });

  test('a suspended organization stays readable but offers no changes', async ({
    page,
  }) => {
    const suspended = { ...acme, status: 'SUSPENDED' as const };
    const api = anApi([suspended, globex, initech]);
    await openAt(page, api, invitationsPath(suspended));

    await expect(recipients(page)).toHaveCount(3);
    await expect(page.locator('.info')).toContainText(
      'không ở trạng thái hoạt động',
    );
    await expect(page.getByRole('button', { name: 'Tạo lời mời' })).toHaveCount(
      0,
    );
    await expect(page.locator('tbody .row-actions button')).toHaveCount(0);
  });

  test('fits a phone screen', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    const api = anApi();
    await openAt(page, api, invitationsPath(acme));
    await expect(recipients(page)).toHaveCount(3);
    await page.getByRole('button', { name: 'Tạo lời mời' }).click();
    await page.getByLabel('E-mail người nhận').fill('phone@example.test');
    await panel(page).getByRole('button', { name: 'Tạo lời mời' }).click();
    await expect(tokenField(page)).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });
});

/**
 * The fake API itself: the tests above rely on it answering like the
 * invitation handlers. These call it directly (from the page, so its route
 * handler answers), with an access token it issued to the user.
 */
test.describe('fake API: invitations', () => {
  async function signedIn(
    page: Page,
    organizations: Organization[] = [acme, globex, initech],
  ) {
    const api = anApi(organizations);
    await openAt(page, api, `/organizations/${acme.id}`);
    await expect(heading(page)).toHaveText('Acme Logistics');
    const token = api.issuedTokens.at(-2) ?? '';
    const send = (
      method: string,
      path: string,
      body?: unknown,
      auth = `Bearer ${token}`,
    ) =>
      page.evaluate(
        async ({ method, path, body, auth }) => {
          const response = await fetch(path, {
            method,
            headers: {
              Authorization: auth,
              ...(body === undefined
                ? {}
                : { 'Content-Type': 'application/json' }),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
          });
          const text = await response.text();
          const json = text ? JSON.parse(text) : null;
          return {
            status: response.status,
            errorCode: json?.errorCode ?? null,
            cacheControl: response.headers.get('cache-control'),
            text,
            json,
          };
        },
        { method, path, body, auth },
      );
    return { api, send };
  }
  const create = (organization: Organization) =>
    `/api/organizations/${organization.id}/invitations`;
  const revokePath = (organization: Organization, id: string) =>
    `/api/organizations/${organization.id}/invitations/${id}/revoke`;
  const MISSING = '0193a8c0-0000-7000-8000-00000000beef';
  const missingOrg = { ...acme, id: MISSING };
  /** Status and errorCode only (a model 400 has no errorCode). */
  const outcome = async (
    answer: Promise<{ status: number; errorCode: string | null }>,
  ) => {
    const { status, errorCode } = await answer;
    return { status, errorCode };
  };
  const model400 = { status: 400, errorCode: null };

  test('create: with several faults at once, the first in the backend’s order wins', async ({
    page,
  }) => {
    const { api, send } = await signedIn(page, [
      acme,
      globex,
      initech,
      dormant,
    ]);
    api.invitationCreateFailures.push({ status: 503 });
    const long = `${'a'.repeat(250)}@example.test`;
    const post = (organization: Organization, body?: unknown, auth?: string) =>
      outcome(send('POST', create(organization), body, auth));

    // 1. Authentication comes first, before model validation.
    expect(await post(missingOrg, { email: long }, 'Bearer unknown')).toEqual({
      status: 401,
      errorCode: null,
    });
    // 2. Model validation ([ApiController]) runs before the handler, so it
    //    beats the handler's 404, 403 and 422.
    expect(await post(missingOrg, { email: long })).toEqual(model400);
    expect(await post(globex, { phoneNumber: '+'.padEnd(33, '1') })).toEqual(
      model400,
    );
    expect(
      await post(dormant, {
        email: 'a@example.test',
        roles: Array(8).fill('MEMBER'),
      }),
    ).toEqual(model400);
    expect(await post(missingOrg)).toEqual(model400); // No body at all.
    expect(await post(missingOrg, ['MEMBER'])).toEqual(model400);
    expect(await post(globex, { email: 42 })).toEqual(model400);
    expect(
      await post(dormant, { email: 'a@example.test', roles: 'ADMIN' }),
    ).toEqual(model400);
    expect(
      await post(dormant, { email: 'a@example.test', roles: [1] }),
    ).toEqual(model400);
    // 3. 404 before 403, 422 and every field.
    expect(
      await post(missingOrg, {
        email: 'a@localhost',
        phoneNumber: '1',
        roles: ['OWNER', 'SUPERVISOR'],
      }),
    ).toEqual({ status: 404, errorCode: 'Organization.NotFound' });
    // 4. 403 (no INVITATION.MANAGE) before the recipient and roles.
    expect(
      await post(globex, { email: 'a@localhost', roles: ['SUPERVISOR'] }),
    ).toEqual({ status: 403, errorCode: 'Organization.Forbidden' });
    // 5. 422 NotActive before the recipient and roles.
    expect(
      await post(dormant, {
        email: 'a@example.test',
        phoneNumber: '+84901234567',
        roles: ['OWNER'],
      }),
    ).toEqual({ status: 422, errorCode: 'Organization.NotActive' });
    // 6. The recipient before the roles.
    expect(
      await post(acme, {
        email: 'a@example.test',
        phoneNumber: '+84901234567',
        roles: ['SUPERVISOR'],
      }),
    ).toEqual({ status: 400, errorCode: 'Invitation.RecipientRequired' });
    expect(
      await post(acme, { email: 'a@localhost', roles: ['OWNER'] }),
    ).toEqual({
      status: 400,
      errorCode: 'Invitation.RecipientEmailInvalid',
    });
    expect(
      await post(acme, { phoneNumber: '0901234567', roles: ['SUPERVISOR'] }),
    ).toEqual({ status: 400, errorCode: 'Invitation.RecipientPhoneInvalid' });
    // 7. Each distinct role in order: the first fault decides.
    expect(
      await post(acme, {
        email: 'a@example.test',
        roles: ['OWNER', 'SUPERVISOR'],
      }),
    ).toEqual({ status: 403, errorCode: 'OrganizationRole.NotGrantable' });
    expect(
      await post(acme, {
        email: 'a@example.test',
        roles: ['SUPERVISOR', 'OWNER'],
      }),
    ).toEqual({ status: 400, errorCode: 'OrganizationRole.Unknown' });
    // 8. The roles before the pending-invitation conflict.
    expect(
      await post(acme, { email: 'driver@example.test', roles: ['SUPERVISOR'] }),
    ).toEqual({ status: 400, errorCode: 'OrganizationRole.Unknown' });
    expect(
      await post(initech, { email: 'member@example.test', roles: ['ADMIN'] }),
    ).toEqual({ status: 403, errorCode: 'OrganizationRole.NotGrantable' });
    expect(await post(acme, { email: 'driver@example.test' })).toEqual({
      status: 409,
      errorCode: 'Invitation.AlreadyPending',
    });
    // None of these met the queued failure, and none created anything.
    expect(api.issuedInvitationTokens).toEqual([]);
    expect(api.invitationCreateFailures).toHaveLength(1);
    expect((await post(acme, { email: 'fresh@example.test' })).status).toBe(
      503,
    );
    expect(api.invitationCreateFailures).toHaveLength(0);
  });

  test('revoke: with several faults at once, the first in the backend’s order wins', async ({
    page,
  }) => {
    const overdueManager = anInvitation({
      id: '0193a8c0-0000-7000-8000-0000000000a6',
      organizationId: initech.id,
      recipient: 'old-boss@example.test',
      roles: ['MANAGER'],
      expiresAt: PAST,
      createdAt: '2020-01-01T08:00:00+00:00',
    });
    const retiredRole = anInvitation({
      id: '0193a8c0-0000-7000-8000-0000000000a7',
      organizationId: initech.id,
      recipient: 'retired@example.test',
      roles: ['FERRY_CAPTAIN', 'DRIVER'],
      expiresAt: FUTURE,
      createdAt: '2026-12-01T08:00:00+00:00',
    });
    const dormantInvite = anInvitation({
      id: '0193a8c0-0000-7000-8000-0000000000a8',
      organizationId: dormant.id,
      recipient: 'asleep@example.test',
      status: 'REVOKED',
      expiresAt: PAST,
    });
    const { api, send } = await signedIn(page, [
      acme,
      globex,
      initech,
      dormant,
    ]);
    api.invitationsByOrganization[initech.id] = [
      pendingManager,
      pendingMember,
      overdueManager,
      retiredRole,
    ];
    api.invitationsByOrganization[dormant.id] = [dormantInvite];
    api.invitationRevokeFailures.push({ status: 503 });
    const revoke = (organization: Organization, id: string, auth?: string) =>
      outcome(send('POST', revokePath(organization, id), undefined, auth));

    expect(await revoke(missingOrg, MISSING, 'Bearer unknown')).toEqual({
      status: 401,
      errorCode: null,
    });
    // 404 before everything else.
    expect(await revoke(missingOrg, MISSING)).toEqual({
      status: 404,
      errorCode: 'Organization.NotFound',
    });
    // 403 (no MANAGE) before the invitation is even looked up.
    expect(await revoke(globex, MISSING)).toEqual({
      status: 403,
      errorCode: 'Organization.Forbidden',
    });
    // 422 NotActive before the invitation's own state (it is REVOKED too).
    expect(await revoke(dormant, dormantInvite.id)).toEqual({
      status: 422,
      errorCode: 'Organization.NotActive',
    });
    // The invitation must belong to this organization.
    expect(await revoke(acme, pendingManager.id)).toEqual({
      status: 404,
      errorCode: 'Invitation.NotFound',
    });
    // Its status before the roles: a MANAGER could not grant MANAGER, but
    // the overdue invitation answers Expired first.
    expect(await revoke(initech, overdueManager.id)).toEqual({
      status: 422,
      errorCode: 'Invitation.Expired',
    });
    expect(await revoke(initech, pendingManager.id)).toEqual({
      status: 403,
      errorCode: 'OrganizationRole.NotGrantable',
    });
    // None of these met the queued failure.
    expect(api.invitationRevokeFailures).toHaveLength(1);
    // A role the organization no longer has is left out: only DRIVER counts.
    expect(await revoke(initech, retiredRole.id)).toEqual({
      status: 503,
      errorCode: null,
    });
    expect(
      (await send('POST', revokePath(initech, retiredRole.id))).json.status,
    ).toBe('REVOKED');
  });

  test('list: with several faults at once, the first in the backend’s order wins', async ({
    page,
  }) => {
    const { api, send } = await signedIn(page);
    api.invitationListFailures.push({ status: 503 });
    const list = (organization: Organization, query: string, auth?: string) =>
      outcome(send('GET', `${create(organization)}${query}`, undefined, auth));

    expect(await list(missingOrg, '?page=abc', 'Bearer unknown')).toEqual({
      status: 401,
      errorCode: null,
    });
    // Query binding (int?) before the handler's 404 and 403.
    expect(await list(missingOrg, '?page=abc&status=GONE')).toEqual(model400);
    expect(await list(globex, '?pageSize=1.5')).toEqual(model400);
    expect(await list(acme, '?page=99999999999')).toEqual(model400);
    expect(await list(missingOrg, '?status=GONE&page=0')).toEqual({
      status: 404,
      errorCode: 'Organization.NotFound',
    });
    expect(await list(globex, '?status=GONE&page=0')).toEqual({
      status: 403,
      errorCode: 'Organization.Forbidden',
    });
    // The status before the paging.
    expect(await list(acme, '?status=GONE&page=0')).toEqual({
      status: 400,
      errorCode: 'Invitation.StatusInvalid',
    });
    expect(await list(acme, '?page=100001')).toEqual({
      status: 400,
      errorCode: 'Paging.Invalid',
    });
    expect(await list(acme, '?pageSize=101')).toEqual({
      status: 400,
      errorCode: 'Paging.Invalid',
    });
    // None of these met the queued failure; blank values are the defaults.
    expect(api.invitationListFailures).toHaveLength(1);
    expect((await list(acme, '?page=&pageSize= ')).status).toBe(503);
    const listed = await send('GET', `${create(acme)}?page=&status= `);
    expect(listed.json).toMatchObject({ page: 1, pageSize: 20, totalCount: 3 });
  });

  test('answers create in CreateInvitationHandler’s order', async ({
    page,
  }) => {
    const { api, send } = await signedIn(page);
    api.invitationCreateFailures.push({ status: 503 });
    const ok = { email: 'x@example.test' };

    expect(
      (await send('POST', create(acme), ok, 'Bearer unknown')).status,
    ).toBe(401);
    expect(
      (
        await send('POST', create(acme), {
          email: `${'a'.repeat(250)}@example.test`,
        })
      ).status,
    ).toBe(400);
    const missing = `/api/organizations/0193a8c0-0000-7000-8000-00000000beef/invitations`;
    expect((await send('POST', missing, ok)).errorCode).toBe(
      'Organization.NotFound',
    );
    expect((await send('POST', create(globex), ok)).errorCode).toBe(
      'Organization.Forbidden',
    );
    expect(
      (
        await send('POST', create(acme), {
          email: 'a@example.test',
          phoneNumber: '+84901234567',
        })
      ).errorCode,
    ).toBe('Invitation.RecipientRequired');
    expect((await send('POST', create(acme), {})).errorCode).toBe(
      'Invitation.RecipientRequired',
    );
    expect(
      (await send('POST', create(acme), { email: 'a@localhost' })).errorCode,
    ).toBe('Invitation.RecipientEmailInvalid');
    expect(
      (await send('POST', create(acme), { phoneNumber: '0901234567' }))
        .errorCode,
    ).toBe('Invitation.RecipientPhoneInvalid');
    expect(
      (await send('POST', create(acme), { ...ok, roles: ['SUPERVISOR'] }))
        .errorCode,
    ).toBe('OrganizationRole.Unknown');
    expect(
      (await send('POST', create(acme), { ...ok, roles: ['OWNER'] })).errorCode,
    ).toBe('OrganizationRole.NotGrantable');
    expect(
      (await send('POST', create(initech), { ...ok, roles: ['MANAGER'] }))
        .errorCode,
    ).toBe('OrganizationRole.NotGrantable');
    expect(
      (await send('POST', create(acme), { email: 'Driver@Example.test' }))
        .errorCode,
    ).toBe('Invitation.AlreadyPending');
    // Only now does the queued failure apply; nothing was created by it.
    expect((await send('POST', create(acme), ok)).status).toBe(503);
    expect(api.issuedInvitationTokens).toEqual([]);

    const made = await send('POST', create(acme), {
      email: ' X@Example.TEST ',
      roles: ['driver', 'MANAGER', 'DRIVER'],
    });
    expect(made.status).toBe(201);
    expect(made.cacheControl).toBe('no-store');
    expect(made.json.delivery).toBe('NOT_SENT');
    expect(made.json.token).toBe(api.issuedInvitationTokens[0]);
    expect(made.json.invitation).toMatchObject({
      recipientType: 'EMAIL',
      recipient: 'x@example.test',
      roles: ['MANAGER', 'DRIVER'],
      status: 'PENDING',
    });
    expect(made.json.invitation.token).toBeUndefined();
  });

  test('never returns a token from the list, and reports overdue ones EXPIRED', async ({
    page,
  }) => {
    const { api, send } = await signedIn(page);
    const made = await send('POST', create(acme), { email: 'y@example.test' });
    expect(made.status).toBe(201);

    const listed = await send('GET', `${create(acme)}?status=pending`);
    expect(listed.status).toBe(200);
    expect(listed.text).not.toContain(api.issuedInvitationTokens[0]);
    expect(listed.text).not.toContain('"token"');
    expect(
      listed.json.items.map((i: { recipient: string }) => i.recipient),
    ).toEqual(['y@example.test', 'driver@example.test']);

    const expired = await send('GET', `${create(acme)}?status=EXPIRED`);
    expect(
      expired.json.items.map((i: { recipient: string }) => i.recipient),
    ).toEqual(['late@example.test']);
    expect((await send('GET', `${create(acme)}?status=GONE`)).errorCode).toBe(
      'Invitation.StatusInvalid',
    );
    expect((await send('GET', create(globex))).errorCode).toBe(
      'Organization.Forbidden',
    );
    // An expired pending invitation does not block a new one.
    expect(
      (await send('POST', create(acme), { email: 'late@example.test' })).status,
    ).toBe(201);
  });

  test('answers revoke in RevokeInvitationHandler’s order', async ({
    page,
  }) => {
    const { api, send } = await signedIn(page);
    api.invitationRevokeFailures.push({ status: 503 });
    const revokePath = (organization: Organization, id: string) =>
      `/api/organizations/${organization.id}/invitations/${id}/revoke`;

    expect(
      (await send('POST', revokePath(globex, pendingDriver.id))).errorCode,
    ).toBe('Organization.Forbidden');
    expect(
      (
        await send(
          'POST',
          revokePath(acme, '0193a8c0-0000-7000-8000-00000000beef'),
        )
      ).errorCode,
    ).toBe('Invitation.NotFound');
    expect((await send('POST', revokePath(acme, overdue.id))).errorCode).toBe(
      'Invitation.Expired',
    );
    expect((await send('POST', revokePath(acme, revoked.id))).errorCode).toBe(
      'Invitation.Revoked',
    );
    expect(
      (await send('POST', revokePath(initech, pendingManager.id))).errorCode,
    ).toBe('OrganizationRole.NotGrantable');
    expect(
      (await send('POST', revokePath(acme, pendingDriver.id))).status,
    ).toBe(503);
    const done = await send('POST', revokePath(acme, pendingDriver.id));
    expect(done.status).toBe(200);
    expect(done.json.status).toBe('REVOKED');
    expect(done.json.revokedByUserId).toBe(aUser().id);
    expect(
      (await send('POST', revokePath(acme, pendingDriver.id))).errorCode,
    ).toBe('Invitation.Revoked');
  });
});
