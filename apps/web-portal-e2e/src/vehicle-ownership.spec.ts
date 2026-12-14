import { expect, test, type Page } from '@playwright/test';
import type {
  VehicleOwnership,
  VehicleSummary,
} from '@freight-platform/models';
import {
  anOrganization,
  aUser,
  aVehicle,
  aVehicleOwnership,
  aVehicleSummary,
} from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const user = aUser();
const ORG = '0193a8c0-0000-7000-8000-0000000000c1';

const owned = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000e001',
  vehicleCode: 'VH-0000000000E1',
  licensePlate: '51C12345',
  relation: 'MANAGER',
});
const operated = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000e002',
  vehicleCode: 'VH-0000000000E2',
  licensePlate: '60H99999',
  relation: 'OPERATOR',
});
const unverified = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000e003',
  vehicleCode: 'VH-0000000000E3',
  licensePlate: '29A00001',
  relation: 'MANAGER',
});

/** The verified organization owner of `owned`, after a transfer. */
const verifiedOrg = aVehicleOwnership({
  id: '0193a8c0-0000-7000-8000-0000000eb002',
  vehicleId: owned.id,
  ownerType: 'ORGANIZATION',
  ownerUserId: null,
  ownerOrganizationId: ORG,
  claimType: 'TRANSFER',
  ownershipStartDate: '2026-06-01',
  status: 'VERIFIED',
  verifiedAt: '2026-06-02T03:00:00+00:00',
  createdAt: '2026-06-01T03:00:00+00:00',
});
/** The registration that the transfer ended. */
const endedUser = aVehicleOwnership({
  id: '0193a8c0-0000-7000-8000-0000000eb001',
  vehicleId: owned.id,
  ownerUserId: user.id,
  ownershipStartDate: '2026-01-01',
  ownershipEndDate: '2026-05-31',
  status: 'ENDED',
  verifiedAt: '2026-01-02T03:00:00+00:00',
  createdAt: '2026-01-01T03:00:00+00:00',
});

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const current = (page: Page) =>
  page.locator('section[data-section="current-ownership"]');
const history = (page: Page) =>
  page.locator('section[data-section="ownership-history"]');
const records = (page: Page) => history(page).locator('.record');
const fieldOf = (root: ReturnType<typeof current>, label: string) =>
  root
    .locator('.field')
    .filter({ has: root.page().getByText(label, { exact: true }) })
    .locator('dd');

async function setUp(
  page: Page,
  url: string,
  setup: (api: FakeApi) => void = () => undefined,
  vehicles: VehicleSummary[] = [owned, operated, unverified],
) {
  const api = new FakeApi(user, [anOrganization()]);
  api.vehiclesByUser[user.id] = vehicles.map((v) => ({ ...v }));
  api.vehicleDetails[owned.id] = aVehicle({
    ...owned,
    ownershipStatus: 'VERIFIED',
  });
  api.vehicleDetails[operated.id] = aVehicle({
    ...operated,
    ownershipStatus: 'VERIFIED',
    permissions: [
      'VEHICLES.VEHICLE.READ',
      'VEHICLES.DOCUMENT.READ',
      'VEHICLES.AGREEMENT.READ',
    ],
  });
  api.vehicleDetails[unverified.id] = aVehicle({
    ...unverified,
    ownershipStatus: 'NOT_VERIFIED',
  });
  api.vehicleOwnerships[owned.id] = [endedUser, verifiedOrg];
  setup(api);
  await api.install(page);
  await signIn(page, `/login?returnUrl=${encodeURIComponent(url)}`);
  return api;
}

async function openVehicle(
  page: Page,
  vehicle: VehicleSummary,
  setup: (api: FakeApi) => void = () => undefined,
) {
  const api = await setUp(page, `/vehicles/${vehicle.id}`, setup);
  await expect(heading(page)).toHaveText(vehicle.licensePlate);
  return api;
}

/** `count` cancelled claims of `vehicleId`, newest first by start date. */
function manyClaims(vehicleId: string, count: number): VehicleOwnership[] {
  return Array.from({ length: count }, (_, i) =>
    aVehicleOwnership({
      id: `0193a8c0-0000-7000-8000-0000000f${String(i).padStart(4, '0')}`,
      vehicleId,
      status: 'CANCELLED',
      ownershipStartDate: `2025-${String(12 - Math.floor(i / 28)).padStart(2, '0')}-${String(28 - (i % 28)).padStart(2, '0')}`,
    }),
  );
}

