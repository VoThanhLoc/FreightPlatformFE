import { expect, test, type Page } from '@playwright/test';
import type { VehicleSummary } from '@freight-platform/models';
import {
  anOrganization,
  aUser,
  aVehicleSummary,
} from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const user = aUser();

const truck = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000c001',
  vehicleCode: 'VH-0000000000C1',
  licensePlate: '51C12345',
  status: 'ACTIVE',
  relation: 'MANAGER',
});
const parked = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000c002',
  vehicleCode: 'VH-0000000000C2',
  licensePlate: '51C22222',
  status: 'INACTIVE',
  relation: 'MANAGER',
});
const operated = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000c003',
  vehicleCode: 'VH-0000000000C3',
  licensePlate: '60H99999',
  status: 'ACTIVE',
  relation: 'OPERATOR',
});
const retired = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000c004',
  vehicleCode: 'VH-0000000000C4',
  licensePlate: '29A00001',
  status: 'DECOMMISSIONED',
  relation: 'MANAGER',
});

/** VEHICLE.MANAGE without OWNERSHIP.MANAGE (the MANAGER role). */
const MANAGE_ONLY = [
  'VEHICLES.VEHICLE.READ',
  'VEHICLES.VEHICLE.MANAGE',
  'VEHICLES.DOCUMENT.READ',
  'VEHICLES.AGREEMENT.READ',
];
const READ_ONLY = [
  'VEHICLES.VEHICLE.READ',
  'VEHICLES.DOCUMENT.READ',
  'VEHICLES.AGREEMENT.READ',
];

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const statusActions = (page: Page) => page.locator('button.status-action');
const action = (page: Page, target: string) =>
  page.locator(`button.status-action[data-target="${target}"]`);
const dialog = (page: Page) => page.getByRole('alertdialog');
const statusField = (page: Page) =>
  page
    .locator('section[data-section="general"] .field')
    .filter({ has: page.getByText('Trạng thái', { exact: true }) })
    .locator('dd');
const notice = (page: Page) => page.locator('.status-notice');

async function setUp(
  page: Page,
  url: string,
  setup: (api: FakeApi) => void = () => undefined,
  vehicles: VehicleSummary[] = [truck, parked, operated, retired],
) {
  const api = new FakeApi(user, [anOrganization()]);
  api.vehiclesByUser[user.id] = vehicles.map((v) => ({ ...v }));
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

/** Opens the dialog of the action and confirms; resolves with the answer. */
async function confirmChange(page: Page, target: string) {
  await action(page, target).click();
  await expect(dialog(page)).toBeVisible();
  const answer = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/status'),
  );
  await dialog(page).locator('button.confirm').click();
  return answer;
}

