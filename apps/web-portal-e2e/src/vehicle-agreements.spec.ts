import { expect, test, type Locator, type Page } from '@playwright/test';
import type {
  VehicleAgreement,
  VehicleSummary,
} from '@freight-platform/models';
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
const PREVIOUS_OWNER = '0193a8c0-0000-7000-8000-0000000000a5';
const DRIVER = '0193a8c0-0000-7000-8000-0000000000a9';
const REVIEWER = '0193a8c0-0000-7000-8000-0000000000b9';

const owned = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000a001',
  vehicleCode: 'VH-0000000000A1',
  licensePlate: '51C12345',
  relation: 'MANAGER',
});
const operated = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000a002',
  vehicleCode: 'VH-0000000000A2',
  licensePlate: '60H99999',
  relation: 'OPERATOR',
});
const unreadable = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000a003',
  vehicleCode: 'VH-0000000000A3',
  licensePlate: '29A00001',
  relation: 'MANAGER',
});
const empty = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000a004',
  vehicleCode: 'VH-0000000000A4',
  licensePlate: '43B55555',
  relation: 'MANAGER',
});
const busy = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000a005',
  vehicleCode: 'VH-0000000000A5',
  licensePlate: '30K88888',
  relation: 'MANAGER',
});

const agreement = (
  id: number,
  overrides: Partial<VehicleAgreement>,
): VehicleAgreement =>
  aVehicleAgreement({
    id: `0193a8c0-0000-7000-8000-0000000e${String(id).padStart(4, '0')}`,
    vehicleId: owned.id,
    ownerUserId: user.id,
    createdAt: '2026-01-01T03:00:00+00:00',
    updatedAt: '2026-01-01T03:00:00+00:00',
    ...overrides,
  });

/** The agreements of `owned`, as the API answers them to its manager. */
const lease = agreement(1, {
  agreementType: 'LEASE',
  operatorType: 'ORGANIZATION',
  operatorOrganizationId: ORG,
  startDate: '2026-03-01',
  endDate: '2027-02-28',
  status: 'ACTIVE',
  submittedAt: '2026-02-20T03:00:00+00:00',
  verifiedAt: '2026-02-22T03:00:00+00:00',
  verifiedByUserId: REVIEWER,
  canTerminate: true,
});
const ownerOperated = agreement(2, {
  agreementType: 'OWNER_OPERATED',
  operatorType: 'USER',
  operatorUserId: user.id,
  operatorOrganizationId: null,
  startDate: '2026-12-20',
  endDate: null,
  status: 'DRAFT',
  canTerminate: true,
});
const rejected = agreement(3, {
  agreementType: 'SERVICE_CONTRACT',
  exclusiveRights: false,
  operatorType: 'USER',
  operatorUserId: DRIVER,
  operatorOrganizationId: null,
  startDate: '2026-02-01',
  endDate: null,
  status: 'REJECTED',
  submittedAt: '2026-01-25T03:00:00+00:00',
  verifiedAt: '2026-01-27T03:00:00+00:00',
  verifiedByUserId: REVIEWER,
  rejectionReason: 'Thiếu hợp đồng gốc',
});
/** Granted by the previous owner, before the transfer: kept, not ended. */
const previousOwners = agreement(4, {
  agreementType: 'AFFILIATION',
  ownerUserId: PREVIOUS_OWNER,
  operatorType: 'ORGANIZATION',
  operatorOrganizationId: ORG,
  startDate: '2025-06-01',
  endDate: null,
  status: 'ACTIVE',
  submittedAt: '2025-05-20T03:00:00+00:00',
  verifiedAt: '2025-05-22T03:00:00+00:00',
  verifiedByUserId: REVIEWER,
  canTerminate: true,
});
const expired = agreement(5, {
  agreementType: 'LEASE',
  operatorType: 'ORGANIZATION',
  operatorOrganizationId: ORG,
  startDate: '2025-01-01',
  endDate: '2025-12-31',
  status: 'EXPIRED',
  verifiedAt: '2024-12-22T03:00:00+00:00',
});
const terminated = agreement(6, {
  agreementType: 'SERVICE_CONTRACT',
  exclusiveRights: false,
  operatorType: 'USER',
  operatorUserId: DRIVER,
  operatorOrganizationId: null,
  startDate: '2024-06-01',
  endDate: '2025-06-01',
  status: 'TERMINATED',
  verifiedAt: '2024-05-22T03:00:00+00:00',
  terminatedAt: '2024-09-01T03:00:00+00:00',
  terminationReason: 'Hết nhu cầu khai thác',
});
const pendingAffiliation = agreement(7, {
  agreementType: 'AFFILIATION',
  operatorType: 'ORGANIZATION',
  operatorOrganizationId: ORG,
  startDate: '2026-04-01',
  endDate: '2026-09-30',
  status: 'PENDING_VERIFICATION',
  submittedAt: '2026-03-20T03:00:00+00:00',
  canTerminate: true,
});
const all = [
  lease,
  ownerOperated,
  rejected,
  previousOwners,
  expired,
  terminated,
  pendingAffiliation,
];
/** Newest start date first, as the API lists them. */
const byStart = [...all].sort((a, b) => b.startDate.localeCompare(a.startDate));

