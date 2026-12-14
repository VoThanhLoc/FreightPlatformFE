import { expect, test, type Page } from '@playwright/test';
import type { VehicleSummary } from '@freight-platform/models';
import {
  anOrganization,
  aUser,
  aVehicle,
  aVehicleAgreement,
  aVehicleSummary,
} from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const user = aUser();
const PREVIOUS_OWNER = '0193a8c0-0000-7000-8000-0000000000a5';
const DRIVER = '0193a8c0-0000-7000-8000-0000000000a9';
const CARRIER = '0193a8c0-0000-7000-8000-0000000000c7';

const owned = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000b001',
  vehicleCode: 'VH-0000000000B1',
  licensePlate: '51C12345',
  relation: 'MANAGER',
});
/** Already operated under an ACTIVE, exclusive lease. */
const leased = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000b002',
  vehicleCode: 'VH-0000000000B2',
  licensePlate: '60H99999',
  relation: 'MANAGER',
});
/** Its ownership is not verified yet. */
const unverified = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000b003',
  vehicleCode: 'VH-0000000000B3',
  licensePlate: '29A00001',
  relation: 'MANAGER',
});
/** Readable, but without AGREEMENT.MANAGE. */
const readOnly = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000b004',
  vehicleCode: 'VH-0000000000B4',
  licensePlate: '43B55555',
  relation: 'OPERATOR',
});

const activeLease = aVehicleAgreement({
  id: '0193a8c0-0000-7000-8000-0000000eb001',
  vehicleId: leased.id,
  ownerUserId: user.id,
  agreementType: 'LEASE',
  operatorType: 'ORGANIZATION',
  operatorUserId: null,
  operatorOrganizationId: CARRIER,
  startDate: '2026-12-01',
  endDate: null,
  status: 'ACTIVE',
  canTerminate: true,
});
/** A draft granted by the owner before the transfer. */
const previousOwnersDraft = aVehicleAgreement({
  id: '0193a8c0-0000-7000-8000-0000000eb002',
  vehicleId: owned.id,
  ownerUserId: PREVIOUS_OWNER,
  agreementType: 'SERVICE_CONTRACT',
  exclusiveRights: false,
  operatorType: 'USER',
  operatorUserId: DRIVER,
  operatorOrganizationId: null,
  startDate: '2026-12-01',
  endDate: null,
  status: 'DRAFT',
  submittedAt: null,
  verifiedAt: null,
  verifiedByUserId: null,
  canTerminate: true,
});

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const form = (page: Page) => page.locator('[data-form="create-agreement"]');
const createButton = (page: Page) =>
  page.getByRole('button', { name: 'Tạo bản nháp' });
const result = (page: Page) => page.locator('[data-result]');
/** The picker's phone input (its accessible name grows with its error). */
const phoneInput = (page: Page) =>
  page.locator('[data-section="operator-picker"] input[type="tel"]');

async function setUp(
  page: Page,
  url: string,
  setup: (api: FakeApi) => void = () => undefined,
) {
  const api = new FakeApi(user, [anOrganization()]);
  const vehicles: VehicleSummary[] = [owned, leased, unverified, readOnly];
  api.vehiclesByUser[user.id] = vehicles.map((v) => ({ ...v }));
  for (const vehicle of [owned, leased]) {
    api.vehicleDetails[vehicle.id] = aVehicle({
      ...vehicle,
      ownershipStatus: 'VERIFIED',
    });
  }
  api.vehicleDetails[unverified.id] = aVehicle({
    ...unverified,
    ownershipStatus: 'PENDING_VERIFICATION',
  });
  api.vehicleDetails[readOnly.id] = aVehicle({
    ...readOnly,
    ownershipStatus: 'VERIFIED',
    permissions: [
      'VEHICLES.VEHICLE.READ',
      'VEHICLES.DOCUMENT.READ',
      'VEHICLES.AGREEMENT.READ',
    ],
  });
  api.vehicleAgreements[owned.id] = [];
  api.vehicleAgreements[leased.id] = [activeLease];
  api.lookupUsers.push(
    {
      id: DRIVER,
      fullName: 'Trần Thị Bình',
      email: 'binh@example.test',
      phoneNumber: '+84901234567',
      status: 'ACTIVE',
    },
    {
      id: user.id,
      fullName: 'Chủ xe',
      email: 'chuxe@example.test',
      phoneNumber: null,
      status: 'ACTIVE',
    },
  );
  api.directoryOrganizations.push({
    id: CARRIER,
    organizationCode: 'VT-SAIGON',
    organizationName: 'Vận tải Sài Gòn',
    organizationType: 'TRANSPORT_COMPANY',
    status: 'ACTIVE',
  });
  setup(api);
  await api.install(page);
  await signIn(page, `/login?returnUrl=${encodeURIComponent(url)}`);
  return api;
}