test.describe('vehicle ownership', () => {
  test('a manager sees the current owner and the history', async ({ page }) => {
    const api = await openVehicle(page, owned);

    await expect(current(page).getByRole('heading')).toHaveText(
      'Chủ sở hữu hiện tại',
    );
    await expect(current(page).locator('.verified')).toHaveText('Đã xác minh');
    await expect(fieldOf(current(page), 'Loại chủ sở hữu')).toHaveText(
      'Tổ chức',
    );
    await expect(fieldOf(current(page), 'Mã tổ chức')).toHaveText(ORG);
    await expect(fieldOf(current(page), 'Hình thức')).toHaveText(
      'Chuyển nhượng',
    );
    await expect(fieldOf(current(page), 'Sở hữu từ ngày')).toHaveText(
      '1 thg 6, 2026',
    );

    // Newest first, as the API orders it.
    await expect(records(page)).toHaveCount(2);
    await expect(records(page).nth(0).locator('fp-ui-status-tag')).toHaveText(
      'Đã xác minh',
    );
    await expect(records(page).nth(1).locator('fp-ui-status-tag')).toHaveText(
      'Đã kết thúc',
    );
    await expect(fieldOf(history(page), 'Đến ngày')).toHaveText(
      '31 thg 5, 2026',
    );
    await expect(fieldOf(history(page), 'Mã người dùng')).toHaveText(user.id);
    expect(api.ownershipHistoryQueries).toEqual(['']);
    expect(api.ownershipCurrentRequests).toEqual([owned.id]);
  });

  test('an operator sees the current owner, and no history at all', async ({
    page,
  }) => {
    const api = await openVehicle(page, operated, (fake) => {
      fake.vehicleOwnerships[operated.id] = [
        aVehicleOwnership({ vehicleId: operated.id, status: 'VERIFIED' }),
      ];
    });

    await expect(current(page).locator('.verified')).toHaveText('Đã xác minh');
    // The history was asked for and refused (403): it is simply not there.
    await expect.poll(() => api.ownershipHistoryQueries.length).toBe(1);
    await expect(history(page)).toHaveCount(0);
    await expect(page.getByText('Lịch sử sở hữu')).toHaveCount(0);
    await expect(page.locator('fp-ui-error-state')).toHaveCount(0);
  });

  test('says when there is no verified owner', async ({ page }) => {
    await openVehicle(page, unverified);

    await expect(current(page)).toContainText(
      'Chưa có chủ sở hữu được xác minh.',
    );
    await expect(current(page).locator('fp-ui-error-state')).toHaveCount(0);
    // NOT_VERIFIED: the registration claim was cancelled.
    await expect(records(page)).toHaveCount(1);
    await expect(records(page).first().locator('fp-ui-status-tag')).toHaveText(
      'Đã hủy',
    );
  });

  test('says when there is no history', async ({ page }) => {
    await openVehicle(page, unverified, (api) => {
      api.vehicleOwnerships[unverified.id] = [];
    });

    await expect(history(page)).toContainText('Chưa có lịch sử sở hữu');
    await expect(history(page).locator('.pager')).toHaveCount(0);
  });

  test('pages the history on the server', async ({ page }) => {
    const api = await openVehicle(page, unverified, (fake) => {
      fake.vehicleOwnerships[unverified.id] = manyClaims(unverified.id, 45);
    });

    const pager = history(page).getByRole('navigation', {
      name: 'Phân trang lịch sử sở hữu',
    });
    await expect(pager).toContainText('Trang 1 / 3');
    await expect(records(page)).toHaveCount(20);
    await pager.getByRole('button', { name: 'Trang sau' }).click();
    await expect(pager).toContainText('Trang 2 / 3');
    await pager.getByRole('button', { name: 'Trang sau' }).click();
    await expect(pager).toContainText('Trang 3 / 3');
    await expect(records(page)).toHaveCount(5);
    await expect(
      pager.getByRole('button', { name: 'Trang sau' }),
    ).toHaveAttribute('aria-disabled', 'true');
    await pager.getByRole('button', { name: 'Trang trước' }).click();
    await expect(pager).toContainText('Trang 2 / 3');

    // Page 1 sends no parameters; the default page size is never sent.
    expect(api.ownershipHistoryQueries).toEqual([
      '',
      '?page=2',
      '?page=3',
      '?page=2',
    ]);
  });

  test('retries the history after a failure, once', async ({ page }) => {
    const api = await openVehicle(page, owned, (fake) => {
      fake.ownershipHistoryFailures.push({ status: 503 });
    });

    await expect(history(page)).toContainText('Không tải được lịch sử sở hữu');
    await expect(history(page)).toContainText('Mã tham chiếu: e2e');
    // The current owner loaded on its own.
    await expect(fieldOf(current(page), 'Mã tổ chức')).toHaveText(ORG);
    await history(page).getByRole('button', { name: 'Thử lại' }).click();
    await expect(records(page)).toHaveCount(2);
    expect(api.ownershipHistoryQueries).toHaveLength(2);
    expect(api.ownershipCurrentRequests).toHaveLength(1);
  });

  test('retries the current owner after a failure, once', async ({ page }) => {
    const api = await openVehicle(page, owned, (fake) => {
      fake.ownershipCurrentFailures.push({ status: 500 });
    });

    await expect(current(page)).toContainText(
      'Không tải được thông tin chủ sở hữu',
    );
    // The history loaded on its own.
    await expect(records(page)).toHaveCount(2);
    await current(page).getByRole('button', { name: 'Thử lại' }).click();
    await expect(fieldOf(current(page), 'Mã tổ chức')).toHaveText(ORG);
    expect(api.ownershipCurrentRequests).toHaveLength(2);
    expect(api.ownershipHistoryQueries).toHaveLength(1);
  });

  test('never shows the previous vehicle’s owner after moving to another', async ({
    page,
  }) => {
    await setUp(page, '/vehicles');
    // Hold the first vehicle's current owner until the page has moved on.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let seen: () => void = () => undefined;
    const requested = new Promise<void>((resolve) => (seen = resolve));
    let handled: () => void = () => undefined;
    const done = new Promise<void>((resolve) => (handled = resolve));
    await page.route(
      `**/api/vehicles/${owned.id}/ownerships/current`,
      async (route) => {
        seen();
        await held;
        // The app has cancelled it by now: answering may fail.
        await route.fallback().catch(() => undefined);
        handled();
      },
    );
    const open = (plate: string) =>
      page
        .getByRole('row')
        .filter({ hasText: plate })
        .getByRole('link')
        .first()
        .click();

    await open(owned.licensePlate);
    await expect(heading(page)).toHaveText(owned.licensePlate);
    await requested;
    await expect(current(page)).toContainText('Đang tải');

    // In-app: back to the list (browser Back), then another vehicle.
    await page.goBack();
    await open(unverified.licensePlate);
    await expect(heading(page)).toHaveText(unverified.licensePlate);
    await expect(current(page)).toContainText(
      'Chưa có chủ sở hữu được xác minh.',
    );
    release();
    await done;

    await expect(page.getByText(ORG)).toHaveCount(0);
    await expect(current(page)).toContainText(
      'Chưa có chủ sở hữu được xác minh.',
    );
    await expect(records(page)).toHaveCount(1);
  });

  test('reads the ownership again after decommissioning cancels a pending claim', async ({
    page,
  }) => {
    const api = await openVehicle(page, unverified, (fake) => {
      fake.vehicleDetails[unverified.id] = aVehicle({
        ...unverified,
        ownershipStatus: 'PENDING_VERIFICATION',
      });
      fake.vehicleOwnerships[unverified.id] = [
        aVehicleOwnership({ vehicleId: unverified.id, ownerUserId: user.id }),
      ];
    });
    await expect(records(page).first().locator('fp-ui-status-tag')).toHaveText(
      'Chờ xác minh',
    );

    await page
      .locator('button.status-action[data-target="DECOMMISSIONED"]')
      .click();
    await page.getByRole('alertdialog').locator('.confirm').click();
    await expect(page.locator('.status-notice')).toContainText(
      'Đã đổi trạng thái phương tiện',
    );

    await expect(records(page).first().locator('fp-ui-status-tag')).toHaveText(
      'Đã hủy',
    );
    await expect(current(page)).toContainText(
      'Chưa có chủ sở hữu được xác minh.',
    );
    expect(api.ownershipHistoryQueries).toEqual(['', '']);
  });

  test('keeps the list filters when going back from a vehicle', async ({
    page,
  }) => {
    await setUp(page, '/vehicles?status=ACTIVE');
    await page
      .getByRole('row')
      .filter({ hasText: owned.licensePlate })
      .getByRole('link')
      .first()
      .click();
    await expect(heading(page)).toHaveText(owned.licensePlate);
    await expect(records(page)).toHaveCount(2);

    await page.getByRole('link', { name: 'Về danh sách phương tiện' }).click();
    await expect(page).toHaveURL(/\/vehicles\?status=ACTIVE$/);
  });

  test('fits a phone screen, long ids included', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await openVehicle(page, owned);
    await expect(records(page)).toHaveCount(2);

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const box = await fieldOf(current(page), 'Mã tổ chức').boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(360);
  });

  test('never puts a token or owner name in what it reads', async ({
    page,
  }) => {
    const bodies: string[] = [];
    page.on('response', async (response) => {
      if (response.url().includes('/ownerships')) {
        bodies.push(await response.text());
      }
    });
    await openVehicle(page, owned);
    await expect(records(page)).toHaveCount(2);

    expect(bodies.length).toBeGreaterThanOrEqual(2);
    for (const body of bodies) {
      expect(body).not.toMatch(/token|fullName|ownerName/i);
    }
    expect(page.url()).not.toMatch(/token/i);
  });
});

