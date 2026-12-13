import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthSession } from '@freight-platform/auth';
import {
  provideAuthTesting,
  respondTo,
  respondToLogout,
  signInForTest,
} from '@freight-platform/auth/testing';
import { Vehicle, VehiclePermissions } from '@freight-platform/models';
import {
  aPage,
  aUser,
  aVehicle,
  aVehicleOwnership,
  MANAGER_VEHICLE_PERMISSIONS,
  READ_VEHICLE_PERMISSIONS,
  someTokens,
  someVehicleMasterData,
} from '@freight-platform/models/testing';
import { VehicleDetailPage } from './vehicle-detail-page';

const ID = '0193a8c0-0000-7000-8000-0000000000f1';
const OTHER_ID = '0193a8c0-0000-7000-8000-0000000000f2';
const OTHER_USER = '0193a8c0-0000-7000-8000-0000000000a7';

const active = aVehicle({
  id: ID,
  licensePlate: '51C12345',
  status: 'ACTIVE',
  relation: 'MANAGER',
  permissions: MANAGER_VEHICLE_PERMISSIONS,
});
/** VEHICLE.MANAGE without OWNERSHIP.MANAGE (e.g. the MANAGER role). */
const MANAGE_ONLY = [
  VehiclePermissions.VehicleRead,
  VehiclePermissions.VehicleManage,
];