/** Opens the create page from the vehicle's agreements tab. */
async function openCreate(
  page: Page,
  vehicle: VehicleSummary = owned,
  setup?: (api: FakeApi) => void,
) {
  const api = await setUp(
    page,
    `/vehicles/${vehicle.id}?tab=agreements`,
    setup,
  );
  await expect(heading(page)).toHaveText(vehicle.licensePlate);
  await page.getByRole('link', { name: 'Tạo hợp đồng khai thác' }).click();
  await expect(page).toHaveURL(`/vehicles/${vehicle.id}/agreements/new`);
  await expect(heading(page)).toHaveText('Tạo hợp đồng khai thác');
  await expect(form(page)).toBeVisible();
  return api;
}

async function fillTerms(
  page: Page,
  type: string,
  start = '2026-12-20',
  end = '',
) {
  await page.locator('#fp-agreement-type').selectOption(type);
  await page.locator('#fp-agreement-start').fill(start);
  if (end) {
    await page.locator('#fp-agreement-end').fill(end);
  }
}

async function pickUserByEmail(page: Page, email: string, name: string) {
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Tìm', exact: true }).click();
  await page.getByRole('button', { name: `Chọn ${name}` }).click();
  await expect(page.locator('[data-selected]')).toContainText(name);
}

/** The id the API gave the draft, from the link to it. */
async function createdId(page: Page) {
  const href = await result(page)
    .getByRole('link', { name: 'Mở hợp đồng' })
    .getAttribute('href');
  return href?.split('/').pop() ?? '';
}