/** The operator's own agreement of `operated`, and another one it is not party to. */
const operatorsOwn = agreement(20, {
  vehicleId: operated.id,
  ownerUserId: PREVIOUS_OWNER,
  operatorType: 'USER',
  operatorUserId: user.id,
  operatorOrganizationId: null,
  agreementType: 'SERVICE_CONTRACT',
  status: 'ACTIVE',
  startDate: '2026-05-01',
  canTerminate: true,
});
const someoneElses = agreement(21, {
  vehicleId: operated.id,
  ownerUserId: PREVIOUS_OWNER,
  operatorType: 'USER',
  operatorUserId: DRIVER,
  operatorOrganizationId: null,
  agreementType: 'SERVICE_CONTRACT',
  status: 'ACTIVE',
  startDate: '2026-06-01',
});

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const tab = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: 'Mục của phương tiện' })
    .getByRole('link', { name, exact: true });
const panel = (page: Page) =>
  page.locator('section[data-section="operating-agreements"]');
const records = (page: Page) => panel(page).locator('.record');
const statusFilter = (page: Page) => panel(page).getByLabel('Trạng thái');
const fieldOf = (root: Locator, label: string) =>
  root
    .locator('.field')
    .filter({ has: root.page().getByText(label, { exact: true }) })
    .locator('dd');
const section = (page: Page, id: string) =>
  page.locator(`section[data-section="${id}"]`);

async function setUp(
  page: Page,
  url: string,
  setup: (api: FakeApi) => void = () => undefined,
) {
  const api = new FakeApi(user, [anOrganization()]);
  const vehicles: VehicleSummary[] = [owned, operated, unreadable, empty, busy];
  api.vehiclesByUser[user.id] = vehicles.map((v) => ({ ...v }));
  for (const vehicle of [owned, empty, busy]) {
    api.vehicleDetails[vehicle.id] = aVehicle({
      ...vehicle,
      ownershipStatus: 'VERIFIED',
    });
  }
  api.vehicleDetails[operated.id] = aVehicle({
    ...operated,
    ownershipStatus: 'VERIFIED',
    permissions: [
      'VEHICLES.VEHICLE.READ',
      'VEHICLES.DOCUMENT.READ',
      'VEHICLES.AGREEMENT.READ',
    ],
  });
  // A manager answer without AGREEMENT.READ.
  api.vehiclePermissions[user.id] = {
    [unreadable.id]: [
      'VEHICLES.VEHICLE.READ',
      'VEHICLES.VEHICLE.MANAGE',
      'VEHICLES.DOCUMENT.READ',
      'VEHICLES.OWNERSHIP.MANAGE',
    ],
  };
  api.vehicleDetails[unreadable.id] = aVehicle({
    ...unreadable,
    ownershipStatus: 'VERIFIED',
    permissions: api.vehiclePermissions[user.id][unreadable.id],
  });
  api.vehicleAgreements[owned.id] = [...all];
  api.vehicleAgreements[unreadable.id] = [
    agreement(30, { vehicleId: unreadable.id }),
  ];
  api.vehicleAgreements[operated.id] = [operatorsOwn, someoneElses];
  api.agreementParties[user.id] = [operatorsOwn.id];
  api.vehicleAgreements[busy.id] = Array.from({ length: 23 }, (_, i) =>
    agreement(100 + i, {
      vehicleId: busy.id,
      status: 'EXPIRED',
      startDate: `2024-01-${String(i + 1).padStart(2, '0')}`,
      endDate: `2024-12-${String(i + 1).padStart(2, '0')}`,
    }),
  );
  setup(api);
  await api.install(page);
  await signIn(page, `/login?returnUrl=${encodeURIComponent(url)}`);
  return api;
}

