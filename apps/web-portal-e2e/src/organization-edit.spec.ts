import { expect, test, type Page } from '@playwright/test';
import {
  aMembership,
  anOrganization,
  aUser,
} from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const acme = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000b001',
  organizationCode: 'ACME',
  organizationName: 'Acme Logistics',
  organizationType: 'TRANSPORT_COMPANY',
  taxCode: '0101234567',
  email: 'ops@acme.vn',
  phoneNumber: '+84901234567',
  membership: aMembership(['OWNER']),
});
const globex = anOrganization({
  id: '0193a8c0-0000-7000-8000-00000000b002',
  organizationCode: 'GLOBEX',
  organizationName: 'Globex Freight',
  organizationType: 'SHIPPER',
  membership: aMembership(['DRIVER']),
});
const all = [acme, globex];

const UNKNOWN =
  'Không xác nhận được kết quả lưu. Thay đổi có thể đã được lưu. Vui lòng tải lại hồ sơ để kiểm tra trước khi lưu lại.';

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const crumbs = (page: Page) =>
  page.getByRole('navigation', { name: 'Breadcrumb' });
const name = (page: Page) => page.getByRole('textbox', { name: 'Tên tổ chức' });
const type = (page: Page) =>
  page.getByRole('combobox', { name: 'Loại tổ chức' });
const taxCode = (page: Page) =>
  page.getByRole('textbox', { name: 'Mã số thuế' });
const email = (page: Page) => page.getByRole('textbox', { name: 'E-mail' });
const phone = (page: Page) =>
  page.getByRole('textbox', { name: 'Số điện thoại' });
const save = (page: Page) => page.getByRole('button', { name: 'Lưu thay đổi' });
const profileField = (page: Page, label: string) =>
  page
    .locator('.field')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('dd');

/** Signs in straight to the edit page and waits for the form. */
async function openEdit(page: Page, api: FakeApi, id = acme.id) {
  await api.install(page);
  await signIn(
    page,
    `/login?returnUrl=${encodeURIComponent(`/organizations/${id}/edit`)}`,
  );
  await expect(heading(page)).toHaveText('Chỉnh sửa hồ sơ tổ chức');
}

