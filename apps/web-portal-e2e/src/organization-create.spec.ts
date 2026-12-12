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

async function openForm(page: Page, api: FakeApi) {
  await api.install(page);
  await signIn(
    page,
    `/login?returnUrl=${encodeURIComponent('/organizations/new')}`,
  );
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Tạo tổ chức',
  );
}

const field = (page: Page, label: string) =>
  page.getByLabel(label, { exact: false }).first();

async function fillRequired(page: Page, code = 'new-co') {
  await page.getByRole('textbox', { name: 'Tên tổ chức' }).fill('  New   Co ');
  await page.getByRole('textbox', { name: 'Mã tổ chức' }).fill(code);
  await page
    .getByRole('combobox', { name: 'Loại tổ chức' })
    .selectOption('SHIPPER');
}

test.describe('create organization', () => {
  test('opens from the list, with a breadcrumb back to it', async ({
    page,
  }) => {
    const api = new FakeApi(aUser(), [acme]);
    await api.install(page);
    await signIn(page, '/login?returnUrl=%2Forganizations');
    await page.getByRole('link', { name: 'Tạo tổ chức' }).first().click();

    await expect(page).toHaveURL(/\/organizations\/new$/);
    await expect(page).toHaveTitle('Tạo tổ chức | FreightPlatform Portal');
    await expect(
      page.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toContainText('Tổ chức');
    await expect(
      page.getByRole('combobox', { name: 'Loại tổ chức' }).locator('option'),
    ).toHaveText([
      'Chọn loại tổ chức',
      'Chủ hàng',
      'Công ty vận tải',
      'Đơn vị kho bãi',
      'Khác',
    ]);
  });

  test('creates an organization and opens it, keeping the active one', async ({
    page,
  }) => {
    const api = new FakeApi(aUser(), [acme]);
    await openForm(page, api);
    await expect(page.locator('.account-organization')).toHaveText(
      'Acme Logistics',
    );

    await fillRequired(page);
    await page
      .getByRole('textbox', { name: 'Mã số thuế' })
      .fill('0101 234 567');
    await page.getByRole('textbox', { name: 'E-mail' }).fill('Ops@NewCo.VN');
    await page
      .getByRole('textbox', { name: 'Số điện thoại' })
      .fill('0084 901 234 567');
    await page.getByRole('button', { name: 'Tạo tổ chức' }).click();

    await expect(page).toHaveURL(/\/organizations\/0193a8c0-[0-9a-f-]+$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Hồ sơ tổ chức',
    );
    expect(api.createBodies).toEqual([
      {
        organizationCode: 'NEW-CO',
        organizationName: 'New Co',
        organizationType: 'SHIPPER',
        taxCode: '0101234567',
        email: 'ops@newco.vn',
        phoneNumber: '+84901234567',
      },
    ]);
    // Creating does not switch the active organization (B1).
    await expect(page.locator('.account-organization')).toHaveText(
      'Acme Logistics',
    );

    await page.goto('/organizations');
    await expect(
      page.getByRole('row').filter({ hasText: 'New Co' }),
    ).toContainText('Chủ sở hữu');
  });

  test('checks required and invalid fields before sending', async ({
    page,
  }) => {
    const api = new FakeApi(aUser(), [acme]);
    await openForm(page, api);

    await page.getByRole('button', { name: 'Tạo tổ chức' }).click();
    await expect(page.getByText('Vui lòng nhập tên tổ chức.')).toBeVisible();
    await expect(page.getByText('Vui lòng nhập mã tổ chức.')).toBeVisible();
    await expect(page.getByText('Vui lòng chọn loại tổ chức.')).toBeVisible();
    await expect(
      page.getByRole('textbox', { name: 'Tên tổ chức' }),
    ).toBeFocused();
    await expect(
      page.getByRole('textbox', { name: 'Tên tổ chức' }),
    ).toHaveAttribute('aria-invalid', 'true');

    await fillRequired(page, 'NEW--CO');
    await page.getByRole('textbox', { name: 'E-mail' }).fill('ops@localhost');
    await page
      .getByRole('textbox', { name: 'Số điện thoại' })
      .fill('0901234567');
    await page.getByRole('button', { name: 'Tạo tổ chức' }).click();

    await expect(
      page.getByText('Mã tổ chức phải dài 3–32 ký tự'),
    ).toBeVisible();
    await expect(page.getByText('Địa chỉ e-mail không hợp lệ.')).toBeVisible();
    await expect(
      page.getByText('Số điện thoại phải ở dạng quốc tế'),
    ).toBeVisible();
    await expect(
      page.getByRole('textbox', { name: 'Mã tổ chức' }),
    ).toBeFocused();
    expect(api.createBodies).toEqual([]);
  });

  test('shows a taken code on its field', async ({ page }) => {
    const api = new FakeApi(aUser(), [acme]);
    await openForm(page, api);

    await fillRequired(page, ' acme ');
    await page.getByRole('button', { name: 'Tạo tổ chức' }).click();

    await expect(page.getByRole('alert')).toContainText(
      'Vui lòng sửa các trường được đánh dấu.',
    );
    const code = page.getByRole('textbox', { name: 'Mã tổ chức' });
    await expect(
      page.getByText('Mã tổ chức này đã được sử dụng.'),
    ).toBeVisible();
    await expect(code).toBeFocused();
    await expect(code).toHaveAttribute('aria-invalid', 'true');
    await expect(page).toHaveURL(/\/organizations\/new$/);

    await code.fill('acme-2');
    await expect(page.getByText('Mã tổ chức này đã được sử dụng.')).toHaveCount(
      0,
    );
    await page.getByRole('button', { name: 'Tạo tổ chức' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Hồ sơ tổ chức',
    );
  });

  test('never resends a create whose outcome is unknown, and leads to the list', async ({
    page,
  }) => {
    const api = new FakeApi(aUser(), [acme]);
    // Created on the server, but the answer is a 503.
    api.createdButFailed.push(503);
    await openForm(page, api);

    await fillRequired(page);
    await page.getByRole('button', { name: 'Tạo tổ chức' }).click();
    const alert = page.getByRole('alert');
    await expect(alert).toContainText(
      'Không xác nhận được kết quả tạo tổ chức. Tổ chức có thể đã được tạo.',
    );
    await expect(alert).toContainText('Mã tham chiếu: e2e');
    await expect(page.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);
    expect(api.createBodies).toHaveLength(1);

    await alert.getByRole('link', { name: 'Xem danh sách tổ chức' }).click();
    await expect(page).toHaveURL(/\/organizations$/);
    await expect(
      page.getByRole('row').filter({ hasText: 'New Co' }),
    ).toBeVisible();
    expect(api.createBodies).toHaveLength(1);
  });

  test('explains a taken code after an uncertain attempt as possibly created', async ({
    page,
  }) => {
    const api = new FakeApi(aUser(), [acme]);
    api.createdButFailed.push(502);
    await openForm(page, api);

    await fillRequired(page);
    await page.getByRole('button', { name: 'Tạo tổ chức' }).click();
    await expect(page.getByRole('alert')).toContainText(
      'Không xác nhận được kết quả',
    );
    // The user sends again by hand.
    await page.getByRole('button', { name: 'Tạo tổ chức' }).click();

    await expect(
      page.getByText('có thể bởi chính tổ chức bạn vừa tạo ở lần gửi trước'),
    ).toBeVisible();
    await expect(
      page.getByRole('textbox', { name: 'Mã tổ chức' }),
    ).toBeFocused();
    await expect(
      page.getByRole('link', { name: 'Xem danh sách tổ chức' }),
    ).toBeVisible();
    expect(api.createBodies).toHaveLength(2);
  });

  test('offers Thử lại when the API refused before creating (429)', async ({
    page,
  }) => {
    const api = new FakeApi(aUser(), [acme]);
    api.createFailures.push(429);
    await openForm(page, api);

    await fillRequired(page);
    await page.getByRole('button', { name: 'Tạo tổ chức' }).click();
    await expect(page.getByRole('alert')).toContainText(
      'Bạn thao tác quá nhiều lần',
    );
    await expect(
      page.getByRole('link', { name: 'Xem danh sách tổ chức' }),
    ).toHaveCount(0);

    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Hồ sơ tổ chức',
    );
    expect(api.createBodies).toHaveLength(2);
  });

  test('cancels back to the list without sending', async ({ page }) => {
    const api = new FakeApi(aUser(), [acme]);
    await openForm(page, api);

    await fillRequired(page);
    await page.getByRole('link', { name: 'Hủy' }).click();

    await expect(page).toHaveURL(/\/organizations$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tổ chức');
    expect(api.createBodies).toEqual([]);
  });

  test('stacks the fields in one column on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openForm(page, new FakeApi(aUser(), [acme]));

    const code = await field(page, 'Mã tổ chức').boundingBox();
    const type = await field(page, 'Loại tổ chức').boundingBox();
    expect(code && type && type.y > code.y).toBe(true);
    expect(code?.x).toBe(type?.x);
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(width).toBeLessThanOrEqual(390);
    const submit = await page
      .getByRole('button', { name: 'Tạo tổ chức' })
      .boundingBox();
    const cancel = await page.getByRole('link', { name: 'Hủy' }).boundingBox();
    expect(submit?.width).toBe(cancel?.width);
  });
});