async function openAgreements(
  page: Page,
  vehicle: VehicleSummary = owned,
  setup?: (api: FakeApi) => void,
) {
  const api = await setUp(page, `/vehicles/${vehicle.id}`, setup);
  await expect(heading(page)).toHaveText(vehicle.licensePlate);
  await tab(page, 'Hợp đồng khai thác').click();
  await expect(page).toHaveURL(`/vehicles/${vehicle.id}?tab=agreements`);
  return api;
}

test.describe('vehicle operating agreements', () => {
  test('a manager opens the agreements tab and sees every agreement, newest first', async ({
    page,
  }) => {
    const api = await openAgreements(page);

    await expect(tab(page, 'Hợp đồng khai thác')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(records(page)).toHaveCount(all.length);
    expect(
      await records(page).evaluateAll((items) =>
        items.map((item) => (item as HTMLElement).dataset['agreementId']),
      ),
    ).toEqual(byStart.map((a) => a.id));
    expect(api.agreementListQueries).toEqual(['']);

    const first = records(page).first();
    await expect(first.locator('fp-ui-status-tag')).toHaveText('Bản nháp');
    await expect(first.locator('.agreement-type')).toHaveText(
      'Chủ xe tự khai thác',
    );
    await expect(fieldOf(first, 'Bên vận hành')).toHaveText('Cá nhân');
    await expect(fieldOf(first, 'Mã người dùng vận hành')).toHaveText(user.id);
    await expect(fieldOf(first, 'Đến ngày')).toHaveText('Không thời hạn');

    const active = panel(page).locator(`[data-agreement-id="${lease.id}"]`);
    await expect(active.locator('fp-ui-status-tag')).toHaveText(
      'Đang hiệu lực',
    );
    await expect(fieldOf(active, 'Mã tổ chức vận hành')).toHaveText(ORG);
    await expect(fieldOf(active, 'Từ ngày')).toHaveText('1 thg 3, 2026');
    await expect(fieldOf(active, 'Đến ngày')).toHaveText('28 thg 2, 2027');
    await expect(fieldOf(active, 'Xác minh lúc')).not.toBeEmpty();

    const refused = panel(page).locator(`[data-agreement-id="${rejected.id}"]`);
    await expect(fieldOf(refused, 'Từ chối lúc')).not.toBeEmpty();

    // Read-only: no action on any agreement, whatever canTerminate says.
    await expect(panel(page).getByRole('button')).toHaveCount(0);
    // The overview is hidden meanwhile, not lost.
    await expect(
      page.locator('section[data-section="current-ownership"]'),
    ).toBeHidden();
  });

  test('filters by status, kept in the URL across reload and Back', async ({
    page,
  }) => {
    const api = await openAgreements(page);
    await expect(records(page)).toHaveCount(all.length);

    await statusFilter(page).selectOption('ACTIVE');
    await expect(page).toHaveURL(
      `/vehicles/${owned.id}?tab=agreements&agreementStatus=ACTIVE`,
    );
    await expect(records(page)).toHaveCount(2);
    await expect(records(page).locator('fp-ui-status-tag').first()).toHaveText(
      'Đang hiệu lực',
    );

    await statusFilter(page).selectOption('REJECTED');
    await expect(records(page)).toHaveCount(1);
    await expect(fieldOf(records(page), 'Mã người dùng vận hành')).toHaveText(
      DRIVER,
    );

    await page.reload();
    await expect(statusFilter(page)).toHaveValue('REJECTED');
    await expect(records(page)).toHaveCount(1);

    await page.goBack();
    await expect(statusFilter(page)).toHaveValue('ACTIVE');
    await expect(records(page)).toHaveCount(2);
    expect(api.agreementListQueries).toContain('?status=ACTIVE');
    expect(api.agreementListQueries).toContain('?status=REJECTED');

    // Every status the API knows, and only those.
    await expect(statusFilter(page).locator('option')).toHaveText([
      'Tất cả',
      'Bản nháp',
      'Chờ xác minh',
      'Đang hiệu lực',
      'Hết hạn',
      'Đã chấm dứt',
      'Bị từ chối',
    ]);
  });

  test('a filter with no agreement says so and offers every status again', async ({
    page,
  }) => {
    await setUp(page, `/vehicles/${empty.id}?tab=agreements`, (api) => {
      api.vehicleAgreements[empty.id] = [
        agreement(40, { vehicleId: empty.id, status: 'DRAFT' }),
      ];
    });
    await expect(records(page)).toHaveCount(1);
    await statusFilter(page).selectOption('TERMINATED');
    await expect(panel(page)).toContainText('Không có hợp đồng phù hợp');
    await panel(page)
      .getByRole('button', { name: 'Xem tất cả hợp đồng' })
      .click();
    await expect(page).toHaveURL(`/vehicles/${empty.id}?tab=agreements`);
    await expect(records(page)).toHaveCount(1);
  });

  test('pages through the API pages', async ({ page }) => {
    const api = await openAgreements(page, busy);
    await expect(records(page)).toHaveCount(20);
    await expect(panel(page).locator('.page-info')).toHaveText('Trang 1 / 2');

    await panel(page).getByRole('button', { name: 'Trang sau' }).click();
    await expect(page).toHaveURL(
      `/vehicles/${busy.id}?tab=agreements&agreementPage=2`,
    );
    await expect(records(page)).toHaveCount(3);
    await expect(panel(page).locator('.page-info')).toHaveText('Trang 2 / 2');
    expect(api.agreementListQueries.at(-1)).toBe('?page=2');

    await panel(page).getByRole('button', { name: 'Trang trước' }).click();
    await expect(records(page)).toHaveCount(20);
    await expect(page).toHaveURL(`/vehicles/${busy.id}?tab=agreements`);
  });

  test('a vehicle without agreements shows an empty state', async ({
    page,
  }) => {
    await openAgreements(page, empty);
    await expect(panel(page).locator('fp-ui-empty-state')).toContainText(
      'Chưa có hợp đồng khai thác',
    );
    await expect(records(page)).toHaveCount(0);
  });

  test('a failed list is explained and read again on retry', async ({
    page,
  }) => {
    const api = await openAgreements(page, owned, (fake) => {
      fake.agreementListFailures.push({ status: 503 });
    });
    await expect(panel(page)).toContainText(
      'Không tải được hợp đồng khai thác',
    );
    await expect(records(page)).toHaveCount(0);
    await panel(page).getByRole('button', { name: 'Thử lại' }).click();
    await expect(records(page)).toHaveCount(all.length);
    expect(api.agreementListQueries).toHaveLength(2);
  });

  test('opens an agreement and comes back to the same list', async ({
    page,
  }) => {
    const api = await openAgreements(page);
    await statusFilter(page).selectOption('ACTIVE');
    await expect(records(page)).toHaveCount(2);

    await panel(page)
      .locator(`[data-agreement-id="${lease.id}"]`)
      .getByRole('link', { name: /Xem chi tiết hợp đồng cho thuê xe/ })
      .click();
    await expect(page).toHaveURL(
      `/vehicles/${owned.id}/agreements/${lease.id}`,
    );
    await expect(heading(page)).toHaveText('Hợp đồng cho thuê xe');
    expect(api.agreementDetailRequests).toEqual([
      `/api/vehicles/${owned.id}/operating-agreements/${lease.id}`,
    ]);

    await expect(page.locator('fp-ui-status-tag').first()).toHaveText(
      'Đang hiệu lực',
    );
    await expect(fieldOf(section(page, 'terms'), 'Quyền khai thác')).toHaveText(
      'Độc quyền',
    );
    await expect(fieldOf(section(page, 'owner'), 'Mã người dùng')).toHaveText(
      user.id,
    );
    await expect(fieldOf(section(page, 'operator'), 'Mã tổ chức')).toHaveText(
      ORG,
    );
    await expect(
      fieldOf(section(page, 'verification'), 'Người xác minh'),
    ).toHaveText(REVIEWER);
    await expect(page.locator('.termination')).toHaveText(
      'Bạn được phép chấm dứt hợp đồng này.',
    );
    // Offered because the answer says canTerminate (nothing is sent here).
    await expect(
      page.getByRole('button', { name: 'Chấm dứt hợp đồng' }),
    ).toBeVisible();
    await expect(
      page.locator('fp-ui-breadcrumb [aria-current="page"]'),
    ).toHaveText('Cho thuê xe');

    await page
      .getByRole('link', { name: 'Về hợp đồng của phương tiện' })
      .click();
    await expect(page).toHaveURL(
      `/vehicles/${owned.id}?tab=agreements&agreementStatus=ACTIVE`,
    );
    await expect(statusFilter(page)).toHaveValue('ACTIVE');
    await expect(records(page)).toHaveCount(2);
    // The vehicle page still knows its own way back to the vehicle list.
    await expect(
      page.getByRole('link', { name: 'Về danh sách phương tiện' }),
    ).toHaveAttribute('href', '/vehicles');
  });

  test('shows a previous owner’s agreement as kept, and what the caller may not end', async ({
    page,
  }) => {
    await setUp(page, `/vehicles/${owned.id}/agreements/${previousOwners.id}`);
    await expect(heading(page)).toHaveText('Hợp đồng liên kết khai thác');
    // Kept after the transfer: still the previous owner's, still active.
    await expect(fieldOf(section(page, 'owner'), 'Mã người dùng')).toHaveText(
      PREVIOUS_OWNER,
    );
    await expect(page.locator('fp-ui-status-tag').first()).toHaveText(
      'Đang hiệu lực',
    );

    await page.goto(`/vehicles/${owned.id}/agreements/${terminated.id}`);
    await expect(heading(page)).toHaveText('Hợp đồng dịch vụ vận tải');
    await expect(
      fieldOf(section(page, 'termination'), 'Lý do chấm dứt'),
    ).toHaveText('Hết nhu cầu khai thác');
    await expect(page.locator('.termination')).toHaveText(
      'Bạn không thể chấm dứt hợp đồng này.',
    );
    await expect(fieldOf(section(page, 'terms'), 'Quyền khai thác')).toHaveText(
      'Không độc quyền',
    );
  });

  test('an agreement that cannot be read, or fails, is explained', async ({
    page,
  }) => {
    const api = await setUp(
      page,
      `/vehicles/${owned.id}/agreements/0193a8c0-0000-7000-8000-0000000e9999`,
      (fake) => fake.agreementDetailFailures.push({ status: 500 }),
    );
    // Not of this vehicle: 404, before any injected failure.
    await expect(page.locator('fp-ui-empty-state')).toContainText(
      'Không tìm thấy hợp đồng khai thác',
    );

    await page.goto(`/vehicles/${owned.id}/agreements/${lease.id}`);
    await expect(page.locator('fp-ui-error-state')).toContainText(
      'Không tải được hợp đồng khai thác',
    );
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(heading(page)).toHaveText('Hợp đồng cho thuê xe');
    expect(api.agreementDetailRequests).toHaveLength(3);
  });

  test('no tab and no request without AGREEMENT.READ, even asked for in the URL', async ({
    page,
  }) => {
    const api = await setUp(page, `/vehicles/${unreadable.id}?tab=agreements`);
    await expect(heading(page)).toHaveText(unreadable.licensePlate);
    await expect(
      page.getByRole('navigation', { name: 'Mục của phương tiện' }),
    ).toHaveCount(0);
    await expect(panel(page)).toHaveCount(0);
    await expect(
      page.locator('section[data-section="current-ownership"]'),
    ).toBeVisible();
    expect(api.agreementListQueries).toEqual([]);
  });

  test('an operator with AGREEMENT.READ sees only its own agreements', async ({
    page,
  }) => {
    await openAgreements(page, operated);
    await expect(records(page)).toHaveCount(1);
    await expect(records(page)).toHaveAttribute(
      'data-agreement-id',
      operatorsOwn.id,
    );
    await expect(panel(page)).not.toContainText(DRIVER);

    // Another agreement of the vehicle: refused by the API.
    await page.goto(`/vehicles/${operated.id}/agreements/${someoneElses.id}`);
    await expect(page.locator('fp-ui-empty-state')).toContainText(
      'Không có quyền xem hợp đồng khai thác',
    );
  });

  test('fits a phone screen', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await openAgreements(page);
    await expect(records(page)).toHaveCount(all.length);
    const overflow = () =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
    expect(await overflow()).toBe(false);

    await panel(page)
      .locator(`[data-agreement-id="${lease.id}"]`)
      .getByRole('link')
      .click();
    await expect(heading(page)).toHaveText('Hợp đồng cho thuê xe');
    expect(await overflow()).toBe(false);
  });
});