test.describe('edit organization profile', () => {
  test('an OWNER edits from the profile, saves, and sees the saved profile', async ({
    page,
  }) => {
    const api = new FakeApi(aUser(), all);
    await api.install(page);
    await signIn(
      page,
      `/login?returnUrl=${encodeURIComponent(`/organizations/${acme.id}`)}`,
    );
    await expect(heading(page)).toHaveText('Acme Logistics');
    await page.getByRole('link', { name: 'Chỉnh sửa' }).click();

    await expect(page).toHaveURL(new RegExp(`/organizations/${acme.id}/edit$`));
    await expect(name(page)).toHaveValue('Acme Logistics');
    await expect(type(page)).toHaveValue('TRANSPORT_COMPANY');
    await expect(taxCode(page)).toHaveValue('0101234567');
    await expect(email(page)).toHaveValue('ops@acme.vn');
    await expect(phone(page)).toHaveValue('+84901234567');
    await expect(page.locator('.fixed')).toContainText('ACME');
    await expect(page.locator('.fixed')).toContainText('Đang hoạt động');
    await expect(
      crumbs(page).getByRole('link', { name: 'Acme Logistics' }),
    ).toBeVisible();
    await expect(crumbs(page).locator('[aria-current="page"]')).toHaveText(
      'Chỉnh sửa',
    );
    // Nothing changed yet: nothing to save.
    await expect(save(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByText('Chưa có thay đổi nào để lưu.')).toBeVisible();

    await name(page).fill('  Acme   Freight ');
    await type(page).selectOption('SHIPPER');
    await phone(page).fill('0084 912 345 678');
    await save(page).click();

    await expect(page.getByRole('status')).toHaveText('Đã lưu thay đổi.');
    expect(api.updateBodies).toEqual([
      {
        organizationName: 'Acme Freight',
        organizationType: 'SHIPPER',
        taxCode: '0101234567',
        email: 'ops@acme.vn',
        phoneNumber: '+84912345678',
      },
    ]);
    await expect(name(page)).toHaveValue('Acme Freight');
    await expect(phone(page)).toHaveValue('+84912345678');
    await expect(save(page)).toHaveAttribute('aria-disabled', 'true');

    await page.getByRole('link', { name: 'Về hồ sơ' }).click();
    await expect(page).toHaveURL(new RegExp(`/organizations/${acme.id}$`));
    await expect(heading(page)).toHaveText('Acme Freight');
    await expect(profileField(page, 'Loại tổ chức')).toHaveText('Chủ hàng');
    await expect(profileField(page, 'Số điện thoại')).toHaveText(
      '+84912345678',
    );
  });

  test('clears optional fields', async ({ page }) => {
    const api = new FakeApi(aUser(), all);
    await openEdit(page, api);

    await taxCode(page).fill('');
    await email(page).fill('');
    await phone(page).fill('');
    await save(page).click();
    await expect(page.getByRole('status')).toHaveText('Đã lưu thay đổi.');

    expect(api.updateBodies).toEqual([
      {
        organizationName: 'Acme Logistics',
        organizationType: 'TRANSPORT_COMPANY',
        taxCode: null,
        email: null,
        phoneNumber: null,
      },
    ]);
    await page.getByRole('link', { name: 'Về hồ sơ' }).click();
    await expect(profileField(page, 'Mã số thuế')).toHaveText('Chưa cập nhật');
    await expect(profileField(page, 'E-mail')).toHaveText('Chưa cập nhật');
    await expect(profileField(page, 'Số điện thoại')).toHaveText(
      'Chưa cập nhật',
    );
  });

  test('a member without ORGANIZATION.UPDATE gets no Edit action, and the edit URL refuses', async ({
    page,
  }) => {
    const api = new FakeApi(aUser(), all);
    await api.install(page);
    await signIn(
      page,
      `/login?returnUrl=${encodeURIComponent(`/organizations/${globex.id}`)}`,
    );
    await expect(heading(page)).toHaveText('Globex Freight');
    await expect(page.getByRole('link', { name: 'Chỉnh sửa' })).toHaveCount(0);

    await page.goto(`/organizations/${globex.id}/edit`);
    await expect(
      page.getByRole('heading', {
        name: 'Bạn không có quyền chỉnh sửa tổ chức này',
      }),
    ).toBeVisible();
    await expect(page.locator('form')).toHaveCount(0);
    await page.getByRole('link', { name: 'Về hồ sơ tổ chức' }).click();
    await expect(page).toHaveURL(new RegExp(`/organizations/${globex.id}$`));
    expect(api.updateBodies).toEqual([]);
  });

  test('shows client-side errors without sending, then the API’s field error', async ({
    page,
  }) => {
    const api = new FakeApi(aUser(), all);
    await openEdit(page, api);

    await name(page).fill(' ');
    await email(page).fill('ops@acme');
    await phone(page).fill('0901234567');
    await save(page).click();

    await expect(page.getByText('Vui lòng nhập tên tổ chức.')).toBeVisible();
    await expect(page.getByText('Địa chỉ e-mail không hợp lệ.')).toBeVisible();
    await expect(
      page.getByText('Số điện thoại phải ở dạng quốc tế', { exact: false }),
    ).toBeVisible();
    await expect(name(page)).toBeFocused();
    expect(api.updateBodies).toEqual([]);

    // The API refuses what the page let through: the message lands on the field.
    await name(page).fill('Acme Logistics');
    await email(page).fill('ops@acme.vn');
    await phone(page).fill('+84 900 000 000');
    api.updateFailures.push({
      status: 400,
      errorCode: 'Organization.PhoneNumberInvalid',
    });
    await save(page).click();
    await expect(
      page.getByText(
        'Không lưu được thay đổi. Vui lòng sửa các trường được đánh dấu.',
      ),
    ).toBeVisible();
    await expect(page.getByText('Số điện thoại không hợp lệ.')).toBeVisible();
    await expect(phone(page)).toBeFocused();
    await expect(phone(page)).toHaveValue('+84 900 000 000');
  });

  test('Cancel returns to the profile without saving', async ({ page }) => {
    const api = new FakeApi(aUser(), all);
    await openEdit(page, api);
    await name(page).fill('Not saved');

    await page.getByRole('link', { name: 'Hủy' }).click();
    await expect(page).toHaveURL(new RegExp(`/organizations/${acme.id}$`));
    await expect(heading(page)).toHaveText('Acme Logistics');
    expect(api.updateBodies).toEqual([]);
  });

  test('after a 409 the profile must be reloaded before saving again', async ({
    page,
  }) => {
    const api = new FakeApi(aUser(), all);
    await openEdit(page, api);
    await name(page).fill('Acme Freight');
    api.updateFailures.push({
      status: 409,
      errorCode: 'Organization.ConcurrentModification',
    });
    await save(page).click();

    await expect(page.getByRole('alert')).toContainText(
      'Tổ chức đã bị thay đổi trong lúc lưu.',
    );
    await expect(page.getByRole('alert')).toContainText('e2e'); // trace id
    await expect(save(page)).toHaveAttribute('aria-disabled', 'true');
    // Submitting anyway (Enter in a field) sends nothing.
    await name(page).press('Enter');
    expect(api.updateBodies).toHaveLength(1);

    const loadsBefore = api.profileRequests.length;
    await page.getByRole('button', { name: 'Tải lại hồ sơ' }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(name(page)).toHaveValue('Acme Logistics');
    expect(api.profileRequests.length).toBe(loadsBefore + 1);

    await name(page).fill('Acme Freight');
    await save(page).click();
    await expect(page.getByRole('status')).toHaveText('Đã lưu thay đổi.');
    expect(api.updateBodies).toHaveLength(2);
  });

  test('after 422 Organization.NotActive the page returns to read-only', async ({
    page,
  }) => {
    const api = new FakeApi(aUser(), all);
    await openEdit(page, api);
    await name(page).fill('Acme Freight');
    api.updateFailures.push({
      status: 422,
      errorCode: 'Organization.NotActive',
    });
    await save(page).click();

    await expect(
      page.getByRole('heading', { name: 'Không thể chỉnh sửa tổ chức này' }),
    ).toBeVisible();
    await expect(page.locator('form')).toHaveCount(0);
    await page.getByRole('link', { name: 'Về hồ sơ tổ chức' }).click();
    await expect(page).toHaveURL(new RegExp(`/organizations/${acme.id}$`));
  });

  test('never resends after a 5xx; a reload shows what was saved', async ({
    page,
  }) => {
    const api = new FakeApi(aUser(), all);
    await openEdit(page, api);
    await name(page).fill('Acme Freight');
    // Applied, but the answer is a 502: the outcome is unknown to the page.
    api.updateFailures.push({ status: 502, applied: true });
    await save(page).click();

    await expect(page.getByRole('alert')).toContainText(UNKNOWN);
    await expect(page.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);
    await expect(save(page)).toHaveAttribute('aria-disabled', 'true');
    // Submitting anyway (Enter in a field) sends nothing.
    await name(page).press('Enter');
    expect(api.updateBodies).toHaveLength(1);

    await page.getByRole('button', { name: 'Tải lại hồ sơ' }).click();
    await expect(name(page)).toHaveValue('Acme Freight');
    await expect(save(page)).toHaveAttribute('aria-disabled', 'true');
    expect(api.updateBodies).toHaveLength(1);
  });

  test('stacks the fields in one column on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openEdit(page, new FakeApi(aUser(), all));

    const tax = await taxCode(page).boundingBox();
    const mail = await email(page).boundingBox();
    expect(tax && mail && mail.y > tax.y).toBe(true);
    expect(tax?.x).toBe(mail?.x);
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(width).toBeLessThanOrEqual(390);
    const saveBox = await save(page).boundingBox();
    const back = await page
      .getByRole('link', { name: 'Về hồ sơ' })
      .boundingBox();
    expect(saveBox?.width).toBe(back?.width);
  });
});

/*
 * The fake API itself: the E2E tests above rely on it answering like the API.
 * These call it directly (from the page, so its route handler answers), with
 * an access token it issued to the signed-in test user.
 */
test.describe('fake API: PUT /api/organizations/{id}', () => {
  const suspended = anOrganization({
    id: '0193a8c0-0000-7000-8000-00000000b003',
    organizationCode: 'HOLD-CO',
    organizationName: 'Hold Co',
    status: 'SUSPENDED',
    membership: aMembership(['OWNER']),
  });
  const valid = {
    organizationName: 'Acme Freight',
    organizationType: 'SHIPPER',
    taxCode: null,
    email: null,
    phoneNumber: null,
  };

  async function signedIn(page: Page) {
    const api = new FakeApi(aUser(), [...all, suspended]);
    await openEdit(page, api);
    // issueTokens records the access token, then the refresh token.
    const token = api.issuedTokens.at(-2) ?? '';
    const send = (id: string, body: object, auth = `Bearer ${token}`) =>
      page.evaluate(
        async ({ id, body, auth }) => {
          const response = await fetch(`/api/organizations/${id}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: auth,
            },
            body: JSON.stringify(body),
          });
          const text = await response.text();
          return {
            status: response.status,
            body: text ? JSON.parse(text) : null,
          };
        },
        { id, body, auth },
      );
    return { api, send };
  }

  test('a queued failure never hides 401, 404, 403, 422 or 400', async ({
    page,
  }) => {
    const { api, send } = await signedIn(page);
    api.updateFailures.push({
      status: 409,
      errorCode: 'Organization.ConcurrentModification',
    });

    expect((await send(acme.id, valid, 'Bearer unknown')).status).toBe(401);
    const missing = await send('0193a8c0-0000-7000-8000-00000000beef', valid);
    expect([missing.status, missing.body.errorCode]).toEqual([
      404,
      'Organization.NotFound',
    ]);
    const driver = await send(globex.id, valid);
    expect([driver.status, driver.body.errorCode]).toEqual([
      403,
      'Organization.Forbidden',
    ]);
    const notActive = await send(suspended.id, valid);
    expect([notActive.status, notActive.body.errorCode]).toEqual([
      422,
      'Organization.NotActive',
    ]);
    const invalid = await send(acme.id, {
      ...valid,
      organizationType: 'FERRY',
    });
    expect([invalid.status, invalid.body.errorCode]).toEqual([
      400,
      'Organization.TypeInvalid',
    ]);
    expect(api.updateFailures).toHaveLength(1); // Still queued.

    // The first request that passes every check gets it, unapplied.
    const conflict = await send(acme.id, valid);
    expect([conflict.status, conflict.body.errorCode]).toEqual([
      409,
      'Organization.ConcurrentModification',
    ]);
    expect(api.updateFailures).toHaveLength(0);
    const saved = await send(acme.id, { ...valid, organizationName: 'Acme 2' });
    expect(saved.status).toBe(200);
    expect(saved.body.organizationName).toBe('Acme 2');
    expect(api.updateBodies).toHaveLength(7); // Every request recorded.
  });

  test('an applied failure makes the update, then answers the error', async ({
    page,
  }) => {
    const { api, send } = await signedIn(page);
    api.updateFailures.push({ status: 502, applied: true });

    expect((await send(acme.id, valid)).status).toBe(502);
    const again = await send(acme.id, { ...valid, organizationType: 'OTHER' });
    expect(again.body).toMatchObject({
      organizationName: 'Acme Freight',
      organizationType: 'OTHER',
    });
  });

  test('normalizes the phone number like the API', async ({ page }) => {
    const { send } = await signedIn(page);
    const phone = async (phoneNumber: string) => {
      const { status, body } = await send(acme.id, { ...valid, phoneNumber });
      return {
        status,
        phoneNumber: body.phoneNumber,
        errorCode: body.errorCode,
      };
    };
    const stored = (phoneNumber: string | null) => ({
      status: 200,
      phoneNumber,
    });
    const invalid = {
      status: 400,
      errorCode: 'Organization.PhoneNumberInvalid',
    };

    expect(await phone(' 0084 (91) 234-56.78 ')).toMatchObject(
      stored('+84912345678'),
    );
    expect(await phone('+84 912 345 678')).toMatchObject(
      stored('+84912345678'),
    );
    expect(await phone('   ')).toMatchObject(stored(null)); // Cleared.
    expect(await phone('0901234567')).toMatchObject(invalid); // National format.
    expect(await phone('+0901234567')).toMatchObject(invalid); // Leading zero.
    expect(await phone('+8490')).toMatchObject(invalid); // Too short.
    expect(await phone('+84 ' + '1'.repeat(30))).toMatchObject(invalid); // Over 32.
  });
});
