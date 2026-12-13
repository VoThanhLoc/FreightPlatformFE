import { expect, test, type Page } from '@playwright/test';
import {
  aMembership,
  anOrganization,
  aUser,
} from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const user = aUser();

/** The caller is ADMIN: the API lets them register vehicles for it. */
const acme = anOrganization({
  id: '0193a8c0-0000-7000-8000-0000000000c1',
  organizationCode: 'ACME',
  organizationName: 'Acme Logistics',
  membership: aMembership(['ADMIN']),
});
/** The caller is a DRIVER: the API refuses them (no OWNERSHIP.MANAGE). */
const globex = anOrganization({
  id: '0193a8c0-0000-7000-8000-0000000000c2',
  organizationCode: 'GLOBEX',
  organizationName: 'Globex Freight',
  membership: aMembership(['DRIVER']),
});
const initech = anOrganization({
  id: '0193a8c0-0000-7000-8000-0000000000c3',
  organizationCode: 'INITECH',
  organizationName: 'Initech Cargo',
  membership: aMembership(['OWNER']),
  status: 'SUSPENDED',
});

const field = (page: Page, name: string) => page.locator(`#fp-veh-${name}`);
const errorOf = (page: Page, name: string) =>
  page.locator(`#fp-veh-${name}-error`);