test.describe('vehicle status changes', () => {
  test('a manager deactivates a vehicle: confirmed, sent once, read again, list kept', async ({
    page,
  }) => {
    const api = await setUp(page, '/vehicles?status=ACTIVE');
    await page
      .getByRole('row')
      .filter({ hasText: '51C12345' })
      .getByRole('link', { name: 'Xem xe 51C12345' })
      .click();
    await expect(heading(page)).toHaveText('51C12345');
    await expect(statusField(page)).toHaveText('Đang hoạt động');
    await expect(statusActions(page)).toHaveText([
      'Ngừng hoạt động',
      'Thanh lý phương tiện',
    ]);

    await action(page, 'INACTIVE').click();
    await expect(dialog(page)).toContainText(
      'Trạng thái hiện tại: Đang hoạt động. Trạng thái mới: Ngừng hoạt động.',
    );
    const reads = api.vehicleDetailRequests.length;
    const answer = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/status'),
    );
    const reloaded = page.waitForResponse(
      (r) =>
        r.request().method() === 'GET' &&
        r.url().endsWith(`/api/vehicles/${truck.id}`),
    );
    await dialog(page).locator('button.confirm').click();
    expect((await answer).status()).toBe(200);
    expect((await reloaded).status()).toBe(200);

    await expect(dialog(page)).toHaveCount(0);
    await expect(notice(page)).toContainText('Đã đổi trạng thái phương tiện');
    await expect(statusField(page)).toHaveText('Ngừng hoạt động');
    await expect(statusActions(page)).toHaveText([
      'Kích hoạt lại',
      'Thanh lý phương tiện',
    ]);
    expect(api.vehicleStatusBodies).toEqual([{ status: 'INACTIVE' }]);
    expect(api.vehicleDetailRequests.length).toBe(reads + 1);

    // Back to the list it came from, filters kept: the truck is no longer active.
    await page.getByRole('link', { name: 'Về danh sách phương tiện' }).click();
    await expect(page).toHaveURL(/\/vehicles\?status=ACTIVE$/);
    await expect(
      page.getByRole('row').filter({ hasText: '51C12345' }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('row').filter({ hasText: '60H99999' }),
    ).toHaveCount(1);
  });

  test('reactivates an inactive vehicle', async ({ page }) => {
    const api = await openVehicle(page, parked);
    await expect(statusActions(page)).toHaveText([
      'Kích hoạt lại',
      'Thanh lý phương tiện',
    ]);
    expect((await confirmChange(page, 'ACTIVE')).status()).toBe(200);

    await expect(statusField(page)).toHaveText('Đang hoạt động');
    await expect(statusActions(page)).toHaveText([
      'Ngừng hoạt động',
      'Thanh lý phương tiện',
    ]);
    expect(api.vehicleStatusBodies).toEqual([{ status: 'ACTIVE' }]);
  });

  test('decommissions after a warning that it is final; nothing is offered after', async ({
    page,
  }) => {
    const api = await openVehicle(page, truck);
    await action(page, 'DECOMMISSIONED').click();
    await expect(dialog(page)).toContainText('Thanh lý phương tiện?');
    await expect(dialog(page)).toContainText('vĩnh viễn và không thể hoàn tác');
    await expect(dialog(page)).toContainText('Trạng thái mới: Đã thanh lý.');
    const answer = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/status'),
    );
    await dialog(page)
      .getByRole('button', { name: 'Thanh lý vĩnh viễn' })
      .click();
    expect((await answer).status()).toBe(200);

    await expect(statusField(page)).toHaveText('Đã thanh lý');
    await expect(statusActions(page)).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Chỉnh sửa' })).toHaveCount(0);
    expect(api.vehicleStatusBodies).toEqual([{ status: 'DECOMMISSIONED' }]);
  });

  test('cancelling the confirmation sends nothing', async ({ page }) => {
    const api = await openVehicle(page, truck);
    await action(page, 'DECOMMISSIONED').click();
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole('button', { name: 'Hủy' }).click();
    await expect(dialog(page)).toHaveCount(0);

    await action(page, 'INACTIVE').click();
    // Focus moves into the dialog, Cancel first (Enter never confirms by
    // accident); Escape cancels.
    await expect(
      dialog(page).getByRole('button', { name: 'Hủy' }),
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);

    await expect(statusField(page)).toHaveText('Đang hoạt động');
    expect(api.vehicleStatusBodies).toEqual([]);
  });

  test('offers only what the vehicle’s permissions allow, never from the relation', async ({
    page,
  }) => {
    await openVehicle(page, truck, (api) => {
      api.vehiclePermissions[user.id] = {
        [truck.id]: MANAGE_ONLY,
        [parked.id]: READ_ONLY,
      };
    });
    // VEHICLE.MANAGE only: no decommissioning, and never the current status.
    await expect(statusActions(page)).toHaveText(['Ngừng hoạt động']);
    await expect(action(page, 'ACTIVE')).toHaveCount(0);

    // A MANAGER relation with read permissions only: nothing.
    await page.goto(`/vehicles/${parked.id}`);
    await expect(heading(page)).toHaveText('51C22222');
    await expect(statusActions(page)).toHaveCount(0);

    // An operator: nothing.
    await page.goto(`/vehicles/${operated.id}`);
    await expect(heading(page)).toHaveText('60H99999');
    await expect(statusActions(page)).toHaveCount(0);
  });

  test('a decommissioned vehicle offers no status change', async ({ page }) => {
    await openVehicle(page, retired);
    await expect(statusField(page)).toHaveText('Đã thanh lý');
    await expect(statusActions(page)).toHaveCount(0);
  });

  test('explains a 422 when the managing party is not active, and reads the vehicle again', async ({
    page,
  }) => {
    const api = await openVehicle(page, truck, (a) => {
      a.inactiveManagerVehicles.push(truck.id);
    });
    expect((await confirmChange(page, 'INACTIVE')).status()).toBe(422);

    await expect(dialog(page)).toHaveCount(0);
    await expect(notice(page)).toContainText(
      'Bên quản lý phương tiện hiện không hoạt động',
    );
    await expect(statusField(page)).toHaveText('Đang hoạt động');
    expect(api.vehicleStatusBodies).toHaveLength(1);
  });

  test('handles the API refusing (403) although the action was offered', async ({
    page,
  }) => {
    const api = await openVehicle(page, truck);
    // The permissions changed on the server since the page was read.
    api.vehiclePermissions[user.id] = { [truck.id]: READ_ONLY };
    expect((await confirmChange(page, 'DECOMMISSIONED')).status()).toBe(403);

    await expect(notice(page)).toContainText(
      'Bạn không có quyền đổi trạng thái phương tiện này',
    );
    // Read again: the refreshed permissions offer nothing.
    await expect(statusActions(page)).toHaveCount(0);
    await expect(statusField(page)).toHaveText('Đang hoạt động');
    expect(api.vehicleStatusBodies).toHaveLength(1);
  });

  test('explains a 409 and reads the vehicle again', async ({ page }) => {
    const api = await openVehicle(page, truck, (a) => {
      a.vehicleStatusFailures.push({
        status: 409,
        errorCode: 'Vehicle.ConcurrentModification',
      });
    });
    expect((await confirmChange(page, 'INACTIVE')).status()).toBe(409);

    await expect(notice(page)).toContainText('vừa được thay đổi');
    await expect(statusField(page)).toHaveText('Đang hoạt động');
    await expect(statusActions(page)).toHaveCount(2);
    expect(api.vehicleStatusBodies).toHaveLength(1);
  });

  test('never resends a change whose outcome is unknown; a reload shows what happened', async ({
    page,
  }) => {
    const api = await openVehicle(page, truck, (a) => {
      // Applied on the server, but the answer is a 503.
      a.vehicleStatusFailures.push({ status: 503, applied: true });
    });
    expect((await confirmChange(page, 'INACTIVE')).status()).toBe(503);

    await expect(notice(page)).toContainText(
      'Thao tác có thể đã được thực hiện',
    );
    await expect(statusActions(page)).toHaveCount(0);
    await expect(dialog(page)).toHaveCount(0);
    expect(api.vehicleStatusBodies).toHaveLength(1);

    await notice(page)
      .getByRole('button', { name: 'Tải lại thông tin phương tiện' })
      .click();
    await expect(statusField(page)).toHaveText('Ngừng hoạt động');
    await expect(notice(page)).toHaveCount(0);
    await expect(statusActions(page)).toHaveText([
      'Kích hoạt lại',
      'Thanh lý phương tiện',
    ]);
    expect(api.vehicleStatusBodies).toHaveLength(1);
  });

  test('keeps the actions usable on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVehicle(page, truck);
    await expect(action(page, 'INACTIVE')).toBeVisible();
    await expect(action(page, 'DECOMMISSIONED')).toBeVisible();
    await action(page, 'DECOMMISSIONED').click();
    await expect(dialog(page)).toBeVisible();
    const box = await dialog(page).boundingBox();
    expect(box?.width ?? 0).toBeLessThanOrEqual(390);
    await dialog(page).getByRole('button', { name: 'Hủy' }).click();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });
});

