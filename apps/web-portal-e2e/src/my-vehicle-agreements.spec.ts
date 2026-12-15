import { expect, test, type Page } from '@playwright/test';
import type { VehicleAgreement } from '@freight-platform/models';
import {
  anOrganization,
  aUser,
  aVehicle,
  aVehicleAgreement,
  aVehicleSummary,
} from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const user = aUser();
const ORG = '0193a8c0-0000-7000-8000-0000000000c1';
const NEW_OWNER = '0193a8c0-0000-7000-8000-0000000000a6';

/** Managed by the user: they are its owner. */
const owned = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000b001',
  vehicleCode: 'VH-0000000000B1',
  licensePlate: '51C12345',
  relation: 'MANAGER',
});
/** Operated by the user. */
const operated = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000b002',
  vehicleCode: 'VH-0000000000B2',
  licensePlate: '60H99999',
  relation: 'OPERATOR',
});
/** Sold by the user: no relation any more, only its old agreement. */
const sold = aVehicle({
  id: '0193a8c0-0000-7000-8000-00000000b003',
  vehicleCode: 'VH-0000000000B3',
  licensePlate: '29A00001',
});

const agreement = (
  id: number,
  overrides: Partial<VehicleAgreement>,
): VehicleAgreement =>
  aVehicleAgreement({
    id: `0193a8c0-0000-7000-8000-0000000f${String(id).padStart(4, '0')}`,
    ownerUserId: user.id,
    operatorType: 'ORGANIZATION',
    operatorOrganizationId: ORG,
    ...overrides,
  });

/** On the owner side, on the user's own vehicle. */
const ownLease = agreement(1, {
  vehicleId: owned.id,
  agreementType: 'LEASE',
  status: 'ACTIVE',
  startDate: '2026-03-01',
  endDate: '2027-02-28',
  createdAt: '2026-02-01T03:00:00+00:00',
  canTerminate: true,
});
/** On the operator side, on a vehicle the user operates. */
const operating = agreement(2, {
  vehicleId: operated.id,
  ownerUserId: NEW_OWNER,
  operatorType: 'USER',
  operatorUserId: user.id,
  operatorOrganizationId: null,
  agreementType: 'SERVICE_CONTRACT',
  status: 'ACTIVE',
  startDate: '2026-05-01',
  endDate: null,
  createdAt: '2026-04-01T03:00:00+00:00',
  canTerminate: false,
});
/** Granted by the user before selling the vehicle: still active. */
const soldAffiliation = agreement(3, {
  vehicleId: sold.id,
  agreementType: 'AFFILIATION',
  status: 'ACTIVE',
  startDate: '2025-06-01',
  endDate: null,
  createdAt: '2025-05-01T03:00:00+00:00',
  canTerminate: true,
});
/** Newest created first, as the API lists them. */
const mine = [operating, ownLease, soldAffiliation];

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const records = (page: Page) => page.locator('li.record');
const recordOf = (page: Page, a: VehicleAgreement) =>
  page.locator(`li.record[data-agreement-id="${a.id}"]`);
const ids = (page: Page) =>
  records(page).evaluateAll((items) =>
    items.map((item) => item.getAttribute('data-agreement-id')),
  );
const overflows = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );

async function setUp(
  page: Page,
  url: string,
  setup: (api: FakeApi) => void = () => undefined,
) {
  const api = new FakeApi(user, [anOrganization()]);
  api.vehiclesByUser[user.id] = [{ ...owned }, { ...operated }];
  api.vehicleDetails[owned.id] = aVehicle({
    ...owned,
    ownershipStatus: 'VERIFIED',
  });
  api.vehicleDetails[operated.id] = aVehicle({
    ...operated,
    ownershipStatus: 'VERIFIED',
    permissions: ['VEHICLES.VEHICLE.READ', 'VEHICLES.AGREEMENT.READ'],
  });
  // Known to the API, but not the user's any more: no vehicle summary.
  api.vehicleDetails[sold.id] = sold;
  api.vehicleAgreements[owned.id] = [ownLease];
  api.vehicleAgreements[operated.id] = [operating];
  api.vehicleAgreements[sold.id] = [soldAffiliation];
  api.agreementPartyRoles[user.id] = {
    [ownLease.id]: ['OWNER'],
    [operating.id]: ['OPERATOR'],
    [soldAffiliation.id]: ['OWNER'],
  };
  setup(api);
  await api.install(page);
  await signIn(page, `/login?returnUrl=${encodeURIComponent(url)}`);
  return api;
}