/**
 * The fake API itself: the tests above rely on it answering like
 * OwnershipHandler.ListHistoryAsync and GetCurrentAsync. These call it
 * directly (from the page, so its route handler answers), with an access
 * token it issued.
 */
test.describe('fake API: vehicle ownership reads', () => {
  async function signedIn(
    page: Page,
    setup: (api: FakeApi) => void = () => undefined,
  ) {
    const api = await openVehicle(page, owned, setup);
    const token = api.issuedTokens.at(-2) ?? '';
    const read = (path: string, auth = `Bearer ${token}`) =>
      page.evaluate(
        async ({ path, auth }) => {
          const response = await fetch(path, {
            headers: { Authorization: auth },
          });
          const text = await response.text();
          const json = text ? JSON.parse(text) : null;
          return {
            status: response.status,
            errorCode: json?.errorCode ?? null,
            body: json,
          };
        },
        { path, auth },
      );
    return { api, read };
  }
  const historyOf = (id: string, query = '') =>
    `/api/vehicles/${id}/ownerships${query}`;
  const currentOf = (id: string) => `/api/vehicles/${id}/ownerships/current`;

  test('answers the history in ListHistoryAsync’s order; a queued failure hides none of it', async ({
    page,
  }) => {
    const unrelated = '0193a8c0-0000-7000-8000-00000000beef';
    const { api, read } = await signedIn(page);
    api.ownershipHistoryFailures.push({ status: 503 });

    expect((await read(historyOf('not-a-guid'))).status).toBe(404);
    expect((await read(historyOf(owned.id), 'Bearer unknown')).status).toBe(
      401,
    );
    // Paging comes before the vehicle is even loaded.
    for (const query of [
      '?page=0',
      '?page=100001',
      '?pageSize=0',
      '?pageSize=101',
    ]) {
      expect(await read(historyOf(unrelated, query))).toMatchObject({
        status: 400,
        errorCode: 'Paging.Invalid',
      });
    }
    expect(await read(historyOf(unrelated))).toMatchObject({
      status: 404,
      errorCode: 'Vehicle.NotFound',
    });
    // An operator: never the history, whatever its read permission.
    expect(await read(historyOf(operated.id))).toMatchObject({
      status: 403,
      errorCode: 'Vehicle.Forbidden',
    });
    // Only now the queued failure, then the records.
    expect((await read(historyOf(owned.id))).status).toBe(503);
    const answer = await read(historyOf(owned.id, '?pageSize=1&page=2'));
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({
      page: 2,
      pageSize: 1,
      totalCount: 2,
      totalPages: 2,
    });
    expect(answer.body.items.map((o: VehicleOwnership) => o.id)).toEqual([
      endedUser.id,
    ]);
  });

  test('refuses the history to a manager without VEHICLE.READ', async ({
    page,
  }) => {
    const { api, read } = await signedIn(page);
    api.vehiclePermissions[user.id] = { [unverified.id]: [] };

    expect(await read(historyOf(unverified.id))).toMatchObject({
      status: 403,
      errorCode: 'Vehicle.Forbidden',
    });
    expect(await read(currentOf(unverified.id))).toMatchObject({
      status: 403,
      errorCode: 'Vehicle.Forbidden',
    });
  });

  test('answers the current owner in GetCurrentAsync’s order', async ({
    page,
  }) => {
    const unrelated = '0193a8c0-0000-7000-8000-00000000beef';
    const { api, read } = await signedIn(page, (fake) => {
      fake.vehicleOwnerships[operated.id] = [
        aVehicleOwnership({ vehicleId: operated.id, status: 'VERIFIED' }),
      ];
    });
    api.ownershipCurrentFailures.push({ status: 500 });

    expect((await read(currentOf('not-a-guid'))).status).toBe(404);
    expect((await read(currentOf(owned.id), 'Bearer unknown')).status).toBe(
      401,
    );
    expect(await read(currentOf(unrelated))).toMatchObject({
      status: 404,
      errorCode: 'Vehicle.NotFound',
    });
    expect((await read(currentOf(owned.id))).status).toBe(500);
    // Manager and operator alike.
    expect((await read(currentOf(owned.id))).body.id).toBe(verifiedOrg.id);
    expect((await read(currentOf(operated.id))).status).toBe(200);
    expect(await read(currentOf(unverified.id))).toMatchObject({
      status: 404,
      errorCode: 'Ownership.NoVerifiedOwner',
    });
  });
});

