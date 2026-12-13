import { expect, test, type Page } from '@playwright/test';
import type { Vehicle, VehicleSummary } from '@freight-platform/models';
import {
  anOrganization,
  aUser,
  aVehicle,
  aVehicleSummary,
} from '@freight-platform/models/testing';
import {
  FakeApi,
  SEEDED_VEHICLE_MASTER_DATA,
  signIn,
} from './support/fake-api';

const user = aUser();

const truck = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000e001',
  vehicleCode: 'VH-0000000000E1',
  licensePlate: '51C12345',
  vehicleType: 'TRUCK',
  bodyType: 'BOX',
  status: 'ACTIVE',
  relation: 'MANAGER',
});
const operated = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000e002',
  vehicleCode: 'VH-0000000000E2',
  licensePlate: '60H99999',
  vehicleType: 'TRACTOR',
  bodyType: null,
  relation: 'OPERATOR',
});
const retired = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000e003',
  vehicleCode: 'VH-0000000000E3',
  licensePlate: '29A00001',
  status: 'DECOMMISSIONED',
  relation: 'MANAGER',
});
const truckDetail: Vehicle = aVehicle({
  ...truck,
  manufacturer: 'Hino',
  model: 'FL8JT7A',
  manufactureYear: 2022,
  color: 'Trắng',
  designGrossWeight: 15000,
  payloadCapacity: 8250.5,
  length: 9.5,
  width: 2.45,
  height: 3.2,
  transmissionType: 'MANUAL',
});

const READ_ONLY = [
  'VEHICLES.VEHICLE.READ',
  'VEHICLES.DOCUMENT.READ',
  'VEHICLES.AGREEMENT.READ',
];

const input = (page: Page, name: string) =>
  page.locator(`#fp-veh-edit-${name}`);
const errorOf = (page: Page, name: string) =>
  page.locator(`#fp-veh-edit-${name}-error`);
const detailField = (page: Page, label: string) =>
  page
    .locator('.field')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('dd');
const editLink = (page: Page) => page.getByRole('link', { name: 'Chỉnh sửa' });
const save = (page: Page) =>
  page.getByRole('button', { name: /Lưu thay đổi|Đang lưu/ });

async function setUp(
  page: Page,
  url: string,
  vehicles: VehicleSummary[] = [truck, operated, retired],
  setup: (api: FakeApi) => void = () => undefined,
) {
  const api = new FakeApi(user, [anOrganization()]);
  api.vehiclesByUser[user.id] = vehicles;
  api.vehicleDetails[truck.id] = truckDetail;
  setup(api);
  await api.install(page);
  await signIn(page, `/login?returnUrl=${encodeURIComponent(url)}`);
  return api;
}

/** Opens the truck's edit page directly, with the form filled. */
async function openEdit(
  page: Page,
  setup: (api: FakeApi) => void = () => undefined,
) {
  const api = await setUp(page, `/vehicles/${truck.id}/edit`, undefined, setup);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Chỉnh sửa phương tiện',
  );
  await expect(input(page, 'color')).toHaveValue('Trắng');
  return api;
}