test.describe('creating and submitting an operating agreement', () => {
  test('creates an OWNER_OPERATED draft, opens it, and submits it once', async ({
    page,
  }) => {
    const api = await openCreate(page);
    await expect(page.locator('[data-owner]')).toContainText(user.id);
    await fillTerms(page, 'OWNER_OPERATED');
    await expect(page.locator('fp-vehicle-operator-picker')).toHaveCount(0);
    await createButton(page).click();

    await expect(result(page)).toHaveAttribute('data-result', 'created');
    await expect(result(page)).toContainText('Đã tạo bản nháp hợp đồng');
    expect(api.agreementCreateBodies).toEqual([
      { agreementType: 'OWNER_OPERATED', startDate: '2026-12-20' },
    ]);
    // Creating never submits.
    expect(api.agreementSubmitRequests).toHaveLength(0);
    const id = await createdId(page);

    await result(page).getByRole('link', { name: 'Mở hợp đồng' }).click();
    await expect(page).toHaveURL(`/vehicles/${owned.id}/agreements/${id}`);
    await expect(page.locator('fp-ui-status-tag').first()).toHaveText(
      'Bản nháp',
    );
    await page.getByRole('button', { name: 'Gửi xác minh' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('Gửi hợp đồng để xác minh?');
    await dialog.getByRole('button', { name: 'Gửi xác minh' }).click();

    await expect(page.locator('[data-notice="submitted"]')).toBeVisible();
    await expect(page.locator('fp-ui-status-tag').first()).toHaveText(
      'Chờ xác minh',
    );
    await expect(
      page.getByRole('button', { name: 'Gửi xác minh' }),
    ).toHaveCount(0);
    expect(api.agreementSubmitRequests).toHaveLength(1);

    // The list of the vehicle has it, as submitted.
    await page
      .getByRole('link', { name: 'Về hợp đồng của phương tiện' })
      .first()
      .click();
    await expect(page).toHaveURL(`/vehicles/${owned.id}?tab=agreements`);
    await expect(
      page.locator('section[data-section="operating-agreements"] .record'),
    ).toContainText('Chờ xác minh');
  });

  test('creates a LEASE with a user found by e-mail', async ({ page }) => {
    const api = await openCreate(page);
    await fillTerms(page, 'LEASE', '2026-12-20', '2027-12-19');
    await pickUserByEmail(page, 'binh@example.test', 'Trần Thị Bình');
    await createButton(page).click();
    await expect(result(page)).toHaveAttribute('data-result', 'created');
    expect(api.agreementCreateBodies).toEqual([
      {
        agreementType: 'LEASE',
        startDate: '2026-12-20',
        endDate: '2027-12-19',
        operatorType: 'USER',
        operatorUserId: DRIVER,
      },
    ]);
    const id = await createdId(page);
    const created = api.vehicleAgreements[owned.id].find((a) => a.id === id);
    expect(created).toMatchObject({
      status: 'DRAFT',
      ownerUserId: user.id.toLowerCase(),
      operatorUserId: DRIVER.toLowerCase(),
      exclusiveRights: true,
    });
  });

  test('creates an AFFILIATION with an organization from the directory', async ({
    page,
  }) => {
    const api = await openCreate(page);
    await fillTerms(page, 'AFFILIATION');
    await page.getByLabel('Tổ chức', { exact: true }).check();
    await page.getByLabel('Mã hoặc tên tổ chức').fill('VT-SAI');
    await page.getByRole('button', { name: 'Tìm', exact: true }).click();
    await page.getByRole('button', { name: 'Chọn Vận tải Sài Gòn' }).click();
    await expect(page.locator('[data-selected]')).toContainText('VT-SAIGON');
    await createButton(page).click();
    await expect(result(page)).toHaveAttribute('data-result', 'created');
    expect(api.agreementCreateBodies).toEqual([
      {
        agreementType: 'AFFILIATION',
        startDate: '2026-12-20',
        operatorType: 'ORGANIZATION',
        operatorOrganizationId: CARRIER,
      },
    ]);
  });

  test('creates a SERVICE_CONTRACT with a user found by phone, not exclusive', async ({
    page,
  }) => {
    const api = await openCreate(page);
    await fillTerms(page, 'SERVICE_CONTRACT');
    await page.getByLabel('Tìm theo').selectOption('phone');
    await phoneInput(page).fill('0901234567');
    await page.getByRole('button', { name: 'Tìm', exact: true }).click();
    // Only E.164 is looked up: the form says so before asking.
    expect(api.userLookupQueries).toHaveLength(0);
    await phoneInput(page).fill('+84901234567');
    await page.getByRole('button', { name: 'Tìm', exact: true }).click();
    await page.getByRole('button', { name: 'Chọn Trần Thị Bình' }).click();
    await createButton(page).click();
    await expect(result(page)).toHaveAttribute('data-result', 'created');
    const id = await createdId(page);
    expect(
      api.vehicleAgreements[owned.id].find((a) => a.id === id),
    ).toMatchObject({
      agreementType: 'SERVICE_CONTRACT',
      exclusiveRights: false,
    });
  });

  test('explains what is missing or wrong, and sends nothing', async ({
    page,
  }) => {
    const api = await openCreate(page);
    await createButton(page).click();
    await expect(
      page.getByText('Vui lòng chọn loại hợp đồng.', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('Vui lòng chọn ngày bắt đầu.', { exact: true }),
    ).toBeVisible();

    await fillTerms(page, 'LEASE', '2026-11-01', '2026-10-01');
    await createButton(page).click();
    await expect(
      page.getByText(
        'Ngày bắt đầu không được trước ngày bắt đầu sở hữu của chủ sở hữu hiện tại.',
      ),
    ).toBeVisible();
    await expect(
      page.getByText('Ngày kết thúc không được trước ngày bắt đầu.'),
    ).toBeVisible();
    await expect(page.getByText('Vui lòng chọn bên khai thác.')).toBeVisible();

    // The owner is found, but cannot be chosen as a different operator.
    await page.getByLabel('E-mail', { exact: true }).fill('chuxe@example.test');
    await page.getByRole('button', { name: 'Tìm', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Chọn Chủ xe' }),
    ).toBeDisabled();
    expect(api.agreementCreateBodies).toHaveLength(0);
  });

  test('a draft that conflicts with an ACTIVE exclusive agreement is not submitted', async ({
    page,
  }) => {
    const api = await openCreate(page, leased);
    await fillTerms(page, 'AFFILIATION');
    await page.getByLabel('Tổ chức', { exact: true }).check();
    await page.getByLabel('Mã hoặc tên tổ chức').fill('Sài Gòn');
    await page.getByRole('button', { name: 'Tìm', exact: true }).click();
    await page.getByRole('button', { name: 'Chọn Vận tải Sài Gòn' }).click();
    await createButton(page).click();
    await result(page).getByRole('link', { name: 'Mở hợp đồng' }).click();
    await page.getByRole('button', { name: 'Gửi xác minh' }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Gửi xác minh' })
      .click();
    await expect(page.locator('[data-notice="refused"]')).toContainText(
      'không tương thích (độc quyền)',
    );
    await expect(page.locator('fp-ui-status-tag').first()).toHaveText(
      'Bản nháp',
    );
    expect(api.agreementSubmitRequests).toHaveLength(1);
  });

  test('a previous owner’s draft cannot be submitted: a new one is needed', async ({
    page,
  }) => {
    const api = await setUp(
      page,
      `/vehicles/${owned.id}/agreements/${previousOwnersDraft.id}`,
      (fake) => {
        fake.vehicleAgreements[owned.id] = [previousOwnersDraft];
      },
    );
    await expect(heading(page)).toHaveText('Hợp đồng dịch vụ vận tải');
    await page.getByRole('button', { name: 'Gửi xác minh' }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Gửi xác minh' })
      .click();
    await expect(page.locator('[data-notice="refused"]')).toContainText(
      'vui lòng tạo hợp đồng mới',
    );
    expect(api.agreementSubmitRequests).toHaveLength(1);
  });

  test('a create whose answer is lost is found among the drafts, never sent again', async ({
    page,
  }) => {
    const api = await openCreate(page, owned, (fake) => {
      fake.agreementCreateFailures.push({ status: 503, applied: true });
    });
    await fillTerms(page, 'LEASE');
    await pickUserByEmail(page, 'binh@example.test', 'Trần Thị Bình');
    await createButton(page).click();
    await expect(result(page)).toContainText('Đã tìm thấy bản nháp hợp đồng');
    expect(api.agreementCreateBodies).toHaveLength(1);
    expect(api.vehicleAgreements[owned.id]).toHaveLength(1);
    expect(await createdId(page)).toBe(api.vehicleAgreements[owned.id][0].id);
  });

  test('a create that did not happen stays unknown until the user checks, then is sent again only on request', async ({
    page,
  }) => {
    const api = await openCreate(page, owned, (fake) => {
      fake.agreementCreateFailures.push({ status: 503, applied: false });
    });
    await fillTerms(page, 'OWNER_OPERATED');
    await createButton(page).click();
    await expect(result(page)).toHaveAttribute('data-result', 'uncertain');
    await expect(result(page)).toContainText('Chưa thấy bản nháp nào khớp');
    await page.getByRole('button', { name: 'Kiểm tra lại' }).click();
    await expect(result(page)).toHaveAttribute('data-result', 'uncertain');
    expect(api.agreementCreateBodies).toHaveLength(1);

    await page
      .getByRole('button', { name: 'Tôi đã kiểm tra, quay lại biểu mẫu' })
      .click();
    await expect(page.locator('#fp-agreement-type')).toHaveValue(
      'OWNER_OPERATED',
    );
    expect(api.agreementCreateBodies).toHaveLength(1);
    await createButton(page).click();
    await expect(result(page)).toContainText('Đã tạo bản nháp hợp đồng');
    expect(api.agreementCreateBodies).toHaveLength(2);
    expect(api.vehicleAgreements[owned.id]).toHaveLength(1);
  });

  test('a submit whose answer is lost is read again, never sent again', async ({
    page,
  }) => {
    const api = await openCreate(page, owned, (fake) => {
      fake.agreementSubmitFailures.push({ status: 503, applied: true });
    });
    await fillTerms(page, 'OWNER_OPERATED');
    await createButton(page).click();
    await result(page).getByRole('link', { name: 'Mở hợp đồng' }).click();
    await page.getByRole('button', { name: 'Gửi xác minh' }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Gửi xác minh' })
      .click();
    await expect(page.locator('[data-notice="submitted"]')).toContainText(
      'đã đọc lại hợp đồng',
    );
    await expect(page.locator('fp-ui-status-tag').first()).toHaveText(
      'Chờ xác minh',
    );
    expect(api.agreementSubmitRequests).toHaveLength(1);
  });

  test('is not offered without AGREEMENT.MANAGE or a verified owner', async ({
    page,
  }) => {
    const api = await setUp(page, `/vehicles/${readOnly.id}?tab=agreements`);
    await expect(heading(page)).toHaveText(readOnly.licensePlate);
    await expect(
      page.locator('section[data-section="operating-agreements"]'),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Tạo hợp đồng khai thác' }),
    ).toHaveCount(0);

    await page.goto(`/vehicles/${readOnly.id}/agreements/new`);
    await expect(
      page.getByRole('heading', { name: 'Không thể tạo hợp đồng khai thác' }),
    ).toBeVisible();
    await page.goto(`/vehicles/${unverified.id}/agreements/new`);
    await expect(
      page.getByRole('heading', { name: 'Không thể tạo hợp đồng khai thác' }),
    ).toBeVisible();
    await expect(form(page)).toHaveCount(0);
    expect(api.agreementCreateBodies).toHaveLength(0);
  });

  test('fits a phone screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openCreate(page);
    await fillTerms(page, 'LEASE');
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(width).toBeLessThanOrEqual(390);
    await expect(createButton(page)).toBeVisible();
  });
});