test.describe('vehicle ownership claim', () => {
  const claimButton = (page: Page) =>
    page.getByRole('button', { name: 'Tạo yêu cầu xác nhận quyền sở hữu' });
  const dateInput = (page: Page) => page.getByLabel('Ngày bắt đầu sở hữu');
  const sendButton = (page: Page) =>
    page.getByRole('button', { name: 'Gửi yêu cầu' });
  const notice = (page: Page) => current(page).locator('.claim-notice');
  const ownershipField = (page: Page) =>
    fieldOf(page.locator('section[data-section="general"]'), 'Xác minh sở hữu');

  async function claim(page: Page, date: string) {
    await claimButton(page).click();
    await dateInput(page).fill(date);
    await sendButton(page).click();
  }

  test('a manager with OWNERSHIP.MANAGE files a claim; it shows as pending, never as the owner', async ({
    page,
  }) => {
    const api = await openVehicle(page, unverified);
    await expect(records(page)).toHaveCount(1);

    await claim(page, '2026-03-01');

    await expect(notice(page)).toContainText(
      'Đã tạo yêu cầu xác nhận quyền sở hữu.',
    );
    expect(api.ownershipClaimBodies).toEqual([
      { ownershipStartDate: '2026-03-01', supportingDocumentId: null },
    ]);
    // Read again from the API: the vehicle, the current owner, the history.
    await expect(ownershipField(page)).toHaveText('Chờ xác minh');
    await expect(records(page)).toHaveCount(2);
    await expect(
      records(page).filter({ hasText: 'Chờ xác minh' }),
    ).toContainText('1 thg 3, 2026');
    await expect(current(page)).toContainText(
      'Chưa có chủ sở hữu được xác minh.',
    );
    await expect(current(page).locator('.verified')).toHaveCount(0);
    await expect(claimButton(page)).toHaveCount(0);
    expect(api.ownershipHistoryQueries).toEqual(['', '']);
  });

  test('is not offered without OWNERSHIP.MANAGE, even to the managing party', async ({
    page,
  }) => {
    await openVehicle(page, unverified, (api) => {
      api.vehiclePermissions[user.id] = {
        [unverified.id]: ['VEHICLES.VEHICLE.READ', 'VEHICLES.VEHICLE.MANAGE'],
      };
    });
    await expect(records(page)).toHaveCount(1);
    await expect(current(page)).toContainText(
      'Chưa có chủ sở hữu được xác minh.',
    );
    await expect(claimButton(page)).toHaveCount(0);
  });

  test('is not offered while a claim is pending', async ({ page }) => {
    await openVehicle(page, unverified, (api) => {
      api.vehicleDetails[unverified.id] = aVehicle({
        ...unverified,
        ownershipStatus: 'PENDING_VERIFICATION',
      });
    });
    await expect(records(page).first().locator('fp-ui-status-tag')).toHaveText(
      'Chờ xác minh',
    );
    await expect(claimButton(page)).toHaveCount(0);
  });

  test('is not offered with a verified owner, who stays the owner', async ({
    page,
  }) => {
    await openVehicle(page, owned);
    await expect(current(page).locator('.verified')).toHaveText('Đã xác minh');
    await expect(fieldOf(current(page), 'Mã tổ chức')).toHaveText(ORG);
    await expect(claimButton(page)).toHaveCount(0);
  });

  test('cannot send a missing or future date', async ({ page }) => {
    const api = await openVehicle(page, unverified);
    await claimButton(page).click();

    await sendButton(page).click();
    await expect(current(page).locator('.field-error')).toHaveText(
      'Vui lòng chọn ngày bắt đầu sở hữu.',
    );
    await dateInput(page).fill('2099-01-01');
    await sendButton(page).click();
    await expect(current(page).locator('.field-error')).toHaveText(
      'Ngày bắt đầu sở hữu không được ở tương lai (theo giờ UTC).',
    );
    await expect(dateInput(page)).toHaveAttribute('aria-invalid', 'true');
    expect(api.ownershipClaimBodies).toEqual([]);
  });

  test('shows the API’s refusal and reads the ownership again', async ({
    page,
  }) => {
    const api = await openVehicle(page, unverified, (fake) => {
      fake.ownershipClaimFailures.push({
        status: 422,
        errorCode: 'Ownership.ClaimPending',
      });
    });
    await claim(page, '2026-03-01');

    await expect(notice(page)).toContainText(
      'Phương tiện đã có một yêu cầu xác nhận quyền sở hữu đang chờ xác minh.',
    );
    await expect(notice(page)).toContainText('e2e');
    await expect.poll(() => api.ownershipHistoryQueries.length).toBe(2);
    await expect(records(page)).toHaveCount(1);
    expect(api.ownershipClaimBodies).toHaveLength(1);
  });

  test('never resends when the outcome is unknown; the reads tell what happened', async ({
    page,
  }) => {
    const api = await openVehicle(page, unverified, (fake) => {
      // Created, but the answer is lost.
      fake.ownershipClaimFailures.push({ status: 503, applied: true });
    });
    await claim(page, '2026-03-01');

    await expect(notice(page)).toContainText('Yêu cầu có thể đã được tạo.');
    await expect(records(page).filter({ hasText: 'Chờ xác minh' })).toHaveCount(
      1,
    );
    await expect(ownershipField(page)).toHaveText('Chờ xác minh');
    await expect(claimButton(page)).toHaveCount(0);
    expect(api.ownershipClaimBodies).toHaveLength(1);
  });

  test('keeps an unknown outcome until the user reloads the ownership, then follows the answers', async ({
    page,
  }) => {
    const api = await openVehicle(page, unverified, (fake) => {
      // Refused after the checks, nothing created, but the answer says
      // nothing about it.
      fake.ownershipClaimFailures.push({ status: 503 });
    });
    await claim(page, '2026-03-01');

    await expect(notice(page)).toContainText('Chưa xác nhận được kết quả');
    // The automatic reload found no claim: still not proof.
    await expect.poll(() => api.ownershipHistoryQueries.length).toBe(2);
    await expect(records(page)).toHaveCount(1);
    await expect(claimButton(page)).toHaveCount(0);

    await notice(page)
      .getByRole('button', { name: 'Tải lại thông tin sở hữu' })
      .click();
    await expect(notice(page)).toHaveCount(0);
    await expect(claimButton(page)).toBeVisible();
    expect(api.ownershipHistoryQueries).toEqual(['', '', '']);
    expect(api.ownershipClaimBodies).toHaveLength(1);
  });

  test('fits a phone screen, form open', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const api = await openVehicle(page, unverified);
    await claimButton(page).click();
    await dateInput(page).fill('2026-03-01');

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    for (const control of [dateInput(page), sendButton(page)]) {
      const box = await control.boundingBox();
      expect(box && box.x + box.width).toBeLessThanOrEqual(360);
    }
    await sendButton(page).click();
    await expect(notice(page)).toContainText(
      'Đã tạo yêu cầu xác nhận quyền sở hữu.',
    );
    expect(api.ownershipClaimBodies).toHaveLength(1);
  });
});