test.describe('my vehicle agreements', () => {
  test('opens from the navigation and lists the agreements across vehicles', async ({
    page,
  }) => {
    const api = await setUp(page, '/dashboard');
    await page
      .getByRole('navigation')
      .getByRole('link', { name: 'My Agreements' })
      .click();

    await expect(page).toHaveURL('/vehicle-agreements');
    await expect(heading(page)).toHaveText('Hợp đồng của tôi');
    await expect(records(page)).toHaveCount(3);
    expect(await ids(page)).toEqual(mine.map((a) => a.id));
    await expect(recordOf(page, ownLease)).toContainText('51C12345');
    await expect(recordOf(page, operating)).toContainText('60H99999');
    // The vehicle the user no longer has, named by the API's plate.
    await expect(recordOf(page, soldAffiliation)).toContainText('29A00001');
    await expect(recordOf(page, soldAffiliation)).toContainText(
      'Đang hiệu lực',
    );
    // The API's flag, per row; ids are never shown.
    await expect(recordOf(page, ownLease).locator('.termination')).toHaveCount(
      1,
    );
    await expect(recordOf(page, operating).locator('.termination')).toHaveCount(
      0,
    );
    await expect(page.locator('main')).not.toContainText(ORG);
    expect(api.myAgreementQueries).toEqual(['']);
  });

  test('filters by role and status, kept in the URL', async ({ page }) => {
    const api = await setUp(page, '/vehicle-agreements');
    await expect(records(page)).toHaveCount(3);

    await page.getByLabel('Vai trò').selectOption('OPERATOR');
    await expect(page).toHaveURL('/vehicle-agreements?role=OPERATOR');
    await expect(records(page)).toHaveCount(1);
    expect(await ids(page)).toEqual([operating.id]);

    await page.getByLabel('Vai trò').selectOption('OWNER');
    await page.getByLabel('Trạng thái').selectOption('EXPIRED');
    await expect(page).toHaveURL(
      '/vehicle-agreements?role=OWNER&status=EXPIRED',
    );
    await expect(heading(page)).toHaveText('Hợp đồng của tôi');
    await expect(
      page.getByRole('heading', { name: 'Không có hợp đồng phù hợp' }),
    ).toBeVisible();

    await page.reload();
    await expect(page.getByLabel('Trạng thái')).toHaveValue('EXPIRED');
    await page.getByRole('button', { name: 'Xóa bộ lọc' }).first().click();
    await expect(page).toHaveURL('/vehicle-agreements');
    await expect(records(page)).toHaveCount(3);
    expect(api.myAgreementQueries).toContain('?role=OWNER&status=EXPIRED');
  });

  test('a user with no agreement sees an empty state', async ({ page }) => {
    await setUp(page, '/vehicle-agreements', (api) => {
      api.agreementPartyRoles[user.id] = {};
    });
    await expect(
      page.getByRole('heading', { name: 'Chưa có hợp đồng khai thác' }),
    ).toBeVisible();
    await expect(records(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Xóa bộ lọc' })).toHaveCount(
      0,
    );
  });

  test('pages through the API pages', async ({ page }) => {
    const many = Array.from({ length: 23 }, (_, i) =>
      agreement(100 + i, {
        vehicleId: owned.id,
        status: 'EXPIRED',
        createdAt: `2024-01-${String(i + 1).padStart(2, '0')}T03:00:00+00:00`,
      }),
    );
    const api = await setUp(page, '/vehicle-agreements', (fake) => {
      fake.vehicleAgreements[owned.id] = many;
      fake.agreementPartyRoles[user.id] = Object.fromEntries(
        many.map((a) => [a.id, ['OWNER']]),
      );
    });
    await expect(records(page)).toHaveCount(20);
    await expect(page.locator('.page-info')).toHaveText('Trang 1 / 2');
    await expect(page.locator('.summary')).toHaveText('23 hợp đồng');

    await page.getByRole('button', { name: 'Trang sau' }).click();
    await expect(page).toHaveURL('/vehicle-agreements?page=2');
    await expect(records(page)).toHaveCount(3);
    await expect(page.locator('.page-info')).toHaveText('Trang 2 / 2');

    await page.goBack();
    await expect(records(page)).toHaveCount(20);
    expect(api.myAgreementQueries).toEqual(['', '?page=2', '']);
  });

  test('a failed list is explained and read again only on retry', async ({
    page,
  }) => {
    const api = await setUp(page, '/vehicle-agreements', (fake) => {
      fake.myAgreementFailures.push({ status: 503 });
    });
    await expect(
      page.getByRole('heading', { name: 'Không tải được danh sách hợp đồng' }),
    ).toBeVisible();
    await expect(records(page)).toHaveCount(0);
    expect(api.myAgreementQueries).toHaveLength(1);

    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(records(page)).toHaveCount(3);
    expect(api.myAgreementQueries).toHaveLength(2);
  });

  test('opens an agreement of a vehicle the user cannot open, and comes back', async ({
    page,
  }) => {
    const api = await setUp(page, '/vehicle-agreements?role=OWNER');
    await expect(records(page)).toHaveCount(2);

    await recordOf(page, soldAffiliation)
      .getByRole('link', { name: /Xem chi tiết/ })
      .click();
    await expect(page).toHaveURL(
      `/vehicle-agreements/${sold.id}/${soldAffiliation.id}`,
    );
    await expect(heading(page)).toHaveText('Hợp đồng liên kết khai thác');
    await expect(page.locator('fp-ui-breadcrumb')).toContainText(
      'Hợp đồng của tôi',
    );
    await expect(page.locator('fp-ui-breadcrumb')).not.toContainText(
      'Phương tiện',
    );
    // Nothing points at the vehicle the user cannot open.
    await expect(page.locator(`main a[href^="/vehicles"]`)).toHaveCount(0);
    expect(api.agreementDetailRequests).toEqual([
      `/api/vehicles/${sold.id}/operating-agreements/${soldAffiliation.id}`,
    ]);

    await page.getByRole('link', { name: 'Về hợp đồng của tôi' }).click();
    await expect(page).toHaveURL('/vehicle-agreements?role=OWNER');
    await expect(page.getByLabel('Vai trò')).toHaveValue('OWNER');
    await expect(records(page)).toHaveCount(2);
  });

  test('terminates through the agreement page, and the list shows it', async ({
    page,
  }) => {
    const api = await setUp(page, '/vehicle-agreements', (fake) => {
      fake.agreementTerminators[user.id] = [soldAffiliation.id];
    });
    await recordOf(page, soldAffiliation)
      .getByRole('link', { name: /Xem chi tiết/ })
      .click();
    await expect(heading(page)).toHaveText('Hợp đồng liên kết khai thác');

    await page
      .getByRole('button', { name: 'Chấm dứt hợp đồng', exact: true })
      .click();
    const dialog = page.getByRole('alertdialog');
    await dialog.getByRole('button', { name: 'Chấm dứt hợp đồng' }).click();
    await expect(page.locator('[data-notice]')).toHaveText(
      'Đã chấm dứt hợp đồng.',
    );
    expect(api.agreementTerminateRequests).toEqual([
      `/api/vehicles/${sold.id}/operating-agreements/${soldAffiliation.id}/terminate`,
    ]);

    await page.getByRole('link', { name: 'Về hợp đồng của tôi' }).click();
    await expect(recordOf(page, soldAffiliation)).toContainText('Đã chấm dứt');
    await expect(
      recordOf(page, soldAffiliation).locator('.termination'),
    ).toHaveCount(0);
  });

  test('fits a phone screen, list and agreement', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await setUp(page, '/vehicle-agreements?page=1');
    await expect(records(page)).toHaveCount(3);
    expect(await overflows(page)).toBe(false);
    await expect(page.getByLabel('Vai trò')).toBeVisible();
    await expect(
      recordOf(page, ownLease).getByRole('link', { name: /Xem chi tiết/ }),
    ).toBeInViewport();

    await recordOf(page, ownLease)
      .getByRole('link', { name: /Xem chi tiết/ })
      .click();
    await expect(heading(page)).toHaveText('Hợp đồng cho thuê xe');
    expect(await overflows(page)).toBe(false);
  });
});