/**
 * The fake API itself: the tests above rely on it answering like
 * VehicleCommandsHandler.ChangeStatusAsync. These call it directly (from the
 * page, so its route handler answers), with an access token it issued.
 */
test.describe('fake API: vehicle status changes', () => {
  async function signedIn(
    page: Page,
    setup: (api: FakeApi) => void = () => undefined,
  ) {
    const api = await openVehicle(page, truck, setup);
    const token = api.issuedTokens.at(-2) ?? '';
    const send = (id: string, body: unknown, auth = `Bearer ${token}`) =>
      page.evaluate(
        async ({ id, body, auth }) => {
          const response = await fetch(`/api/vehicles/${id}/status`, {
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
            errors: json?.errors ? Object.keys(json.errors) : null,
            vehicleStatus:
              json && !json.errorCode && !json.errors ? json.status : null,
          };
        },
        { id, body, auth },
      );
    return { api, send };
  }

  test('answers in ChangeStatusAsync’s order; a queued failure hides none of it', async ({
    page,
  }) => {
    const unrelated = '0193a8c0-0000-7000-8000-00000000beef';
    const { api, send } = await signedIn(page, (a) => {
      a.vehiclePermissions[user.id] = { [parked.id]: MANAGE_ONLY };
      a.inactiveManagerVehicles.push(operated.id);
    });
    api.vehicleStatusFailures.push({ status: 503 });

    expect((await send('not-a-guid', { status: 'ACTIVE' })).status).toBe(404);
    expect(
      (await send(truck.id, { status: 'INACTIVE' }, 'Bearer unknown')).status,
    ).toBe(401);
    expect(await send(truck.id, {})).toMatchObject({
      status: 400,
      errors: ['Status'],
    });
    expect(await send(truck.id, { status: '  ' })).toMatchObject({
      status: 400,
      errors: ['Status'],
    });
    expect(await send(truck.id, { status: 'X'.repeat(41) })).toMatchObject({
      status: 400,
      errors: ['Status'],
    });
    expect(await send(truck.id, { status: 2 })).toMatchObject({
      status: 400,
      errors: ['$.status'],
    });
    // The code is checked before the vehicle is loaded.
    expect(await send(unrelated, { status: 'SCRAPPED' })).toMatchObject({
      status: 400,
      errorCode: 'Vehicle.StatusInvalid',
    });
    expect(await send(unrelated, { status: 'ACTIVE' })).toMatchObject({
      status: 404,
      errorCode: 'Vehicle.NotFound',
    });
    // An operator holds no manage permission (before the party check).
    expect(await send(operated.id, { status: 'INACTIVE' })).toMatchObject({
      status: 403,
      errorCode: 'Vehicle.Forbidden',
    });
    // VEHICLE.MANAGE is not enough to decommission.
    expect(await send(parked.id, { status: 'DECOMMISSIONED' })).toMatchObject({
      status: 403,
      errorCode: 'Vehicle.Forbidden',
    });
    expect(await send(retired.id, { status: 'ACTIVE' })).toMatchObject({
      status: 422,
      errorCode: 'Vehicle.Decommissioned',
    });
    expect(await send(truck.id, { status: 'active' })).toMatchObject({
      status: 422,
      errorCode: 'Vehicle.StatusUnchanged',
    });
    // Nothing above consumed the queued failure, nor changed anything.
    expect(api.vehicleStatusFailures).toHaveLength(1);
    expect(await send(truck.id, { status: ' inactive ' })).toMatchObject({
      status: 503,
    });
    expect(await send(truck.id, { status: ' inactive ' })).toEqual({
      status: 200,
      errorCode: null,
      errors: null,
      vehicleStatus: 'INACTIVE',
    });
    expect(await send(parked.id, { status: 'ACTIVE' })).toMatchObject({
      status: 200,
      vehicleStatus: 'ACTIVE',
    });
  });

  test('a manager with an inactive party gets PartyNotActive after the permission check', async ({
    page,
  }) => {
    const { send } = await signedIn(page, (a) => {
      a.inactiveManagerVehicles.push(truck.id, retired.id);
    });
    expect(await send(truck.id, { status: 'INACTIVE' })).toMatchObject({
      status: 422,
      errorCode: 'Vehicle.PartyNotActive',
    });
    // Before the decommissioned check, as ForManagerChangeAsync runs first.
    expect(await send(retired.id, { status: 'ACTIVE' })).toMatchObject({
      status: 422,
      errorCode: 'Vehicle.PartyNotActive',
    });
  });
});
