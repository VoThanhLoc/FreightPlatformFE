import { expect, test, type Page } from '@playwright/test';
import type { VehicleSummary } from '@freight-platform/models';
import {
  anOrganization,
  aUser,
  aVehicle,
  aVehicleSummary,
} from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const user = aUser();

const truck = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000f001',
  vehicleCode: 'VH-0000000000F1',
  licensePlate: '51C12345',
  vehicleType: 'TRUCK',
  bodyType: 'BOX',
  status: 'ACTIVE',
  relation: 'MANAGER',
});
const tractor = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000f002',
  vehicleCode: 'VH-0000000000F2',
  licensePlate: '60H99999',
  vehicleType: 'TRACTOR',
  bodyType: null,
  status: 'INACTIVE',
  relation: 'OPERATOR',
});
const van = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000f003',
  vehicleCode: 'VH-0000000000F3',
  licensePlate: '29A00001',
  vehicleType: 'VAN',
  bodyType: 'REFRIGERATED',
  status: 'DECOMMISSIONED',
  relation: 'MANAGER',
});

/** `count` trucks with plates 51D00001, 51D00002, … */
const manyTrucks = (count: number): VehicleSummary[] =>
  Array.from({ length: count }, (_, i) => {
    const n = String(i + 1).padStart(5, '0');
    return aVehicleSummary({
      id: `0193a8c0-0000-7000-8000-0000000${n}`,
      vehicleCode: `VH-00000000${n}`.slice(0, 15),
      licensePlate: `51D${n}`,
    });
  });

const rowOf = (page: Page, plate: string) =>
  page.getByRole('row').filter({ hasText: plate });
const filter = (page: Page, label: string) =>
  page.getByRole('combobox', { name: label });

async function openVehicles(
  page: Page,
  vehicles: VehicleSummary[],
  url = '/vehicles',
  setup: (api: FakeApi) => void = () => undefined,
) {
  const api = new FakeApi(user, [anOrganization()]);
  api.vehiclesByUser[user.id] = vehicles;
  setup(api);
  await api.install(page);
  await signIn(page, `/login?returnUrl=${encodeURIComponent(url)}`);
  // The list has its own heading; a detail page is headed by the plate.
  if (new URL(url, 'http://x').pathname === '/vehicles') {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Phương tiện',
    );
  } else {
    await expect(page.locator('fp-vehicle-detail-page')).toBeVisible();
  }
  return api;
}