const isDetail = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/vehicles/${id}`;
const isStatus = (id: string) => (request: HttpRequest<unknown>) =>
  request.url === `/api/vehicles/${id}/status`;
const isOwnership = (request: HttpRequest<unknown>) =>
  request.url.includes('/ownerships');
const isMasterData = (request: HttpRequest<unknown>) =>
  request.url === '/api/vehicle-types';

describe('VehicleDetailPage status changes', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'vehicles', children: [] },
          { path: 'vehicles/:vehicleId', component: VehicleDetailPage },
          { path: 'login', children: [] },
        ]),
        provideAuthTesting(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    // The ownership panel reads on its own (its spec covers those requests);
    // every other request must still be answered.
    backend.match(isOwnership);
    backend.verify();
  });

  const el = () => harness.routeNativeElement as HTMLElement;
  const squash = (value: string | null | undefined) =>
    value?.replace(/\s+/g, ' ').trim();
  const text = (selector: string) =>
    squash(document.querySelector(selector)?.textContent);
  const actions = () =>
    Array.from(
      el().querySelectorAll<HTMLButtonElement>('button.status-action'),
    ).map((button) => button.dataset['target']);
  const actionButton = (target: string) =>
    el().querySelector<HTMLButtonElement>(
      `button.status-action[data-target="${target}"]`,
    );
  /** The confirmation dialog (PrimeNG renders it in place). */
  const dialog = () =>
    document.querySelector<HTMLElement>('fp-ui-confirm-dialog .p-dialog');
  const dialogButton = (selector: '.confirm' | '.cancel') =>
    dialog()?.querySelector<HTMLButtonElement>(`button${selector}`) ?? null;
  const statusField = () =>
    squash(
      Array.from(
        el().querySelectorAll('section[data-section="general"] .field'),
      )
        .find(
          (f) => squash(f.querySelector('dt')?.textContent) === 'Trạng thái',
        )
        ?.querySelector('dd')?.textContent,
    );

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  }

  async function pending(
    matches: (request: HttpRequest<unknown>) => boolean,
    what: string,
  ): Promise<TestRequest> {
    for (let tick = 0; tick < 50; tick++) {
      const [request, ...others] = backend.match(matches);
      if (request) {
        expect(others).toHaveLength(0);
        return request;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    throw new Error(`${what} was not requested.`);
  }

  async function answer(vehicle: Vehicle, id = ID) {
    (await pending(isDetail(id), 'The vehicle')).flush(vehicle);
    await settle();
  }

  async function openLoaded(vehicle: Vehicle = active) {
    await signInForTest(aUser());
    await harness.navigateByUrl(`/vehicles/${vehicle.id}`);
    await settle();
    (await pending(isMasterData, 'The master data')).flush(
      someVehicleMasterData(),
    );
    await settle();
    await answer(vehicle, vehicle.id);
  }

  /** Opens the dialog of the action and confirms it; returns the POST. */
  async function confirm(target: string) {
    actionButton(target)?.click();
    await settle();
    dialogButton('.confirm')?.click();
    await settle();
    return pending(isStatus(ID), 'The status change');
  }

  async function reject(
    request: TestRequest,
    status: number,
    body: object | null = { status, traceId: 'trace-7' },
    headers: Record<string, string> = {},
  ) {
    request.flush(body, { status, statusText: 'Error', headers });
    await settle();
  }

  describe('which actions are offered', () => {
    it('offers Deactivate and Decommission on an active vehicle with both permissions', async () => {
      await openLoaded();
      expect(actions()).toEqual(['INACTIVE', 'DECOMMISSIONED']);
      expect(squash(actionButton('INACTIVE')?.textContent)).toBe(
        'Ngừng hoạt động',
      );
      expect(squash(actionButton('DECOMMISSIONED')?.textContent)).toBe(
        'Thanh lý phương tiện',
      );
    });

    it('offers Activate and Decommission on an inactive vehicle', async () => {
      await openLoaded({ ...active, status: 'INACTIVE' });
      expect(actions()).toEqual(['ACTIVE', 'DECOMMISSIONED']);
      expect(squash(actionButton('ACTIVE')?.textContent)).toBe('Kích hoạt lại');
    });

    it('never offers the status the vehicle already has', async () => {
      await openLoaded();
      expect(actions()).not.toContain('ACTIVE');
    });

    it('offers no decommissioning with VEHICLE.MANAGE alone (the API asks for OWNERSHIP.MANAGE)', async () => {
      await openLoaded({ ...active, permissions: MANAGE_ONLY });
      expect(actions()).toEqual(['INACTIVE']);
    });

    it('offers only decommissioning with OWNERSHIP.MANAGE alone', async () => {
      await openLoaded({
        ...active,
        permissions: [
          VehiclePermissions.VehicleRead,
          VehiclePermissions.OwnershipManage,
        ],
      });
      expect(actions()).toEqual(['DECOMMISSIONED']);
    });

    it('offers nothing with read permissions only, whatever the relation', async () => {
      await openLoaded({
        ...active,
        relation: 'MANAGER',
        permissions: READ_VEHICLE_PERMISSIONS,
      });
      expect(actions()).toEqual([]);
    });

    it('offers nothing without permissions or with unknown codes', async () => {
      await openLoaded({
        ...active,
        permissions: ['VEHICLES.VEHICLE.ADMIN', 'vehicles.vehicle.manage'],
      });
      expect(actions()).toEqual([]);
    });

    it('offers nothing on a decommissioned vehicle, even with every permission', async () => {
      await openLoaded({ ...active, status: 'DECOMMISSIONED' });
      expect(actions()).toEqual([]);
      expect(statusField()).toBe('Đã thanh lý');
    });

    it('offers nothing for a status it does not know', async () => {
      await openLoaded({
        ...active,
        status: 'SCRAPPED' as Vehicle['status'],
      });
      expect(actions()).toEqual([]);
    });

    it('puts the actions with the page actions, not in the sections', async () => {
      await openLoaded();
      expect(
        el().querySelectorAll('section button.status-action'),
      ).toHaveLength(0);
      expect(actions()).toHaveLength(2);
    });
  });

  describe('confirmation', () => {
    it('shows the current and new status and what the change does; nothing is sent yet', async () => {
      await openLoaded();
      actionButton('INACTIVE')?.click();
      await settle();

      expect(text('fp-ui-confirm-dialog .p-dialog-title')).toBe(
        'Ngừng hoạt động phương tiện?',
      );
      expect(squash(dialog()?.textContent)).toContain(
        'Trạng thái hiện tại: Đang hoạt động. Trạng thái mới: Ngừng hoạt động.',
      );
      expect(squash(dialog()?.textContent)).toContain('kích hoạt lại');
      expect(squash(dialogButton('.confirm')?.textContent)).toBe(
        'Ngừng hoạt động',
      );
      expect(backend.match(isStatus(ID))).toHaveLength(0);
    });

    it('explains that decommissioning is final and what it ends', async () => {
      await openLoaded({ ...active, status: 'INACTIVE' });
      actionButton('DECOMMISSIONED')?.click();
      await settle();

      const content = squash(dialog()?.textContent) ?? '';
      expect(content).toContain(
        'Trạng thái hiện tại: Ngừng hoạt động. Trạng thái mới: Đã thanh lý.',
      );
      expect(content).toContain('vĩnh viễn và không thể hoàn tác');
      expect(content).toContain('xác minh sở hữu đang chờ');
      expect(content).toContain('thỏa thuận khai thác');
      expect(squash(dialogButton('.confirm')?.textContent)).toBe(
        'Thanh lý vĩnh viễn',
      );
      expect(dialogButton('.confirm')?.className).toContain('danger');
    });

    it('sends nothing when cancelled', async () => {
      await openLoaded();
      actionButton('DECOMMISSIONED')?.click();
      await settle();
      dialogButton('.cancel')?.click();
      await settle();

      expect(dialog()).toBeNull();
      expect(backend.match(isStatus(ID))).toHaveLength(0);
      expect(actions()).toEqual(['INACTIVE', 'DECOMMISSIONED']);
    });

    it('posts { status } to /api/vehicles/{id}/status once confirmed', async () => {
      await openLoaded();
      const request = await confirm('INACTIVE');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ status: 'INACTIVE' });
      request.flush({ ...active, status: 'INACTIVE' });
      await settle();
      await answer({ ...active, status: 'INACTIVE' });
    });

    it.each([
      ['INACTIVE', 'ACTIVE'],
      ['ACTIVE', 'DECOMMISSIONED'],
      ['INACTIVE', 'DECOMMISSIONED'],
    ] as const)('sends the transition %s → %s as offered', async (from, to) => {
      await openLoaded({ ...active, status: from });
      const request = await confirm(to);
      expect(request.request.body).toEqual({ status: to });
      request.flush({ ...active, status: to });
      await settle();
      await answer({ ...active, status: to });
    });

    it('sends once however often Confirm is pressed, and locks the dialog meanwhile', async () => {
      await openLoaded();
      actionButton('INACTIVE')?.click();
      await settle();
      dialogButton('.confirm')?.click();
      dialogButton('.confirm')?.click();
      await settle();
      dialogButton('.confirm')?.click();
      await settle();

      const request = await pending(isStatus(ID), 'The status change');
      expect(dialogButton('.confirm')?.disabled).toBe(true);
      expect(dialogButton('.cancel')?.disabled).toBe(true);
      expect(actionButton('DECOMMISSIONED')?.disabled).toBe(true);
      request.flush({ ...active, status: 'INACTIVE' });
      await settle();
      await answer({ ...active, status: 'INACTIVE' });
      expect(backend.match(isStatus(ID))).toHaveLength(0);
    });
  });

  describe('success', () => {
    it('reads the vehicle again and shows the server’s status, not the POST answer', async () => {
      await openLoaded();
      const request = await confirm('INACTIVE');
      // The POST answer says ACTIVE (it does not decide what is shown).
      request.flush({ ...active, status: 'ACTIVE' });
      await settle();

      expect(dialog()).toBeNull();
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      await answer({ ...active, status: 'INACTIVE' });
      expect(statusField()).toBe('Ngừng hoạt động');
      expect(text('.status-notice')).toContain('Đã đổi trạng thái phương tiện');
      expect(actions()).toEqual(['ACTIVE', 'DECOMMISSIONED']);
    });

    it('replaces the permissions with the reloaded ones', async () => {
      await openLoaded();
      expect(el().querySelector('a.edit')).not.toBeNull();
      const request = await confirm('INACTIVE');
      request.flush({ ...active, status: 'INACTIVE' });
      await settle();

      await answer({
        ...active,
        status: 'INACTIVE',
        permissions: READ_VEHICLE_PERMISSIONS,
      });
      expect(actions()).toEqual([]);
      expect(el().querySelector('a.edit')).toBeNull();
    });

    it('offers nothing more after decommissioning', async () => {
      await openLoaded();
      const request = await confirm('DECOMMISSIONED');
      request.flush({ ...active, status: 'DECOMMISSIONED' });
      await settle();

      await answer({ ...active, status: 'DECOMMISSIONED' });
      expect(statusField()).toBe('Đã thanh lý');
      expect(actions()).toEqual([]);
      expect(el().querySelector('a.edit')).toBeNull();
    });
  });

  describe('refusals', () => {
    it.each([
      [
        403,
        'Vehicle.Forbidden',
        'Bạn không có quyền đổi trạng thái phương tiện này',
      ],
      [409, 'Vehicle.ConcurrentModification', 'vừa được thay đổi'],
      [422, 'Vehicle.StatusUnchanged', 'đã ở trạng thái này'],
      [422, 'Vehicle.Decommissioned', 'đã được thanh lý'],
      [
        422,
        'Vehicle.PartyNotActive',
        'Bên quản lý phương tiện hiện không hoạt động',
      ],
      [400, 'Vehicle.StatusInvalid', 'Trạng thái phương tiện không hợp lệ'],
    ] as const)(
      'a %s %s: explains it, closes the dialog and reads the vehicle again',
      async (status, errorCode, message) => {
        await openLoaded();
        await reject(await confirm('INACTIVE'), status, {
          status,
          errorCode,
          traceId: 'trace-7',
        });

        expect(dialog()).toBeNull();
        // Read again: what is shown and offered is the server's.
        await answer({ ...active, permissions: READ_VEHICLE_PERMISSIONS });
        expect(text('.status-notice')).toContain(message);
        expect(text('.status-notice')).toContain('trace-7');
        expect(actions()).toEqual([]);
        expect(backend.match(isStatus(ID))).toHaveLength(0);
      },
    );

    it('a 404: shows the vehicle as not found', async () => {
      await openLoaded();
      await reject(await confirm('INACTIVE'), 404, {
        status: 404,
        errorCode: 'Vehicle.NotFound',
      });

      expect(dialog()).toBeNull();
      expect(text('fp-ui-empty-state')).toContain('Không tìm thấy phương tiện');
      expect(el().querySelector('section')).toBeNull();
    });

    it('a 429: keeps the dialog open with the wait; confirming again is the user’s choice', async () => {
      await openLoaded();
      await reject(
        await confirm('INACTIVE'),
        429,
        { status: 429 },
        { 'Retry-After': '30' },
      );

      expect(dialog()).not.toBeNull();
      expect(text('.dialog-error')).toContain('30 giây');
      expect(backend.match(isStatus(ID))).toHaveLength(0);

      dialogButton('.confirm')?.click();
      await settle();
      const again = await pending(isStatus(ID), 'The second status change');
      again.flush({ ...active, status: 'INACTIVE' });
      await settle();
      await answer({ ...active, status: 'INACTIVE' });
    });

    it('a session that cannot be renewed before sending: may be confirmed again', async () => {
      await openLoaded();
      const request = await confirm('INACTIVE');
      request.flush(null, { status: 401, statusText: 'Unauthorized' });
      await respondTo(
        '/api/auth/refresh-token',
        { status: 503 },
        { status: 503, statusText: 'Service Unavailable' },
      );
      await settle();

      expect(dialog()).not.toBeNull();
      expect(text('.dialog-error')).toBeTruthy();
      expect(dialogButton('.confirm')?.disabled).toBe(false);
      expect(backend.match(isStatus(ID))).toHaveLength(0);
      dialogButton('.cancel')?.click();
      await settle();
    });

    it('a 401: renews the session and sends the change once more, as the API was never reached', async () => {
      await openLoaded();
      const request = await confirm('INACTIVE');
      request.flush(null, { status: 401, statusText: 'Unauthorized' });
      await respondTo('/api/auth/refresh-token', someTokens(aUser()));

      const retried = await pending(isStatus(ID), 'The renewed status change');
      retried.flush({ ...active, status: 'INACTIVE' });
      await settle();
      await answer({ ...active, status: 'INACTIVE' });
      expect(statusField()).toBe('Ngừng hoạt động');
    });
  });

  describe('unknown outcome', () => {
    it.each([500, 503])(
      'a %s: never resends, says it may have been applied and offers a reload',
      async (status) => {
        await openLoaded();
        await reject(await confirm('INACTIVE'), status);

        expect(dialog()).toBeNull();
        expect(text('.status-notice.unknown')).toContain(
          'Thao tác có thể đã được thực hiện',
        );
        expect(text('.status-notice.unknown')).toContain('trace-7');
        // No way to send it again until the vehicle is read again.
        expect(actions()).toEqual([]);
        expect(backend.match(isStatus(ID))).toHaveLength(0);

        el()
          .querySelector<HTMLButtonElement>('.status-notice button.reload')
          ?.click();
        el()
          .querySelector<HTMLButtonElement>('.status-notice button.reload')
          ?.click();
        await settle();
        await answer({ ...active, status: 'INACTIVE' });
        expect(statusField()).toBe('Ngừng hoạt động');
        expect(el().querySelector('.status-notice')).toBeNull();
        expect(actions()).toEqual(['ACTIVE', 'DECOMMISSIONED']);
        expect(backend.match(isStatus(ID))).toHaveLength(0);
        expect(backend.match(isDetail(ID))).toHaveLength(0);
      },
    );

    it('a network failure: the same, nothing is sent again', async () => {
      await openLoaded();
      (await confirm('DECOMMISSIONED')).error(new ProgressEvent('error'));
      await settle();

      expect(text('.status-notice.unknown')).toContain(
        'Không xác nhận được kết quả',
      );
      expect(actions()).toEqual([]);
      expect(backend.match(isStatus(ID))).toHaveLength(0);
    });
  });

  describe('stale answers', () => {
    it('drops a pending change when the page moves to another vehicle', async () => {
      await openLoaded();
      const request = await confirm('INACTIVE');
      await harness.navigateByUrl(`/vehicles/${OTHER_ID}`);
      await settle();

      expect(request.cancelled).toBe(true);
      expect(dialog()).toBeNull();
      await answer(
        aVehicle({ id: OTHER_ID, licensePlate: '43B55555' }),
        OTHER_ID,
      );
      expect(el().querySelector('.status-notice')).toBeNull();
      expect(actions()).toEqual(['INACTIVE', 'DECOMMISSIONED']);
    });

    it('drops a pending change on sign-out and shows nothing of the vehicle', async () => {
      await openLoaded();
      const request = await confirm('DECOMMISSIONED');
      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      expect(request.cancelled).toBe(true);
      expect(dialog()).toBeNull();
      expect(el().textContent).not.toContain('51C12345');
      await respondToLogout();
      await signedOut;
    });

    it('never lets the previous user’s change reach the next user', async () => {
      await openLoaded();
      const request = await confirm('INACTIVE');
      await signInForTest(aUser({ id: OTHER_USER }));
      await settle();

      expect(request.cancelled).toBe(true);
      expect(dialog()).toBeNull();
      (await pending(isMasterData, 'The master data')).flush(
        someVehicleMasterData(),
      );
      await answer({ ...active, permissions: READ_VEHICLE_PERMISSIONS });
      expect(el().querySelector('.status-notice')).toBeNull();
      expect(actions()).toEqual([]);
    });

    it('drops the notice of a refusal when another vehicle is shown', async () => {
      await openLoaded();
      await reject(await confirm('INACTIVE'), 422, {
        status: 422,
        errorCode: 'Vehicle.StatusUnchanged',
      });
      await answer(active);
      expect(text('.status-notice')).toBeTruthy();

      await harness.navigateByUrl(`/vehicles/${OTHER_ID}`);
      await settle();
      await answer(aVehicle({ id: OTHER_ID }), OTHER_ID);
      expect(el().querySelector('.status-notice')).toBeNull();
    });

    it('cancels a pending change when the page is destroyed', async () => {
      await openLoaded();
      const request = await confirm('INACTIVE');
      await harness.navigateByUrl('/vehicles');
      await settle();
      expect(request.cancelled).toBe(true);
    });
  });

  describe('ownership after a status change', () => {
    const isHistory = (id: string) => (request: HttpRequest<unknown>) =>
      request.url === `/api/vehicles/${id}/ownerships`;
    const isCurrent = (id: string) => (request: HttpRequest<unknown>) =>
      request.url === `/api/vehicles/${id}/ownerships/current`;
    const records = (page: number) =>
      Array.from({ length: 20 }, (_, i) =>
        aVehicleOwnership({
          id: `0193a8c0-0000-7000-8000-0000000${page}${String(i).padStart(4, '0')}`,
          status: 'CANCELLED',
        }),
      );
    const pageButton = (name: string) =>
      Array.from(el().querySelectorAll('.pager button')).find(
        (b) => squash(b.textContent) === name,
      ) as HTMLButtonElement | undefined;

    /** Answers the panel's two reads; returns the page the history asked for. */
    async function answerOwnership(id: string, page: number) {
      (await pending(isCurrent(id), 'The current ownership')).flush(
        aVehicleOwnership({ vehicleId: id, status: 'VERIFIED' }),
      );
      const history = await pending(isHistory(id), 'The ownership history');
      const asked = history.request.params.get('page');
      history.flush(aPage(records(page), page, 20, 45));
      await settle();
      return asked;
    }

    it('reads the ownership again, on the history page shown, after the reload', async () => {
      await openLoaded();
      expect(await answerOwnership(ID, 1)).toBeNull();
      pageButton('Trang sau')?.click();
      await settle();
      const history = await pending(isHistory(ID), 'Page 2');
      expect(history.request.params.get('page')).toBe('2');
      history.flush(aPage(records(2), 2, 20, 45));
      await settle();

      const request = await confirm('DECOMMISSIONED');
      request.flush({ ...active, status: 'DECOMMISSIONED' });
      await settle();
      await answer({ ...active, status: 'DECOMMISSIONED' });

      // Decommissioning may cancel a pending claim: both are read again.
      expect(await answerOwnership(ID, 2)).toBe('2');
    });

    it('starts the history of another vehicle on its first page', async () => {
      await openLoaded();
      await answerOwnership(ID, 1);
      pageButton('Trang sau')?.click();
      await settle();
      (await pending(isHistory(ID), 'Page 2')).flush(
        aPage(records(2), 2, 20, 45),
      );
      await settle();

      await harness.navigateByUrl(`/vehicles/${OTHER_ID}`);
      await settle();
      await answer(
        aVehicle({ id: OTHER_ID, licensePlate: '43B55555' }),
        OTHER_ID,
      );

      expect(await answerOwnership(OTHER_ID, 1)).toBeNull();
    });
  });
});