test.describe('vehicle operating agreement termination', () => {
  const terminateButton = (page: Page) =>
    page.getByRole('button', { name: 'Chấm dứt hợp đồng', exact: true });
  const dialog = (page: Page) => page.getByRole('alertdialog');
  const reason = (page: Page) =>
    dialog(page).getByLabel('Lý do chấm dứt (không bắt buộc)');
  const notice = (page: Page) => page.locator('[data-notice]');
  const statusTag = (page: Page) => page.locator('fp-ui-status-tag').first();

  test('terminates an active agreement with a reason, after confirming; the list shows it', async ({
    page,
  }) => {
    const api = await setUp(
      page,
      `/vehicles/${owned.id}/agreements/${lease.id}`,
    );
    await expect(heading(page)).toHaveText('Hợp đồng cho thuê xe');

    // Cancelling sends nothing.
    await terminateButton(page).click();
    await expect(dialog(page)).toContainText('Chấm dứt hợp đồng khai thác?');
    await expect(dialog(page)).toContainText(
      'Hợp đồng cho thuê xe (đang hiệu lực, từ',
    );
    await dialog(page).getByRole('button', { name: 'Hủy' }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(api.agreementTerminateRequests).toEqual([]);

    await terminateButton(page).click();
    // The limit is the API's: no more than 500 characters can be typed.
    await reason(page).fill('x'.repeat(600));
    await expect(reason(page)).toHaveValue('x'.repeat(500));
    await reason(page).fill('  Hết nhu cầu khai thác  ');
    await dialog(page)
      .getByRole('button', { name: 'Chấm dứt hợp đồng' })
      .click();

    await expect(notice(page)).toHaveText('Đã chấm dứt hợp đồng.');
    await expect(statusTag(page)).toHaveText('Đã chấm dứt');
    await expect(
      fieldOf(section(page, 'termination'), 'Lý do chấm dứt'),
    ).toHaveText('Hết nhu cầu khai thác');
    await expect(terminateButton(page)).toHaveCount(0);
    await expect(page.locator('.termination')).toHaveText(
      'Bạn không thể chấm dứt hợp đồng này.',
    );
    expect(api.agreementTerminateRequests).toEqual([
      `/api/vehicles/${owned.id}/operating-agreements/${lease.id}/terminate`,
    ]);
    expect(
      api.agreementTerminateBodies.map((b) => JSON.parse(String(b))),
    ).toEqual([{ reason: 'Hết nhu cầu khai thác' }]);

    await page
      .getByRole('link', { name: 'Về hợp đồng của phương tiện' })
      .click();
    await expect(
      panel(page).locator(`[data-agreement-id="${lease.id}"]`),
    ).toContainText('Đã chấm dứt');
  });

  test('terminates a draft without a reason: the body is {}', async ({
    page,
  }) => {
    const api = await setUp(
      page,
      `/vehicles/${owned.id}/agreements/${ownerOperated.id}`,
    );
    await terminateButton(page).click();
    await dialog(page)
      .getByRole('button', { name: 'Chấm dứt hợp đồng' })
      .click();
    await expect(statusTag(page)).toHaveText('Đã chấm dứt');
    // A draft that is ended can no longer be submitted either.
    await expect(
      page.getByRole('button', { name: 'Gửi xác minh' }),
    ).toHaveCount(0);
    expect(api.agreementTerminateBodies).toEqual(['{}']);
  });

  test('is not offered when the API says the caller may not end it', async ({
    page,
  }) => {
    await setUp(page, `/vehicles/${owned.id}/agreements/${expired.id}`);
    await expect(heading(page)).toHaveText('Hợp đồng cho thuê xe');
    await expect(page.locator('.termination')).toHaveText(
      'Bạn không thể chấm dứt hợp đồng này.',
    );
    await expect(terminateButton(page)).toHaveCount(0);

    await page.goto(`/vehicles/${owned.id}/agreements/${rejected.id}`);
    await expect(heading(page)).toHaveText('Hợp đồng dịch vụ vận tải');
    await expect(terminateButton(page)).toHaveCount(0);
  });

  test('an operator party terminates its own agreement on a vehicle it does not manage', async ({
    page,
  }) => {
    const api = await setUp(
      page,
      `/vehicles/${operated.id}/agreements/${operatorsOwn.id}`,
      (fake) => {
        fake.agreementTerminators[user.id] = [operatorsOwn.id];
      },
    );
    await terminateButton(page).click();
    await dialog(page)
      .getByRole('button', { name: 'Chấm dứt hợp đồng' })
      .click();
    await expect(statusTag(page)).toHaveText('Đã chấm dứt');
    expect(api.agreementTerminateRequests).toHaveLength(1);
  });

  test('a refusal is explained, nothing is resent, and the agreement is read again', async ({
    page,
  }) => {
    // The answer still says canTerminate, but the managing party has become
    // inactive since: the API refuses.
    const api = await setUp(
      page,
      `/vehicles/${owned.id}/agreements/${lease.id}`,
      (fake) => fake.inactiveManagerVehicles.push(owned.id),
    );
    await terminateButton(page).click();
    await dialog(page)
      .getByRole('button', { name: 'Chấm dứt hợp đồng' })
      .click();
    await expect(notice(page)).toHaveAttribute('data-notice', 'refused');
    await expect(notice(page)).toContainText(
      'Bên mà bạn đại diện hiện không hoạt động nên chưa thể chấm dứt hợp đồng.',
    );
    await expect(dialog(page)).toHaveCount(0);
    await expect(statusTag(page)).toHaveText('Đang hiệu lực');
    await expect.poll(() => api.agreementDetailRequests.length).toBe(2);
    expect(api.agreementTerminateRequests).toHaveLength(1);
  });

  test('an answer lost after the API ended it: read again, shown as ended, never resent', async ({
    page,
  }) => {
    const api = await setUp(
      page,
      `/vehicles/${owned.id}/agreements/${lease.id}`,
      (fake) =>
        fake.agreementTerminateFailures.push({ status: 503, applied: true }),
    );
    await terminateButton(page).click();
    await dialog(page)
      .getByRole('button', { name: 'Chấm dứt hợp đồng' })
      .click();
    await expect(notice(page)).toHaveAttribute('data-notice', 'terminated');
    await expect(notice(page)).toContainText('đã đọc lại hợp đồng');
    await expect(statusTag(page)).toHaveText('Đã chấm dứt');
    await expect(terminateButton(page)).toHaveCount(0);
    expect(api.agreementTerminateRequests).toHaveLength(1);
    expect(api.agreementDetailRequests).toHaveLength(2);
  });

  test('a 503 that changed nothing: read again, still active, offered again only to the user', async ({
    page,
  }) => {
    const api = await setUp(
      page,
      `/vehicles/${owned.id}/agreements/${lease.id}`,
      (fake) => fake.agreementTerminateFailures.push({ status: 503 }),
    );
    await terminateButton(page).click();
    await dialog(page)
      .getByRole('button', { name: 'Chấm dứt hợp đồng' })
      .click();
    await expect(notice(page)).toHaveAttribute('data-notice', 'not-terminated');
    await expect(statusTag(page)).toHaveText('Đang hiệu lực');
    expect(api.agreementTerminateRequests).toHaveLength(1);

    // Only the user's own new confirmation sends it again.
    await terminateButton(page).click();
    await dialog(page)
      .getByRole('button', { name: 'Chấm dứt hợp đồng' })
      .click();
    await expect(statusTag(page)).toHaveText('Đã chấm dứt');
    expect(api.agreementTerminateRequests).toHaveLength(2);
  });

  test('fits a phone screen, dialog included', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await setUp(page, `/vehicles/${owned.id}/agreements/${lease.id}`);
    await expect(heading(page)).toHaveText('Hợp đồng cho thuê xe');
    const overflow = () =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
    await expect(terminateButton(page)).toBeVisible();
    expect(await overflow()).toBe(false);

    await terminateButton(page).click();
    await expect(reason(page)).toBeVisible();
    await expect(
      dialog(page).getByRole('button', { name: 'Chấm dứt hợp đồng' }),
    ).toBeInViewport();
    const box = await dialog(page).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 375).toBe(true);
    expect(await overflow()).toBe(false);
  });
});