test.describe('vehicle list', () => {
  test('lists the vehicles with type names from the master data, status and relation', async ({
    page,
  }) => {
    const api = await openVehicles(page, [truck, tractor, van]);

    await expect(page).toHaveTitle('Phương tiện | FreightPlatform Portal');
    await expect(page.getByText('3 xe')).toBeVisible();
    // Ordered by plate, as the API returns them.
    await expect(page.locator('tbody tr')).toHaveText([
      /29A00001/,
      /51C12345/,
      /60H99999/,
    ]);
    // The seeded names come from the API (they are English there).
    await expect(rowOf(page, '51C12345')).toContainText('VH-0000000000F1');
    await expect(rowOf(page, '51C12345')).toContainText('Truck');
    await expect(rowOf(page, '51C12345')).toContainText('Box');
    await expect(rowOf(page, '51C12345')).toContainText('Đang hoạt động');
    await expect(rowOf(page, '51C12345')).toContainText('Quản lý');
    await expect(rowOf(page, '60H99999')).toContainText('Tractor unit');
    await expect(rowOf(page, '60H99999')).toContainText('Ngừng hoạt động');
    await expect(rowOf(page, '60H99999')).toContainText('Vận hành');
    await expect(rowOf(page, '29A00001')).toContainText('Đã thanh lý');

    expect(api.vehicleListQueries).toEqual(['?page=1&pageSize=20']);
    expect(api.masterDataRequests).toBe(1);
    // Each plate opens its vehicle; nothing changes a vehicle here.
    await expect(page.locator('tbody').getByRole('link')).toHaveCount(3);
    await expect(page.locator('tbody').getByRole('button')).toHaveCount(0);
  });

  test('filters by status, type, body type and plate through the URL', async ({
    page,
  }) => {
    const api = await openVehicles(page, [truck, tractor, van]);

    await filter(page, 'Trạng thái').selectOption('INACTIVE');
    await expect(page).toHaveURL(/\/vehicles\?status=INACTIVE$/);
    await expect(page.locator('tbody tr')).toHaveText([/60H99999/]);

    await filter(page, 'Trạng thái').selectOption('');
    await filter(page, 'Loại xe').selectOption({ label: 'Truck' });
    await expect(page).toHaveURL(/\/vehicles\?vehicleType=TRUCK$/);
    await expect(page.locator('tbody tr')).toHaveText([/51C12345/]);

    await filter(page, 'Loại thùng').selectOption({ label: 'Refrigerated' });
    await expect(page).toHaveURL(
      /\/vehicles\?vehicleType=TRUCK&bodyType=REFRIGERATED$/,
    );
    await expect(page.getByText('Không có xe phù hợp')).toBeVisible();

    await page.getByRole('button', { name: 'Xóa bộ lọc' }).first().click();
    await expect(page).toHaveURL(/\/vehicles$/);
    await expect(page.locator('tbody tr')).toHaveCount(3);

    await page.getByRole('searchbox', { name: 'Biển số' }).fill(' 51c-12 ');
    await page.getByRole('button', { name: 'Tìm' }).click();
    await expect(page).toHaveURL(/\/vehicles\?licensePlate=51C12$/);
    await expect(page.locator('tbody tr')).toHaveText([/51C12345/]);
    await expect(page.getByRole('searchbox', { name: 'Biển số' })).toHaveValue(
      '51C12',
    );

    expect(api.vehicleListQueries).toContain(
      '?vehicleType=TRUCK&bodyType=REFRIGERATED&page=1&pageSize=20',
    );
    expect(api.vehicleListQueries.at(-1)).toBe(
      '?licensePlate=51C12&page=1&pageSize=20',
    );
  });

  test('restores filters on reload and with browser Back', async ({ page }) => {
    await openVehicles(page, [truck, tractor, van], '/vehicles?status=active');

    await expect(page.locator('tbody tr')).toHaveText([/51C12345/]);
    await expect(filter(page, 'Trạng thái')).toHaveValue('ACTIVE');

    await filter(page, 'Trạng thái').selectOption('DECOMMISSIONED');
    await expect(page.locator('tbody tr')).toHaveText([/29A00001/]);

    await page.goBack();
    await expect(page).toHaveURL(/\/vehicles\?status=active$/);
    await expect(page.locator('tbody tr')).toHaveText([/51C12345/]);
    await expect(filter(page, 'Trạng thái')).toHaveValue('ACTIVE');

    await page.reload();
    await expect(page.locator('tbody tr')).toHaveText([/51C12345/]);
    await expect(filter(page, 'Trạng thái')).toHaveValue('ACTIVE');
  });

  test('refuses a plate search the API would reject, without a request', async ({
    page,
  }) => {
    const api = await openVehicles(page, [truck]);
    await expect(page.locator('tbody tr')).toHaveCount(1);

    await page.getByRole('searchbox', { name: 'Biển số' }).fill('Đà Nẵng');
    await page.getByRole('button', { name: 'Tìm' }).click();

    await expect(page.getByText(/chỉ gồm chữ cái và chữ số/)).toBeVisible();
    await expect(page).toHaveURL(/\/vehicles$/);
    expect(api.vehicleListQueries).toHaveLength(1);
  });

  test('pages through more vehicles than fit on one page', async ({ page }) => {
    const api = await openVehicles(page, manyTrucks(45));

    await expect(page.getByText('45 xe')).toBeVisible();
    await expect(page.getByText('Trang 1 / 3')).toBeVisible();
    await expect(page.locator('tbody tr')).toHaveCount(20);
    await expect(page.locator('tbody tr').first()).toContainText('51D00001');

    await page.getByRole('button', { name: 'Trang sau' }).click();
    await expect(page).toHaveURL(/\/vehicles\?page=2$/);
    await expect(page.getByText('Trang 2 / 3')).toBeVisible();
    await expect(page.locator('tbody tr').first()).toContainText('51D00021');

    await page.getByRole('button', { name: 'Trang sau' }).click();
    await expect(page.locator('tbody tr')).toHaveCount(5);

    await page.goBack();
    await expect(page).toHaveURL(/\/vehicles\?page=2$/);
    await expect(page.locator('tbody tr').first()).toContainText('51D00021');

    await filter(page, 'Trạng thái').selectOption('ACTIVE');
    await expect(page).toHaveURL(/\/vehicles\?status=ACTIVE$/);
    expect(api.vehicleListQueries.at(-1)).toBe(
      '?status=ACTIVE&page=1&pageSize=20',
    );
  });

  test('explains that there are no vehicles, without filters', async ({
    page,
  }) => {
    await openVehicles(page, []);

    await expect(page.getByText('Chưa có phương tiện nào')).toBeVisible();
    await expect(page.getByRole('combobox')).toHaveCount(0);
    await expect(page.getByRole('table')).toHaveCount(0);
  });

  test('recovers from a failed load with Thử lại', async ({ page }) => {
    const api = await openVehicles(page, [truck], '/vehicles', (fake) =>
      fake.vehicleListFailures.push({ status: 503 }),
    );

    await expect(
      page.getByText('Không tải được danh sách phương tiện'),
    ).toBeVisible();
    await expect(page.getByText('Mã tham chiếu: e2e')).toBeVisible();
    await page.getByRole('button', { name: 'Thử lại' }).click();

    await expect(rowOf(page, '51C12345')).toBeVisible();
    expect(api.vehicleListQueries).toHaveLength(2);
  });

  test('explains a type the API does not know and offers to clear it', async ({
    page,
  }) => {
    await openVehicles(page, [truck], '/vehicles?vehicleType=HOVERCRAFT');

    await expect(
      page.getByText('Loại xe trong bộ lọc không còn tồn tại.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);
    await page
      .locator('fp-ui-error-state')
      .getByRole('button', { name: 'Xóa bộ lọc' })
      .click();

    await expect(page).toHaveURL(/\/vehicles$/);
    await expect(rowOf(page, '51C12345')).toBeVisible();
  });

  test('keeps the list when the master data fails, and reloads it on request', async ({
    page,
  }) => {
    const api = await openVehicles(page, [truck], '/vehicles', (fake) =>
      fake.masterDataFailures.push(503),
    );

    await expect(
      page.getByText('Không tải được danh mục loại xe.'),
    ).toBeVisible();
    await expect(filter(page, 'Loại xe')).toBeDisabled();
    await expect(rowOf(page, '51C12345')).toContainText('TRUCK');

    await page.getByRole('button', { name: 'Tải lại danh mục' }).click();
    await expect(rowOf(page, '51C12345')).toContainText('Truck');
    await expect(filter(page, 'Loại xe')).toBeEnabled();
    expect(api.masterDataRequests).toBe(2);
  });

  test('shows one card per vehicle on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVehicles(page, [truck, tractor]);

    const card = rowOf(page, '51C12345');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Truck');
    // Each value is labelled in the card (CSS `::before`), the header row hidden.
    const typeCell = card.locator('td[data-label="Loại xe"]');
    expect(
      await typeCell.evaluate(
        (cell) => getComputedStyle(cell, '::before').content,
      ),
    ).toContain('Loại xe');
    expect(
      await typeCell.evaluate((cell) => getComputedStyle(cell).display),
    ).toBe('block');
    await expect(page.locator('thead th').first()).not.toBeInViewport();
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(width).toBeLessThanOrEqual(390);
  });
});

test.describe('vehicle detail', () => {
  const detailOfTruck = aVehicle({
    ...truck,
    manufacturer: 'Hino',
    model: 'FL8JT7A',
    manufactureYear: 2022,
    designGrossWeight: 15000,
    payloadCapacity: 8250.5,
    length: 9.5,
    hasTrailer: true,
    trailerType: 'SEMI_TRAILER',
    trailerGrossWeight: 12000,
    transmissionType: 'MANUAL',
  });
  const field = (page: Page, label: string) =>
    page
      .locator('.field')
      .filter({ has: page.getByText(label, { exact: true }) })
      .locator('dd');

  test('opens a vehicle from the list and shows its information', async ({
    page,
  }) => {
    const api = await openVehicles(
      page,
      [truck, tractor],
      '/vehicles',
      (fake) => {
        fake.vehicleDetails[truck.id] = detailOfTruck;
      },
    );

    await rowOf(page, '51C12345')
      .getByRole('link', { name: 'Xem xe 51C12345' })
      .click();

    await expect(page).toHaveURL(new RegExp(`/vehicles/${truck.id}$`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      '51C12345',
    );
    await expect(page).toHaveTitle(
      'Chi tiết phương tiện | FreightPlatform Portal',
    );
    await expect(
      page
        .getByRole('navigation', { name: 'Breadcrumb' })
        .locator('[aria-current="page"]'),
    ).toHaveText('51C12345');
    await expect(field(page, 'Mã xe')).toHaveText('VH-0000000000F1');
    await expect(field(page, 'Loại xe')).toHaveText('Truck');
    await expect(field(page, 'Loại thùng')).toHaveText('Box');
    await expect(field(page, 'Quan hệ của bạn')).toHaveText('Quản lý');
    await expect(field(page, 'Hãng sản xuất')).toHaveText('Hino');
    await expect(field(page, 'Hộp số')).toHaveText('Số sàn');
    await expect(field(page, 'Tải trọng')).toHaveText('8.250,5 kg');
    await expect(field(page, 'Chiều dài')).toHaveText('9,5 m');
    await expect(field(page, 'Loại rơ moóc')).toHaveText('Sơ mi rơ moóc');
    await expect(field(page, 'Màu sơn')).toHaveText('Chưa cập nhật');
    expect(api.vehicleDetailRequests).toEqual([truck.id]);
    // Its information is read-only (the ownership sections offer their own
    // changes: vehicle-ownership.spec.ts), and no internal id on screen.
    await expect(
      page
        .locator('section:not([data-section*="ownership"])')
        .getByRole('button'),
    ).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText(truck.id);
  });

  test('receives the caller’s permissions per vehicle and offers Edit and status changes only where they allow it', async ({
    page,
  }) => {
    await openVehicles(page, [truck, tractor, van], '/vehicles', (fake) => {
      // A vehicle of a suspended organization: reading only.
      fake.vehiclePermissions[user.id] = {
        [van.id]: [
          'VEHICLES.VEHICLE.READ',
          'VEHICLES.DOCUMENT.READ',
          'VEHICLES.AGREEMENT.READ',
        ],
      };
    });
    const permissionsOf = async (
      id: string,
      plate: string,
      editable: boolean,
      statusActions: string[],
    ) => {
      const answer = page.waitForResponse((r) =>
        r.url().endsWith(`/api/vehicles/${id}`),
      );
      await page.goto(`/vehicles/${id}`);
      const body = (await (await answer).json()) as { permissions: string[] };
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(plate);
      // Edit only with VEHICLES.VEHICLE.MANAGE on a vehicle in use; the only
      // buttons are the status changes its permissions allow
      // (vehicle-status.spec.ts) and, with VEHICLES.OWNERSHIP.MANAGE, the
      // withdrawal of its pending registration claim
      // (vehicle-ownership.spec.ts), nothing else.
      await expect(page.locator('main').getByRole('button')).toHaveText(
        statusActions,
      );
      await expect(
        page.locator('main').getByRole('link', { name: 'Chỉnh sửa' }),
      ).toHaveCount(editable ? 1 : 0);
      return body.permissions;
    };

    expect(
      await permissionsOf(truck.id, '51C12345', true, [
        'Ngừng hoạt động',
        'Thanh lý phương tiện',
        'Thu hồi',
      ]),
    ).toEqual([
      'VEHICLES.VEHICLE.READ',
      'VEHICLES.VEHICLE.MANAGE',
      'VEHICLES.DOCUMENT.READ',
      'VEHICLES.OWNERSHIP.MANAGE',
      'VEHICLES.AGREEMENT.READ',
      'VEHICLES.AGREEMENT.MANAGE',
    ]);
    expect(await permissionsOf(tractor.id, '60H99999', false, [])).toEqual([
      'VEHICLES.VEHICLE.READ',
      'VEHICLES.DOCUMENT.READ',
      'VEHICLES.AGREEMENT.READ',
    ]);
    expect(await permissionsOf(van.id, '29A00001', false, [])).toHaveLength(3);
  });

  test('hides the trailer details of a vehicle without a trailer', async ({
    page,
  }) => {
    await openVehicles(page, [tractor], `/vehicles/${tractor.id}`);

    await expect(field(page, 'Có rơ moóc')).toHaveText('Không');
    await expect(page.getByText('Loại rơ moóc')).toHaveCount(0);
    await expect(field(page, 'Loại thùng')).toHaveText('Chưa cập nhật');
  });

  test('goes back to the same filtered page of the list', async ({ page }) => {
    const trucks = manyTrucks(45);
    await openVehicles(page, trucks, '/vehicles?status=ACTIVE&page=2');
    await expect(page.locator('tbody tr').first()).toContainText('51D00021');

    await rowOf(page, '51D00022').locator('td[data-label="Loại xe"]').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      '51D00022',
    );

    // The link survives a reload (it is in the history entry).
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      '51D00022',
    );
    await page.getByRole('link', { name: 'Về danh sách phương tiện' }).click();
    await expect(page).toHaveURL(/\/vehicles\?status=ACTIVE&page=2$/);
    await expect(page.locator('tbody tr').first()).toContainText('51D00021');
    await expect(filter(page, 'Trạng thái')).toHaveValue('ACTIVE');

    // Browser Back returns to the detail page.
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      '51D00022',
    );
  });

  test('explains a vehicle that does not exist or is not the user’s', async ({
    page,
  }) => {
    const api = await openVehicles(
      page,
      [truck],
      '/vehicles/0193a8c0-0000-7000-8000-00000000dead',
    );

    await expect(page.getByText('Không tìm thấy phương tiện')).toBeVisible();
    expect(api.vehicleDetailRequests).toEqual([
      '0193a8c0-0000-7000-8000-00000000dead',
    ]);

    await page.goto('/vehicles/not-a-vehicle');
    await expect(page.getByText('Không tìm thấy phương tiện')).toBeVisible();
    // An id that cannot be a vehicle is never sent.
    expect(api.vehicleDetailRequests).toHaveLength(1);
  });

  test('explains a vehicle the user may not read', async ({ page }) => {
    await openVehicles(page, [], `/vehicles/${van.id}`, (fake) => {
      fake.unreadableVehicles[user.id] = [van.id];
    });

    await expect(
      page.getByText('Không có quyền xem phương tiện'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);
  });

  test('recovers from a failed load with Thử lại', async ({ page }) => {
    const api = await openVehicles(
      page,
      [truck],
      `/vehicles/${truck.id}`,
      (fake) => fake.vehicleDetailFailures.push({ status: 503 }),
    );

    await expect(
      page.getByText('Không tải được thông tin phương tiện'),
    ).toBeVisible();
    await expect(page.getByText('Mã tham chiếu: e2e')).toBeVisible();
    await page.getByRole('button', { name: 'Thử lại' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      '51C12345',
    );
    expect(api.vehicleDetailRequests).toHaveLength(2);
  });

  test('stacks the sections, labels above values, on a phone', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVehicles(page, [truck], `/vehicles/${truck.id}`);

    // The vehicle's own sections (the ownership cards are tested on their own).
    const sections = page.locator('.sections > section.card');
    await expect(sections).toHaveCount(4);
    const [first, second] = [
      await sections.nth(0).boundingBox(),
      await sections.nth(1).boundingBox(),
    ];
    expect(second?.y ?? 0).toBeGreaterThan(
      (first?.y ?? 0) + (first?.height ?? 0) - 1,
    );
    const label = await page.locator('.field dt').first().boundingBox();
    const value = await page.locator('.field dd').first().boundingBox();
    expect(value?.y ?? 0).toBeGreaterThan(label?.y ?? 0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
  });
});