/** The fake API's claim handler, called directly (see the reads above). */
test.describe('fake API: ownership claims', () => {
  async function signedIn(
    page: Page,
    setup: (api: FakeApi) => void = () => undefined,
  ) {
    const api = await openVehicle(page, owned, setup);
    const token = api.issuedTokens.at(-2) ?? '';
    const post = (id: string, body: unknown, auth = `Bearer ${token}`) =>
      page.evaluate(
        async ({ path, body, auth }) => {
          const response = await fetch(path, {
            method: 'POST',
            headers: {
              Authorization: auth,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
          });
          const text = await response.text();
          const json = text ? JSON.parse(text) : null;
          return {
            status: response.status,
            errorCode: json?.errorCode ?? null,
            body: json,
          };
        },
        { path: `/api/vehicles/${id}/ownerships`, body, auth },
      );
    return { api, post };
  }
  const valid = { ownershipStartDate: '2026-03-01' };

  test('checks in ClaimAsync’s order and creates a pending claim once', async ({
    page,
  }) => {
    const unrelated = '0193a8c0-0000-7000-8000-00000000beef';
    const { api, post } = await signedIn(page);

    expect((await post('not-a-guid', valid)).status).toBe(404);
    expect((await post(unverified.id, valid, 'Bearer unknown')).status).toBe(
      401,
    );
    // Model binding before the vehicle is loaded.
    expect((await post(unrelated, {})).body.errors).toHaveProperty(
      'OwnershipStartDate',
    );
    expect(
      (await post(unrelated, { ownershipStartDate: '2026-02-30' })).body.errors,
    ).toHaveProperty(['$.ownershipStartDate']);
    expect(await post(unrelated, valid)).toMatchObject({
      status: 404,
      errorCode: 'Vehicle.NotFound',
    });
    expect(await post(operated.id, valid)).toMatchObject({
      status: 403,
      errorCode: 'Vehicle.Forbidden',
    });
    expect(await post(owned.id, valid)).toMatchObject({
      status: 422,
      errorCode: 'Ownership.AlreadyVerified',
    });
    expect(
      await post(unverified.id, {
        ...valid,
        supportingDocumentId: '0193a8c0-0000-7000-8000-0000000000d1',
      }),
    ).toMatchObject({ status: 400, errorCode: 'Document.NotUsable' });
    expect(
      await post(unverified.id, { ownershipStartDate: '2099-01-01' }),
    ).toMatchObject({ status: 422, errorCode: 'Ownership.StartInFuture' });

    const created = await post(unverified.id, {
      ...valid,
      supportingDocumentId: null,
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      vehicleId: unverified.id,
      claimType: 'REGISTRATION',
      status: 'PENDING_VERIFICATION',
      ownershipStartDate: '2026-03-01',
      requestedByUserId: user.id,
      verifiedAt: null,
    });
    expect(await post(unverified.id, valid)).toMatchObject({
      status: 422,
      errorCode: 'Ownership.ClaimPending',
    });
    expect(api.vehicleDetails[unverified.id].ownershipStatus).toBe(
      'PENDING_VERIFICATION',
    );
  });

  test('refuses an inactive managing party, a manager without OWNERSHIP.MANAGE and a decommissioned vehicle', async ({
    page,
  }) => {
    const { api, post } = await signedIn(page);
    api.vehiclePermissions[user.id] = {
      [unverified.id]: ['VEHICLES.VEHICLE.READ', 'VEHICLES.VEHICLE.MANAGE'],
    };
    expect(await post(unverified.id, valid)).toMatchObject({
      status: 403,
      errorCode: 'Vehicle.Forbidden',
    });
    delete api.vehiclePermissions[user.id];

    api.inactiveManagerVehicles.push(unverified.id);
    expect(await post(unverified.id, valid)).toMatchObject({
      status: 422,
      errorCode: 'Vehicle.PartyNotActive',
    });
    api.inactiveManagerVehicles.length = 0;

    api.vehicleDetails[unverified.id] = aVehicle({
      ...unverified,
      status: 'DECOMMISSIONED',
      ownershipStatus: 'NOT_VERIFIED',
    });
    expect(await post(unverified.id, valid)).toMatchObject({
      status: 422,
      errorCode: 'Vehicle.Decommissioned',
    });
    expect(api.ownershipClaimBodies).toHaveLength(3);
  });

  test('accepts a new claim after a rejected one', async ({ page }) => {
    const { post } = await signedIn(page, (api) => {
      api.vehicleOwnerships[unverified.id] = [
        aVehicleOwnership({
          vehicleId: unverified.id,
          ownerUserId: user.id,
          status: 'REJECTED',
          rejectionReason: 'Thiếu giấy tờ.',
        }),
      ];
    });
    expect((await post(unverified.id, valid)).status).toBe(201);
  });
});

/** A pending REGISTRATION claim of `unverified` (as registration files it). */
const pendingRegistration = aVehicleOwnership({
  id: '0193a8c0-0000-7000-8000-0000000ec001',
  vehicleId: unverified.id,
  ownerUserId: user.id,
  claimType: 'REGISTRATION',
  ownershipStartDate: '2026-03-01',
  status: 'PENDING_VERIFICATION',
  createdAt: '2026-03-01T03:00:00+00:00',
});
/** A pending TRANSFER of `owned` from its verified owner to another user. */
const pendingTransfer = aVehicleOwnership({
  id: '0193a8c0-0000-7000-8000-0000000eb003',
  vehicleId: owned.id,
  ownerUserId: '0193a8c0-0000-7000-8000-0000000000a9',
  claimType: 'TRANSFER',
  ownershipStartDate: '2026-09-01',
  status: 'PENDING_VERIFICATION',
  createdAt: '2026-09-01T03:00:00+00:00',
});

/** `unverified` with its registration claim pending. */
function withPendingRegistration(api: FakeApi) {
  api.vehicleDetails[unverified.id] = aVehicle({
    ...unverified,
    ownershipStatus: 'PENDING_VERIFICATION',
  });
  api.vehicleOwnerships[unverified.id] = [{ ...pendingRegistration }];
}

/** `owned` with a transfer pending besides its verified owner. */
function withPendingTransfer(api: FakeApi) {
  api.vehicleOwnerships[owned.id] = [
    endedUser,
    verifiedOrg,
    { ...pendingTransfer },
  ];
}

test.describe('vehicle ownership withdrawal', () => {
  const recordOf = (page: Page, id: string) =>
    history(page).locator(`.record[data-ownership-id="${id}"]`);
  const withdrawButtons = (page: Page) =>
    history(page).getByRole('button', { name: /^Thu hồi yêu cầu/ });
  const dialog = (page: Page) => page.getByRole('alertdialog');
  const notice = (page: Page) => current(page).locator('.claim-notice');
  const ownershipField = (page: Page) =>
    fieldOf(page.locator('section[data-section="general"]'), 'Xác minh sở hữu');
  const claimButton = (page: Page) =>
    page.getByRole('button', { name: 'Tạo yêu cầu xác nhận quyền sở hữu' });

  async function withdraw(page: Page, id: string) {
    await recordOf(page, id).getByRole('button').click();
    await dialog(page).getByRole('button', { name: 'Thu hồi' }).click();
  }

  test('withdraws a pending registration claim: kept in the history, cancelled, and a new claim offered', async ({
    page,
  }) => {
    const api = await openVehicle(page, unverified, withPendingRegistration);
    await expect(ownershipField(page)).toHaveText('Chờ xác minh');
    await expect(withdrawButtons(page)).toHaveCount(1);
    await expect(claimButton(page)).toHaveCount(0);

    await recordOf(page, pendingRegistration.id).getByRole('button').click();
    await expect(dialog(page)).toContainText('Thu hồi yêu cầu sở hữu?');
    await expect(dialog(page)).toContainText(
      `Yêu cầu đăng ký xe từ ngày 1 thg 3, 2026 (mã ${pendingRegistration.id})`,
    );
    await dialog(page).getByRole('button', { name: 'Thu hồi' }).click();

    await expect(notice(page)).toContainText('Đã thu hồi yêu cầu.');
    await expect(dialog(page)).toHaveCount(0);
    expect(api.ownershipWithdrawRequests).toEqual([
      `/api/vehicles/${unverified.id}/ownerships/${pendingRegistration.id}/withdraw`,
    ]);
    // Read again from the API: the vehicle, the current owner, the history.
    await expect(ownershipField(page)).toHaveText('Chưa xác minh');
    await expect(records(page)).toHaveCount(1);
    await expect(recordOf(page, pendingRegistration.id)).toHaveAttribute(
      'data-status',
      'CANCELLED',
    );
    await expect(
      recordOf(page, pendingRegistration.id).locator('fp-ui-status-tag'),
    ).toHaveText('Đã hủy');
    await expect(withdrawButtons(page)).toHaveCount(0);
    await expect(claimButton(page)).toBeVisible();
    expect(api.ownershipHistoryQueries).toEqual(['', '']);
  });

  test('withdraws a pending transfer; the verified owner stays the owner', async ({
    page,
  }) => {
    const api = await openVehicle(page, owned, withPendingTransfer);
    await expect(withdrawButtons(page)).toHaveCount(1);
    await expect(withdrawButtons(page)).toHaveAccessibleName(
      'Thu hồi yêu cầu chuyển nhượng từ ngày 1 thg 9, 2026',
    );

    await withdraw(page, pendingTransfer.id);

    await expect(notice(page)).toContainText('Đã thu hồi yêu cầu.');
    await expect(recordOf(page, pendingTransfer.id)).toHaveAttribute(
      'data-status',
      'CANCELLED',
    );
    await expect(records(page)).toHaveCount(3);
    await expect(current(page).locator('.verified')).toHaveText('Đã xác minh');
    await expect(fieldOf(current(page), 'Mã tổ chức')).toHaveText(ORG);
    await expect(ownershipField(page)).toHaveText('Đã xác minh');
    expect(api.ownershipWithdrawRequests).toHaveLength(1);
  });

  test('sends nothing when the confirmation is cancelled', async ({ page }) => {
    const api = await openVehicle(page, unverified, withPendingRegistration);
    await recordOf(page, pendingRegistration.id).getByRole('button').click();
    await dialog(page).getByRole('button', { name: 'Hủy' }).click();

    await expect(dialog(page)).toHaveCount(0);
    await expect(recordOf(page, pendingRegistration.id)).toHaveAttribute(
      'data-status',
      'PENDING_VERIFICATION',
    );
    await expect(withdrawButtons(page)).toHaveCount(1);
    expect(api.ownershipWithdrawRequests).toEqual([]);
  });

  test('is not offered without OWNERSHIP.MANAGE, even to the managing party', async ({
    page,
  }) => {
    await openVehicle(page, unverified, (api) => {
      withPendingRegistration(api);
      api.vehiclePermissions[user.id] = {
        [unverified.id]: ['VEHICLES.VEHICLE.READ', 'VEHICLES.VEHICLE.MANAGE'],
      };
    });
    await expect(recordOf(page, pendingRegistration.id)).toBeVisible();
    await expect(withdrawButtons(page)).toHaveCount(0);
  });

  test('is not offered on records that are not pending', async ({ page }) => {
    await openVehicle(page, owned);
    await expect(records(page)).toHaveCount(2);
    await expect(withdrawButtons(page)).toHaveCount(0);
  });

  test('shows the API’s refusal and reads the ownership again', async ({
    page,
  }) => {
    const api = await openVehicle(page, unverified, (fake) => {
      withPendingRegistration(fake);
      fake.ownershipWithdrawFailures.push({
        status: 422,
        errorCode: 'Ownership.NotPending',
      });
    });
    await withdraw(page, pendingRegistration.id);

    await expect(notice(page)).toContainText(
      'Yêu cầu này không còn chờ xác minh nên không thể thu hồi.',
    );
    await expect.poll(() => api.ownershipHistoryQueries.length).toBe(2);
    await expect(recordOf(page, pendingRegistration.id)).toHaveAttribute(
      'data-status',
      'PENDING_VERIFICATION',
    );
    expect(api.ownershipWithdrawRequests).toHaveLength(1);
  });

  test('never resends when the outcome is unknown; reloading on request tells what happened', async ({
    page,
  }) => {
    const api = await openVehicle(page, unverified, (fake) => {
      withPendingRegistration(fake);
      // Withdrawn, but the answer is lost.
      fake.ownershipWithdrawFailures.push({ status: 503, applied: true });
    });
    await withdraw(page, pendingRegistration.id);

    await expect(notice(page)).toContainText('Yêu cầu có thể đã được thu hồi.');
    // The automatic reload shows it cancelled: still no change offered until
    // the user asks to reload.
    await expect.poll(() => api.ownershipHistoryQueries.length).toBe(2);
    await expect(recordOf(page, pendingRegistration.id)).toHaveAttribute(
      'data-status',
      'CANCELLED',
    );
    await expect(claimButton(page)).toHaveCount(0);
    await expect(withdrawButtons(page)).toHaveCount(0);

    await notice(page)
      .getByRole('button', { name: 'Tải lại thông tin sở hữu' })
      .click();
    await expect(notice(page)).toHaveCount(0);
    await expect(claimButton(page)).toBeVisible();
    expect(api.ownershipHistoryQueries).toEqual(['', '', '']);
    expect(api.ownershipWithdrawRequests).toHaveLength(1);
  });

  test('fits a phone screen, confirmation open', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const api = await openVehicle(page, unverified, withPendingRegistration);
    const button = recordOf(page, pendingRegistration.id).getByRole('button');
    const box = await button.boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(360);
    await button.click();

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    for (const name of ['Hủy', 'Thu hồi']) {
      const control = dialog(page).getByRole('button', { name });
      const controlBox = await control.boundingBox();
      expect(controlBox && controlBox.x + controlBox.width).toBeLessThanOrEqual(
        360,
      );
    }
    await dialog(page).getByRole('button', { name: 'Thu hồi' }).click();
    await expect(notice(page)).toContainText('Đã thu hồi yêu cầu.');
    expect(api.ownershipWithdrawRequests).toHaveLength(1);
  });
});