test.describe('vehicle edit', () => {
  test('a manager edits a vehicle from its detail page and is taken back to it', async ({
    page,
  }) => {
    const api = await setUp(page, '/vehicles?status=ACTIVE');
    await page
      .getByRole('row')
      .filter({ hasText: '51C12345' })
      .getByRole('link', { name: 'Xem xe 51C12345' })
      .click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      '51C12345',
    );
    await editLink(page).click();

    await expect(page).toHaveURL(new RegExp(`/vehicles/${truck.id}/edit$`));
    await expect(page).toHaveTitle(
      'Chỉnh sửa phương tiện | FreightPlatform Portal',
    );
    const crumbs = page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .locator('.crumb:not(.home)');
    await expect(crumbs).toHaveText(['Phương tiện', '51C12345', 'Chỉnh sửa']);
    // Plate, code and status are shown, not editable.
    await expect(page.locator('.identity')).toContainText('51C12345');
    await expect(page.locator('.identity')).toContainText('VH-0000000000E1');
    await expect(page.locator('.identity input')).toHaveCount(0);
    await expect(input(page, 'payloadCapacity')).toHaveValue('8250,5');
    await expect(save(page)).toHaveAttribute('aria-disabled', 'true');

    await input(page, 'color').fill('Xanh dương');
    await input(page, 'payloadCapacity').fill('9000,25');
    await input(page, 'transmissionType').selectOption('AUTOMATIC');
    const answer = page.waitForResponse((r) => r.request().method() === 'PUT');
    await save(page).click();
    expect((await answer).status()).toBe(200);

    await expect(page).toHaveURL(new RegExp(`/vehicles/${truck.id}$`));
    // The saved notice (the ownership panel has status regions of its own).
    await expect(page.locator('.saved[role="status"]')).toHaveText(
      'Đã lưu thay đổi phương tiện.',
    );
    await expect(detailField(page, 'Màu sơn')).toHaveText('Xanh dương');
    await expect(detailField(page, 'Tải trọng')).toHaveText('9.000,25 kg');
    await expect(detailField(page, 'Hộp số')).toHaveText('Số tự động');
    expect(api.vehicleUpdateBodies).toEqual([
      {
        specification: {
          vehicleType: 'TRUCK',
          bodyType: 'BOX',
          manufacturer: 'Hino',
          model: 'FL8JT7A',
          manufactureYear: 2022,
          color: 'Xanh dương',
          designGrossWeight: 15000,
          payloadCapacity: 9000.25,
          length: 9.5,
          width: 2.45,
          height: 3.2,
          volume: null,
          hasTrailer: false,
          trailerType: null,
          trailerGrossWeight: null,
          transmissionType: 'AUTOMATIC',
          specialVehicleType: null,
        },
      },
    ]);
    // The detail page read the vehicle (and the permissions) again.
    expect(api.vehicleDetailRequests.filter((id) => id === truck.id)).toEqual([
      truck.id,
      truck.id,
      truck.id,
    ]);

    // The edit page was replaced in the history; the list keeps its filters.
    await page.getByRole('link', { name: 'Về danh sách phương tiện' }).click();
    await expect(page).toHaveURL(/\/vehicles\?status=ACTIVE$/);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/vehicles/${truck.id}$`));
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/vehicles/${truck.id}$`));
    // The notice was shown once only.
    await expect(page.locator('.saved[role="status"]')).toHaveCount(0);
  });

  test('clears optional fields', async ({ page }) => {
    const api = await openEdit(page);
    await input(page, 'manufacturer').fill('');
    await input(page, 'model').fill('');
    await input(page, 'transmissionType').selectOption('');
    await save(page).click();

    await expect(page).toHaveURL(new RegExp(`/vehicles/${truck.id}$`));
    await expect(detailField(page, 'Hãng sản xuất')).toHaveText(
      'Chưa cập nhật',
    );
    await expect(detailField(page, 'Mẫu xe')).toHaveText('Chưa cập nhật');
    await expect(detailField(page, 'Hộp số')).toHaveText('Chưa cập nhật');
    expect(api.vehicleUpdateBodies[0]).toMatchObject({
      specification: {
        manufacturer: null,
        model: null,
        transmissionType: null,
      },
    });
  });

  test('an operator sees no Edit, and the edit URL offers no form', async ({
    page,
  }) => {
    const api = await setUp(page, `/vehicles/${operated.id}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      '60H99999',
    );
    await expect(editLink(page)).toHaveCount(0);

    await page.goto(`/vehicles/${operated.id}/edit`);
    await expect(
      page.getByText('Bạn không có quyền chỉnh sửa phương tiện này'),
    ).toBeVisible();
    await expect(page.locator('form')).toHaveCount(0);
    expect(api.vehicleUpdateBodies).toEqual([]);
  });

  test('a manager without VEHICLE.MANAGE sees no Edit', async ({ page }) => {
    await setUp(page, `/vehicles/${truck.id}`, undefined, (api) => {
      // e.g. a vehicle of a suspended organization: reading only.
      api.vehiclePermissions[user.id] = { [truck.id]: READ_ONLY };
    });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      '51C12345',
    );
    await expect(editLink(page)).toHaveCount(0);
  });

  test('a decommissioned vehicle cannot be edited', async ({ page }) => {
    const api = await setUp(page, `/vehicles/${retired.id}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      '29A00001',
    );
    await expect(editLink(page)).toHaveCount(0);

    await page.goto(`/vehicles/${retired.id}/edit`);
    await expect(page.getByText('đã ngừng sử dụng vĩnh viễn')).toBeVisible();
    await expect(page.locator('form')).toHaveCount(0);
    expect(api.vehicleUpdateBodies).toEqual([]);
  });

  test('shows validation errors and sends nothing until they are fixed', async ({
    page,
  }) => {
    const api = await openEdit(page);
    await input(page, 'payloadCapacity').fill('15000,01');
    await input(page, 'length').fill('50,5');
    await save(page).click();

    await expect(errorOf(page, 'payloadCapacity')).toHaveText(
      'Tải trọng phải từ 0 đến khối lượng toàn bộ thiết kế.',
    );
    await expect(errorOf(page, 'length')).toHaveText(
      'Chiều dài phải lớn hơn 0 và không quá 50 m.',
    );
    await expect(input(page, 'payloadCapacity')).toBeFocused();
    expect(api.vehicleUpdateBodies).toEqual([]);

    await input(page, 'payloadCapacity').fill('15000');
    await input(page, 'length').fill('50');
    await save(page).click();
    await expect(page).toHaveURL(new RegExp(`/vehicles/${truck.id}$`));
    expect(api.vehicleUpdateBodies).toHaveLength(1);
  });

  test('shows a field the API refused and keeps what was typed', async ({
    page,
  }) => {
    await openEdit(page, (api) =>
      api.vehicleUpdateFailures.push({
        status: 400,
        errorCode: 'Vehicle.DimensionsInvalid',
      }),
    );
    await input(page, 'width').fill('2,5');
    await save(page).click();
    await expect(errorOf(page, 'length')).toContainText(
      'Chiều dài (tối đa 50 m)',
    );
    await expect(input(page, 'width')).toHaveValue('2,5');
    await expect(page).toHaveURL(new RegExp(`/vehicles/${truck.id}/edit$`));
  });

  test('keeps the vehicle’s inactive type, which the API accepts unchanged', async ({
    page,
  }) => {
    const api = await openEdit(page, (fake) => {
      fake.vehicleMasterData = {
        ...SEEDED_VEHICLE_MASTER_DATA,
        vehicleTypes: SEEDED_VEHICLE_MASTER_DATA.vehicleTypes.map((t) =>
          t.code === 'TRUCK' ? { ...t, isActive: false } : t,
        ),
      };
    });
    await expect(input(page, 'vehicleType')).toHaveValue('TRUCK');
    await expect(
      input(page, 'vehicleType').locator('option[value="TRUCK"]'),
    ).toHaveText('Truck (ngừng sử dụng)');

    await input(page, 'color').fill('Đỏ');
    await save(page).click();
    await expect(page).toHaveURL(new RegExp(`/vehicles/${truck.id}$`));
    expect(api.vehicleUpdateBodies[0]).toMatchObject({
      specification: { vehicleType: 'TRUCK' },
    });
  });

  test('Cancel returns to the detail page without saving', async ({ page }) => {
    const api = await openEdit(page);
    await input(page, 'color').fill('Đen');
    await page.getByRole('link', { name: 'Hủy' }).click();
    await expect(page).toHaveURL(new RegExp(`/vehicles/${truck.id}$`));
    await expect(detailField(page, 'Màu sơn')).toHaveText('Trắng');
    expect(api.vehicleUpdateBodies).toEqual([]);
  });

  test('asks for a reload after a 409 and allows saving after it', async ({
    page,
  }) => {
    const api = await openEdit(page, (fake) =>
      fake.vehicleUpdateFailures.push({
        status: 409,
        errorCode: 'Vehicle.ConcurrentModification',
      }),
    );
    await input(page, 'color').fill('Đen');
    await save(page).click();
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('đã bị thay đổi trong lúc lưu');
    await expect(alert.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);
    await expect(save(page)).toHaveAttribute('aria-disabled', 'true');

    await alert
      .getByRole('button', { name: 'Tải lại thông tin phương tiện' })
      .click();
    await expect(input(page, 'color')).toHaveValue('Trắng');
    await input(page, 'color').fill('Đen');
    await save(page).click();
    await expect(page).toHaveURL(new RegExp(`/vehicles/${truck.id}$`));
    expect(api.vehicleUpdateBodies).toHaveLength(2);
  });

  test('explains a 422 when the managing party is not active', async ({
    page,
  }) => {
    await openEdit(page, (api) => api.inactiveManagerVehicles.push(truck.id));
    await input(page, 'color').fill('Đen');
    await save(page).click();
    await expect(
      page.getByText('Bên quản lý phương tiện hiện không hoạt động'),
    ).toBeVisible();
    await expect(page.locator('form')).toHaveCount(0);
  });

  test('explains a 422 when the vehicle was decommissioned meanwhile', async ({
    page,
  }) => {
    const api = await openEdit(page);
    api.vehicleDetails[truck.id] = { ...truckDetail, status: 'DECOMMISSIONED' };
    await input(page, 'color').fill('Đen');
    await save(page).click();
    await expect(page.getByText('đã ngừng sử dụng vĩnh viễn')).toBeVisible();
    await expect(page.locator('form')).toHaveCount(0);
  });

  test('handles the API refusing the update (403) although Edit was offered', async ({
    page,
  }) => {
    const api = await openEdit(page);
    // The permission was withdrawn after the page loaded.
    api.vehiclePermissions[user.id] = { [truck.id]: READ_ONLY };
    await input(page, 'color').fill('Đen');
    const answer = page.waitForResponse((r) => r.request().method() === 'PUT');
    await save(page).click();
    expect((await answer).status()).toBe(403);
    await expect(
      page.getByText('Bạn không có quyền chỉnh sửa phương tiện này'),
    ).toBeVisible();
    await expect(page.locator('form')).toHaveCount(0);

    await page.getByRole('link', { name: 'Về chi tiết phương tiện' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      '51C12345',
    );
    await expect(editLink(page)).toHaveCount(0);
  });

  test('never resends an update whose outcome is unknown', async ({ page }) => {
    const api = await openEdit(page, (fake) =>
      fake.vehicleUpdateFailures.push({ status: 500, applied: true }),
    );
    await input(page, 'color').fill('Đen');
    await save(page).click();
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Không xác nhận được kết quả lưu');
    await expect(alert.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);
    // Save is blocked (aria-disabled): even a click event sends nothing.
    await save(page).dispatchEvent('click');
    expect(api.vehicleUpdateBodies).toHaveLength(1);

    // Reloading shows what the server actually stored.
    await alert
      .getByRole('button', { name: 'Tải lại thông tin phương tiện' })
      .click();
    await expect(input(page, 'color')).toHaveValue('Đen');
    await expect(save(page)).toHaveAttribute('aria-disabled', 'true');
  });

  test('stacks the form in one column on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openEdit(page);
    const [a, b] = await Promise.all([
      input(page, 'designGrossWeight').boundingBox(),
      input(page, 'payloadCapacity').boundingBox(),
    ]);
    expect(a && b && Math.abs(a.x - b.x)).toBeLessThan(1);
    expect(a && b && b.y > a.y).toBe(true);
    const [cancel, saveBox] = await Promise.all([
      page.getByRole('link', { name: 'Hủy' }).boundingBox(),
      save(page).boundingBox(),
    ]);
    expect(
      cancel && saveBox && Math.abs(cancel.width - saveBox.width),
    ).toBeLessThan(1);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });
});