async function openRegistration(
  page: Page,
  setup: (api: FakeApi) => void = () => undefined,
) {
  const api = new FakeApi(user, [acme, globex, initech]);
  setup(api);
  await api.install(page);
  await signIn(page, `/login?returnUrl=${encodeURIComponent('/vehicles')}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Phương tiện',
  );
  await page.getByRole('link', { name: 'Đăng ký phương tiện' }).click();
  await expect(page).toHaveURL(/\/vehicles\/new$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Đăng ký phương tiện',
  );
  await expect(field(page, 'vehicleType')).toBeVisible();
  return api;
}

/** A personal truck with a box: the required fields only. */
async function fillRequired(page: Page, plate = '51c-123.45') {
  await field(page, 'licensePlate').fill(plate);
  await page.getByLabel('Cá nhân (chính tôi)').check();
  await field(page, 'ownershipStartDate').fill('2026-12-01');
  await field(page, 'vehicleType').selectOption('TRUCK');
  await field(page, 'bodyType').selectOption('BOX');
  await field(page, 'designGrossWeight').fill('15000');
  await field(page, 'payloadCapacity').fill('8250,5');
  await field(page, 'length').fill('9.5');
  await field(page, 'width').fill('2,45');
  await field(page, 'height').fill('3.2');
}

const submit = (page: Page) =>
  page.getByRole('button', { name: 'Đăng ký phương tiện' }).click();

test.describe('vehicle registration', () => {
  test('registers a personal vehicle, shows its pending verification and opens it', async ({
    page,
  }) => {
    const api = await openRegistration(page);
    await fillRequired(page);
    const answer = page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/vehicles') && r.request().method() === 'POST',
    );
    await submit(page);
    // The 201 lists the registrant's permissions; the page offers no action yet.
    expect(
      ((await (await answer).json()) as { permissions: string[] }).permissions,
    ).toHaveLength(6);

    const result = page.locator('.result');
    await expect(
      result.getByRole('heading', { name: 'Đã đăng ký phương tiện' }),
    ).toBeFocused();
    await expect(result).toContainText('51C12345');
    await expect(result.locator('fp-ui-status-tag')).toHaveText('Chờ xác minh');
    await expect(result).toContainText(
      'đang chờ quản trị viên nền tảng xác minh',
    );
    expect(api.vehicleRegisterBodies).toEqual([
      {
        licensePlate: '51C12345',
        specification: {
          vehicleType: 'TRUCK',
          bodyType: 'BOX',
          manufacturer: null,
          model: null,
          manufactureYear: null,
          color: null,
          designGrossWeight: 15000,
          payloadCapacity: 8250.5,
          length: 9.5,
          width: 2.45,
          height: 3.2,
          volume: null,
          hasTrailer: false,
          trailerType: null,
          trailerGrossWeight: null,
          transmissionType: null,
          specialVehicleType: null,
        },
        ownerType: 'USER',
        ownerOrganizationId: null,
        ownershipStartDate: '2026-12-01',
      },
    ]);

    await page.getByRole('link', { name: 'Xem chi tiết phương tiện' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      '51C12345',
    );
    await expect(page.locator('section[data-section="general"]')).toContainText(
      'Chờ xác minh',
    );

    await page.getByRole('link', { name: 'Về danh sách phương tiện' }).click();
    await expect(
      page.getByRole('row').filter({ hasText: '51C12345' }),
    ).toBeVisible();
  });

  test('registers a vehicle for an organization the user may claim for', async ({
    page,
  }) => {
    const api = await openRegistration(page);
    await fillRequired(page, '29A-000.01');
    await page.getByLabel('Một tổ chức của tôi').check();

    const organization = field(page, 'ownerOrganizationId');
    await expect(organization.locator('option')).toHaveText([
      'Chọn tổ chức',
      'Acme Logistics (ACME)',
      'Globex Freight (GLOBEX)',
      'Initech Cargo (INITECH) – Tạm ngưng',
    ]);
    await expect(
      organization.locator('option', { hasText: 'Initech' }),
    ).toBeDisabled();
    await organization.selectOption(acme.id);
    await field(page, 'hasTrailer').check();
    await field(page, 'trailerType').selectOption('SEMI_TRAILER');
    await field(page, 'trailerGrossWeight').fill('12000');
    await submit(page);

    await expect(page.locator('.result')).toContainText('29A00001');
    expect(api.vehicleRegisterBodies[0]).toMatchObject({
      ownerType: 'ORGANIZATION',
      ownerOrganizationId: acme.id,
      specification: {
        hasTrailer: true,
        trailerType: 'SEMI_TRAILER',
        trailerGrossWeight: 12000,
      },
    });
  });

  test('explains that the API refused the chosen organization, and registers nothing', async ({
    page,
  }) => {
    const api = await openRegistration(page);
    await fillRequired(page);
    await page.getByLabel('Một tổ chức của tôi').check();
    await field(page, 'ownerOrganizationId').selectOption(globex.id);
    await submit(page);

    const message = 'Bạn không có quyền đăng ký xe cho chủ sở hữu đã chọn.';
    await expect(page.getByRole('alert').first()).toContainText(message);
    await expect(errorOf(page, 'ownerOrganizationId')).toContainText(message);
    await expect(page.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);
    expect(api.vehicleRegisterBodies).toHaveLength(1);
    expect(api.vehiclesByUser[user.id] ?? []).toHaveLength(0);
  });

  test('marks invalid fields before sending anything', async ({ page }) => {
    const api = await openRegistration(page);
    await submit(page);

    await expect(errorOf(page, 'licensePlate')).toHaveText(
      'Vui lòng nhập biển số.',
    );
    await expect(errorOf(page, 'ownerType')).toHaveText(
      'Vui lòng chọn chủ sở hữu.',
    );
    await expect(errorOf(page, 'vehicleType')).toHaveText(
      'Vui lòng chọn loại xe.',
    );
    await expect(field(page, 'licensePlate')).toBeFocused();

    await fillRequired(page);
    await field(page, 'payloadCapacity').fill('15000,5');
    await field(page, 'volume').fill('80');
    await field(page, 'ownershipStartDate').fill('2999-01-01');
    await submit(page);
    await expect(errorOf(page, 'payloadCapacity')).toHaveText(
      'Tải trọng phải từ 0 đến khối lượng toàn bộ thiết kế.',
    );
    await expect(errorOf(page, 'volume')).toContainText(
      'chiều dài × chiều rộng × chiều cao',
    );
    await expect(errorOf(page, 'ownershipStartDate')).toHaveText(
      'Ngày bắt đầu sở hữu không được ở tương lai.',
    );
    expect(api.vehicleRegisterBodies).toHaveLength(0);
  });

  test('follows the master data: body types per vehicle type, trailer support', async ({
    page,
  }) => {
    await openRegistration(page);
    await field(page, 'vehicleType').selectOption('VAN');
    await expect(field(page, 'bodyType').locator('option')).toHaveText([
      'Chọn loại thùng',
      'Box',
      'Refrigerated',
      'Other',
    ]);
    await expect(
      page.getByText('Loại xe này không đăng ký kèm rơ moóc.'),
    ).toBeVisible();
    await expect(field(page, 'hasTrailer')).toHaveCount(0);

    await field(page, 'vehicleType').selectOption('TRACTOR');
    await expect(field(page, 'bodyType')).toHaveText(
      'Loại xe này không có thùng hàng.',
    );
    await expect(field(page, 'hasTrailer')).toBeVisible();
  });

  test('puts a duplicate plate on the plate field', async ({ page }) => {
    const api = await openRegistration(page, (fake) => {
      fake.takenPlates.push('51C12345');
    });
    await fillRequired(page, '51C 12345');
    await submit(page);

    await expect(errorOf(page, 'licensePlate')).toHaveText(
      'Biển số này đã được đăng ký cho một xe khác.',
    );
    await expect(field(page, 'licensePlate')).toBeFocused();
    await expect(field(page, 'licensePlate')).toHaveValue('51C 12345');
    expect(api.vehicleRegisterBodies).toHaveLength(1);
  });

  test('never resends after an unknown outcome and finds the vehicle in the list', async ({
    page,
  }) => {
    const api = await openRegistration(page, (fake) => {
      // Registered, then the answer is lost.
      fake.vehicleRegisterFailures.push({ status: 500, applied: true });
    });
    await fillRequired(page);
    await submit(page);

    await expect(page.getByRole('alert').first()).toContainText(
      'Không xác nhận được kết quả đăng ký.',
    );
    await expect(page.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);
    expect(api.vehicleRegisterBodies).toHaveLength(1);

    // Sending again meets the plate the first attempt registered.
    await submit(page);
    await expect(errorOf(page, 'licensePlate')).toContainText(
      'có thể bởi chính lần gửi trước của bạn',
    );

    await page
      .getByRole('link', { name: 'Tìm biển số trong danh sách' })
      .click();
    await expect(page).toHaveURL(/\/vehicles\?licensePlate=51C12345$/);
    await expect(
      page.getByRole('row').filter({ hasText: '51C12345' }),
    ).toBeVisible();
  });

  test('cancels back to the list without sending anything', async ({
    page,
  }) => {
    const api = await openRegistration(page);
    await field(page, 'licensePlate').fill('51C12345');
    await page.getByRole('link', { name: 'Hủy' }).click();
    await expect(page).toHaveURL(/\/vehicles$/);
    expect(api.vehicleRegisterBodies).toHaveLength(0);
  });
});