/** The fake API's withdrawal handler, called directly. */
test.describe('fake API: ownership withdrawals', () => {
  async function signedIn(
    page: Page,
    setup: (api: FakeApi) => void = () => undefined,
  ) {
    const api = await openVehicle(page, owned, setup);
    const token = api.issuedTokens.at(-2) ?? '';
    const withdraw = (
      vehicleId: string,
      ownershipId: string,
      auth = `Bearer ${token}`,
    ) =>
      page.evaluate(
        async ({ path, auth }) => {
          const response = await fetch(path, {
            method: 'POST',
            headers: { Authorization: auth },
          });
          const text = await response.text();
          const json = text ? JSON.parse(text) : null;
          return {
            status: response.status,
            errorCode: json?.errorCode ?? null,
            body: json,
          };
        },
        {
          path: `/api/vehicles/${vehicleId}/ownerships/${ownershipId}/withdraw`,
          auth,
        },
      );
    return { api, withdraw };
  }

  test('checks in WithdrawAsync’s order and cancels the record once, keeping it', async ({
    page,
  }) => {
    const unrelated = '0193a8c0-0000-7000-8000-00000000beef';
    const { api, withdraw } = await signedIn(page, withPendingRegistration);
    const record = pendingRegistration.id;

    expect((await withdraw('not-a-guid', record)).status).toBe(404);
    expect((await withdraw(unverified.id, 'not-a-guid')).status).toBe(404);
    expect(
      (await withdraw(unverified.id, record, 'Bearer unknown')).status,
    ).toBe(401);
    expect(await withdraw(unrelated, record)).toMatchObject({
      status: 404,
      errorCode: 'Vehicle.NotFound',
    });
    expect(await withdraw(operated.id, record)).toMatchObject({
      status: 403,
      errorCode: 'Vehicle.Forbidden',
    });
    expect(await withdraw(unverified.id, unrelated)).toMatchObject({
      status: 404,
      errorCode: 'Ownership.NotFound',
    });
    // Another vehicle's record is not this vehicle's.
    expect(await withdraw(owned.id, record)).toMatchObject({
      status: 404,
      errorCode: 'Ownership.NotFound',
    });
    expect(await withdraw(owned.id, verifiedOrg.id)).toMatchObject({
      status: 422,
      errorCode: 'Ownership.NotPending',
    });

    const withdrawn = await withdraw(unverified.id, record);
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body).toMatchObject({
      id: record,
      vehicleId: unverified.id,
      claimType: 'REGISTRATION',
      status: 'CANCELLED',
      ownershipStartDate: '2026-03-01',
    });
    expect(await withdraw(unverified.id, record)).toMatchObject({
      status: 422,
      errorCode: 'Ownership.NotPending',
    });
    expect(api.vehicleOwnerships[unverified.id]).toHaveLength(1);
    expect(api.vehicleDetails[unverified.id].ownershipStatus).toBe(
      'NOT_VERIFIED',
    );
  });

  test('withdraws a pending transfer; the vehicle stays VERIFIED', async ({
    page,
  }) => {
    const { api, withdraw } = await signedIn(page, withPendingTransfer);
    expect(await withdraw(owned.id, pendingTransfer.id)).toMatchObject({
      status: 200,
      body: { claimType: 'TRANSFER', status: 'CANCELLED' },
    });
    expect(api.vehicleDetails[owned.id].ownershipStatus).toBe('VERIFIED');
  });

  test('refuses a manager without OWNERSHIP.MANAGE, an inactive managing party and a decommissioned vehicle', async ({
    page,
  }) => {
    const { api, withdraw } = await signedIn(page, withPendingRegistration);
    const record = pendingRegistration.id;
    api.vehiclePermissions[user.id] = {
      [unverified.id]: ['VEHICLES.VEHICLE.READ', 'VEHICLES.VEHICLE.MANAGE'],
    };
    expect(await withdraw(unverified.id, record)).toMatchObject({
      status: 403,
      errorCode: 'Vehicle.Forbidden',
    });
    delete api.vehiclePermissions[user.id];

    api.inactiveManagerVehicles.push(unverified.id);
    expect(await withdraw(unverified.id, record)).toMatchObject({
      status: 422,
      errorCode: 'Vehicle.PartyNotActive',
    });
    api.inactiveManagerVehicles.length = 0;

    api.vehicleDetails[unverified.id] = aVehicle({
      ...unverified,
      status: 'DECOMMISSIONED',
      ownershipStatus: 'PENDING_VERIFICATION',
    });
    expect(await withdraw(unverified.id, record)).toMatchObject({
      status: 422,
      errorCode: 'Vehicle.Decommissioned',
    });
    expect(api.ownershipWithdrawRequests).toHaveLength(3);
  });

  test('lets any manager with OWNERSHIP.MANAGE withdraw, then accepts a new claim', async ({
    page,
  }) => {
    const { api, withdraw } = await signedIn(page, (api) => {
      withPendingRegistration(api);
      // Filed by someone else of the managing party.
      api.vehicleOwnerships[unverified.id] = [
        {
          ...pendingRegistration,
          requestedByUserId: '0193a8c0-0000-7000-8000-0000000000a8',
        },
      ];
    });
    expect((await withdraw(unverified.id, pendingRegistration.id)).status).toBe(
      200,
    );
    const claimed = await page.evaluate(
      async ({ path, auth }) =>
        (
          await fetch(path, {
            method: 'POST',
            headers: {
              Authorization: auth,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ownershipStartDate: '2026-04-01' }),
          })
        ).status,
      {
        path: `/api/vehicles/${unverified.id}/ownerships`,
        auth: `Bearer ${api.issuedTokens.at(-2) ?? ''}`,
      },
    );
    expect(claimed).toBe(201);
    expect(api.vehicleOwnerships[unverified.id].map((o) => o.status)).toEqual([
      'CANCELLED',
      'PENDING_VERIFICATION',
    ]);
  });
});
