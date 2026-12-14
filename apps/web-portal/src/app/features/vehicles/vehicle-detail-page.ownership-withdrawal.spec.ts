import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  provideAuthTesting,
  respondTo,
  signInForTest,
} from '@freight-platform/auth/testing';
import {
  Vehicle,
  VehicleOwnership,
  VehiclePermissions,
} from '@freight-platform/models';
import {
  aPage,
  aUser,
  aVehicle,
  aVehicleOwnership,
  MANAGER_VEHICLE_PERMISSIONS,
  someTokens,
  someVehicleMasterData,
} from '@freight-platform/models/testing';
import { VehicleDetailPage } from './vehicle-detail-page';

const ID = '0193a8c0-0000-7000-8000-0000000000f1';
const OTHER_ID = '0193a8c0-0000-7000-8000-0000000000f2';

const unverified = aVehicle({
  id: ID,
  licensePlate: '51C12345',
  status: 'ACTIVE',
  ownershipStatus: 'NOT_VERIFIED',
  relation: 'MANAGER',
  permissions: MANAGER_VEHICLE_PERMISSIONS,
});
const withdrawn = aVehicleOwnership({
  id: '0193a8c0-0000-7000-8000-0000000000b1',
  vehicleId: ID,
  status: 'CANCELLED',
  ownershipStartDate: '2026-01-01',
});
const created = aVehicleOwnership({
  id: '0193a8c0-0000-7000-8000-0000000000b2',
  vehicleId: ID,
  status: 'PENDING_VERIFICATION',
  ownershipStartDate: '2026-02-01',
});
/** The vehicle's pending REGISTRATION claim (the one registration filed). */
const pendingClaim = aVehicleOwnership({
  id: '0193a8c0-0000-7000-8000-0000000000b5',
  vehicleId: ID,
  claimType: 'REGISTRATION',
  status: 'PENDING_VERIFICATION',
  ownershipStartDate: '2026-01-10',
});
const cancelledClaim = { ...pendingClaim, status: 'CANCELLED' as const };
/** A vehicle with its registration claim pending. */
const pendingVehicle: Vehicle = {
  ...unverified,
  ownershipStatus: 'PENDING_VERIFICATION',
};

const isDetail = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/vehicles/${id}`;
const isCurrent = (id: string) => (request: HttpRequest<unknown>) =>
  request.url === `/api/vehicles/${id}/ownerships/current`;
const isHistory = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/vehicles/${id}/ownerships`;
const isClaim = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === `/api/vehicles/${id}/ownerships`;
const isMasterData = (request: HttpRequest<unknown>) =>
  request.url === '/api/vehicle-types';
const isWithdraw = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'POST' &&
  request.url.startsWith(`/api/vehicles/${id}/ownerships/`) &&
  request.url.endsWith('/withdraw');
const isStatus = (id: string) => (request: HttpRequest<unknown>) =>
  request.url === `/api/vehicles/${id}/status`;
const OTHER_USER = '0193a8c0-0000-7000-8000-0000000000a7';

describe('VehicleDetailPage ownership withdrawal', () => {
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

  afterEach(() => backend.verify());

  const el = () => harness.routeNativeElement as HTMLElement;
  const squash = (value: string | null | undefined) =>
    (value ?? '').replace(/\s+/g, ' ').trim();
  const currentCard = () =>
    el().querySelector<HTMLElement>('[data-section="current-ownership"]');
  const openButton = () =>
    el().querySelector<HTMLButtonElement>('button.claim-open');
  const notice = () =>
    squash(el().querySelector('.claim-notice')?.textContent) || null;
  const statusButton = (target: string) =>
    el().querySelector<HTMLButtonElement>(
      `button.status-action[data-target="${target}"]`,
    );
  const dialog = () =>
    document.querySelector<HTMLElement>('fp-ui-confirm-dialog .p-dialog');
  const dialogButton = (selector: '.confirm' | '.cancel') =>
    dialog()?.querySelector<HTMLButtonElement>(`button${selector}`) ?? null;
  /** Reads the vehicle again the way a page reload does (no other path is open while a claim is sent). */
  const reloadVehicle = () =>
    (harness.routeDebugElement?.componentInstance as VehicleDetailPage)[
      'retries'
    ].next();
  const ownershipField = () =>
    squash(
      Array.from(
        el().querySelectorAll('section[data-section="general"] .field'),
      )
        .find(
          (f) =>
            squash(f.querySelector('dt')?.textContent) === 'Xác minh sở hữu',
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

  /** Answers the vehicle, then both ownership reads (no verified owner). */
  async function answer(
    vehicle: Vehicle,
    history: readonly VehicleOwnership[],
  ) {
    (await pending(isDetail(vehicle.id), 'The vehicle')).flush(vehicle);
    await settle();
    (await pending(isCurrent(vehicle.id), 'The current owner')).flush(
      { status: 404, errorCode: 'Ownership.NoVerifiedOwner' },
      { status: 404, statusText: 'Not Found' },
    );
    (await pending(isHistory(vehicle.id), 'The history')).flush(
      aPage(history, 1, 20),
    );
    await settle();
  }

  type CurrentAnswer = VehicleOwnership | 'none' | { readonly status: number };
  type HistoryAnswer =
    readonly VehicleOwnership[] | { readonly status: number } | 'network';

  /** Answers the vehicle, then each ownership read as given. */
  async function answerReads(
    vehicle: Vehicle,
    current: CurrentAnswer,
    history: HistoryAnswer,
  ) {
    (await pending(isDetail(vehicle.id), 'The vehicle')).flush(vehicle);
    await settle();
    const currentRead = await pending(isCurrent(vehicle.id), 'The current');
    if (current === 'none') {
      currentRead.flush(
        { status: 404, errorCode: 'Ownership.NoVerifiedOwner' },
        { status: 404, statusText: 'Not Found' },
      );
    } else if ('id' in current) {
      currentRead.flush(current);
    } else {
      currentRead.flush(
        { status: current.status },
        { status: current.status, statusText: 'Error' },
      );
    }
    const historyRead = await pending(isHistory(vehicle.id), 'The history');
    if (history === 'network') {
      historyRead.error(new ProgressEvent('error'));
    } else if (Array.isArray(history)) {
      historyRead.flush(aPage(history, 1, 20));
    } else {
      const status = (history as { readonly status: number }).status;
      historyRead.flush({ status }, { status, statusText: 'Error' });
    }
    await settle();
  }

  async function openLoaded(
    vehicle: Vehicle = unverified,
    history: readonly VehicleOwnership[] = [withdrawn],
  ) {
    await signInForTest(aUser());
    await harness.navigateByUrl(`/vehicles/${vehicle.id}`);
    await settle();
    (await pending(isMasterData, 'The master data')).flush(
      someVehicleMasterData(),
    );
    await settle();
    await answer(vehicle, history);
  }

  async function sendClaim(date = '2026-02-01') {
    openButton()?.click();
    await settle();
    const input = el().querySelector<HTMLInputElement>(
      '#fp-vehicle-ownership-claim-date',
    );
    if (!input) {
      throw new Error('The claim form is not shown.');
    }
    input.value = date;
    input.dispatchEvent(new Event('input'));
    el().querySelector<HTMLButtonElement>('button.claim-submit')?.click();
    await settle();
    return pending(isClaim(ID), 'The claim');
  }

  const withdrawButton = (id = pendingClaim.id) =>
    el().querySelector<HTMLButtonElement>(
      `.record[data-ownership-id="${id}"] button.withdraw`,
    );
  const withdrawButtons = () => el().querySelectorAll('button.withdraw');
  const recordStatus = (id: string) =>
    el()
      .querySelector(`.record[data-ownership-id="${id}"]`)
      ?.getAttribute('data-status') ?? null;

  /** Asks to withdraw the record, confirms it; returns the POST. */
  async function sendWithdrawal(id = pendingClaim.id) {
    withdrawButton(id)?.click();
    await settle();
    dialogButton('.confirm')?.click();
    await settle();
    return pending(isWithdraw(ID), 'The withdrawal');
  }

  async function openPending() {
    await openLoaded(pendingVehicle, [pendingClaim]);
    expect(withdrawButton()).not.toBeNull();
  }

  describe('when it is offered', () => {
    it('offers it from the vehicle’s own permissions, on the pending record only', async () => {
      await openLoaded(pendingVehicle, [pendingClaim, withdrawn]);
      expect(withdrawButtons()).toHaveLength(1);
      expect(squash(withdrawButton()?.textContent)).toBe('Thu hồi');
      // A pending claim: no new claim meanwhile.
      expect(openButton()).toBeNull();
    });

    it('offers nothing without VEHICLES.OWNERSHIP.MANAGE, even to the manager', async () => {
      await openLoaded(
        {
          ...pendingVehicle,
          permissions: [
            VehiclePermissions.VehicleRead,
            VehiclePermissions.VehicleManage,
          ],
        },
        [pendingClaim],
      );
      expect(el().querySelector('.record')).not.toBeNull();
      expect(withdrawButtons()).toHaveLength(0);
    });

    it('offers nothing with malformed permissions', async () => {
      await openLoaded(
        {
          ...pendingVehicle,
          permissions: null as unknown as Vehicle['permissions'],
        },
        [pendingClaim],
      );
      expect(withdrawButtons()).toHaveLength(0);
    });

    it('offers nothing on a decommissioned vehicle', async () => {
      await openLoaded({ ...pendingVehicle, status: 'DECOMMISSIONED' }, [
        pendingClaim,
      ]);
      expect(withdrawButtons()).toHaveLength(0);
    });

    it('offers it on an INACTIVE vehicle', async () => {
      await openLoaded({ ...pendingVehicle, status: 'INACTIVE' }, [
        pendingClaim,
      ]);
      expect(withdrawButtons()).toHaveLength(1);
    });
  });

  describe('after a 200', () => {
    it('reads the vehicle, the current owner and the history again; the record stays, cancelled', async () => {
      await openPending();
      const request = await sendWithdrawal();
      expect(request.request.body).toBeNull();
      expect(request.request.url).toBe(
        `/api/vehicles/${ID}/ownerships/${pendingClaim.id}/withdraw`,
      );
      request.flush(cancelledClaim);
      await settle();

      await answer(unverified, [cancelledClaim]);
      expect(notice()).toContain('Đã thu hồi yêu cầu.');
      expect(ownershipField()).toBe('Chưa xác minh');
      expect(recordStatus(pendingClaim.id)).toBe('CANCELLED');
      expect(withdrawButtons()).toHaveLength(0);
      expect(backend.match(isWithdraw(ID))).toHaveLength(0);
    });

    it('offers a new registration claim once the vehicle reads NOT_VERIFIED, and files it', async () => {
      await openPending();
      (await sendWithdrawal()).flush(cancelledClaim);
      await settle();
      await answer(unverified, [cancelledClaim]);
      expect(openButton()).not.toBeNull();

      (await sendClaim('2026-02-01')).flush(created, {
        status: 201,
        statusText: 'Created',
      });
      await settle();
      await answer(pendingVehicle, [created, cancelledClaim]);
      expect(notice()).toContain('Đã tạo yêu cầu xác nhận quyền sở hữu.');
      expect(withdrawButton(created.id)).not.toBeNull();
    });

    it('keeps the verified owner when a pending TRANSFER is withdrawn', async () => {
      const owner = aVehicleOwnership({
        id: '0193a8c0-0000-7000-8000-0000000000b3',
        vehicleId: ID,
        status: 'VERIFIED',
        ownershipStartDate: '2025-06-01',
        verifiedAt: '2025-06-02T03:00:00+00:00',
      });
      const transfer = aVehicleOwnership({
        id: '0193a8c0-0000-7000-8000-0000000000b7',
        vehicleId: ID,
        claimType: 'TRANSFER',
        status: 'PENDING_VERIFICATION',
        ownershipStartDate: '2026-01-15',
      });
      const verifiedVehicle: Vehicle = {
        ...unverified,
        ownershipStatus: 'VERIFIED',
      };
      await signInForTest(aUser());
      await harness.navigateByUrl(`/vehicles/${ID}`);
      await settle();
      (await pending(isMasterData, 'The master data')).flush(
        someVehicleMasterData(),
      );
      await answerReads(verifiedVehicle, owner, [transfer, owner]);
      expect(withdrawButtons()).toHaveLength(1);

      (await sendWithdrawal(transfer.id)).flush({
        ...transfer,
        status: 'CANCELLED',
      });
      await settle();
      await answerReads(verifiedVehicle, owner, [
        { ...transfer, status: 'CANCELLED' },
        owner,
      ]);
      expect(notice()).toContain('Đã thu hồi yêu cầu.');
      expect(currentCard()?.querySelector('.verified')).not.toBeNull();
      expect(ownershipField()).toBe('Đã xác minh');
      expect(recordStatus(transfer.id)).toBe('CANCELLED');
      expect(recordStatus(owner.id)).toBe('VERIFIED');
    });
  });

  describe('refusals', () => {
    it('after 422 Ownership.NotPending, says why and reads everything again', async () => {
      await openPending();
      (await sendWithdrawal()).flush(
        { status: 422, errorCode: 'Ownership.NotPending', traceId: 'trace-3' },
        { status: 422, statusText: 'Unprocessable Entity' },
      );
      await settle();

      // Verified meanwhile by the platform: the answers show it.
      await answerReads(
        { ...unverified, ownershipStatus: 'VERIFIED' },
        { ...pendingClaim, status: 'VERIFIED' },
        [{ ...pendingClaim, status: 'VERIFIED' }],
      );
      expect(notice()).toContain('Yêu cầu này không còn chờ xác minh');
      expect(notice()).toContain('trace-3');
      expect(withdrawButtons()).toHaveLength(0);
    });

    it('after 409, says why, reads again and offers it again from the new answers', async () => {
      await openPending();
      (await sendWithdrawal()).flush(
        { status: 409, errorCode: 'Vehicle.ConcurrentModification' },
        { status: 409, statusText: 'Conflict' },
      );
      await settle();
      await answer(pendingVehicle, [pendingClaim]);
      expect(notice()).toContain('Phương tiện vừa được thay đổi');
      expect(withdrawButton()).not.toBeNull();
    });

    it('shows the vehicle as not found after 404 Vehicle.NotFound', async () => {
      await openPending();
      (await sendWithdrawal()).flush(
        { status: 404, errorCode: 'Vehicle.NotFound' },
        { status: 404, statusText: 'Not Found' },
      );
      await settle();
      expect(squash(el().textContent)).toContain('Không tìm thấy phương tiện');
      expect(currentCard()).toBeNull();
    });

    it('after a 401, renews the session and sends it once more, as for every request', async () => {
      await openPending();
      (await sendWithdrawal()).flush(
        { status: 401 },
        { status: 401, statusText: 'Unauthorized' },
      );
      await settle();
      await respondTo('/api/auth/refresh-token', someTokens(aUser()));
      const renewed = await pending(isWithdraw(ID), 'The renewed withdrawal');
      renewed.flush(cancelledClaim);
      await settle();
      await answer(unverified, [cancelledClaim]);
      expect(notice()).toContain('Đã thu hồi yêu cầu.');
      expect(backend.match(isWithdraw(ID))).toHaveLength(0);
    });
  });

  describe('one change at a time', () => {
    it('disables the status changes while a withdrawal is being sent', async () => {
      await openPending();
      expect(statusButton('INACTIVE')?.disabled).toBe(false);
      const request = await sendWithdrawal();

      expect(statusButton('INACTIVE')?.disabled).toBe(true);
      expect(statusButton('DECOMMISSIONED')?.disabled).toBe(true);

      request.flush(cancelledClaim);
      await settle();
      await answer(unverified, [cancelledClaim]);
      expect(statusButton('INACTIVE')?.disabled).toBe(false);
    });

    it('offers no withdrawal while a status change is confirmed or sent', async () => {
      await openPending();
      statusButton('INACTIVE')?.click();
      await settle();
      expect(withdrawButtons()).toHaveLength(0);

      dialogButton('.confirm')?.click();
      await settle();
      const status = await pending(isStatus(ID), 'The status change');
      expect(withdrawButtons()).toHaveLength(0);
      status.flush({ ...pendingVehicle, status: 'INACTIVE' });
      await settle();
      await answer({ ...pendingVehicle, status: 'INACTIVE' }, [pendingClaim]);
      expect(withdrawButtons()).toHaveLength(1);
      expect(backend.match(isWithdraw(ID))).toHaveLength(0);
    });

    it('offers no withdrawal while a status change’s outcome is unknown, until the vehicle is reloaded', async () => {
      await openPending();
      statusButton('INACTIVE')?.click();
      await settle();
      dialogButton('.confirm')?.click();
      await settle();
      (await pending(isStatus(ID), 'The status change')).flush(
        { status: 503 },
        { status: 503, statusText: 'Service Unavailable' },
      );
      await settle();
      expect(withdrawButtons()).toHaveLength(0);

      el().querySelector<HTMLButtonElement>('button.reload')?.click();
      await settle();
      await answer(pendingVehicle, [pendingClaim]);
      expect(withdrawButtons()).toHaveLength(1);
    });

    it('offers no withdrawal once a decommission is confirmed (the API cancels the claim)', async () => {
      await openPending();
      statusButton('DECOMMISSIONED')?.click();
      await settle();
      dialogButton('.confirm')?.click();
      await settle();
      (await pending(isStatus(ID), 'The status change')).flush({
        ...unverified,
        status: 'DECOMMISSIONED',
      });
      await settle();
      await answer({ ...unverified, status: 'DECOMMISSIONED' }, [
        cancelledClaim,
      ]);
      expect(withdrawButtons()).toHaveLength(0);
    });
  });

  describe('an unknown outcome', () => {
    const reconcileButton = () =>
      el().querySelector<HTMLButtonElement>('.claim-notice button.reconcile');

    /** A withdrawal whose answer was lost (503), and the automatic reload. */
    async function lostWithdrawal(after: readonly VehicleOwnership[]) {
      await openPending();
      (await sendWithdrawal()).flush(
        { status: 503, traceId: 'trace-5' },
        { status: 503, statusText: 'Service Unavailable' },
      );
      await settle();
      expect(withdrawButtons()).toHaveLength(0);
      await answer(pendingVehicle, after);
    }

    it('never resends, and offers nothing after the automatic reload, even with the record still pending', async () => {
      await lostWithdrawal([pendingClaim]);
      expect(notice()).toContain(
        'Chưa xác nhận được kết quả thu hồi yêu cầu sở hữu.',
      );
      expect(notice()).toContain('trace-5');
      expect(recordStatus(pendingClaim.id)).toBe('PENDING_VERIFICATION');
      expect(withdrawButtons()).toHaveLength(0);
      expect(openButton()).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(backend.match(isWithdraw(ID))).toHaveLength(0);
    });

    it('offers no claim either when the automatic reload reads NOT_VERIFIED', async () => {
      await openPending();
      (await sendWithdrawal()).error(new ProgressEvent('error'));
      await settle();
      await answer(unverified, [cancelledClaim]);
      expect(notice()).toContain('Yêu cầu có thể đã được thu hồi.');
      expect(openButton()).toBeNull();
    });

    it('offers it again once the requested reads still show the record pending, without resending', async () => {
      await lostWithdrawal([pendingClaim]);
      reconcileButton()?.click();
      await settle();
      await answerReads(pendingVehicle, 'none', [pendingClaim]);

      expect(notice()).toBeNull();
      expect(withdrawButtons()).toHaveLength(1);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(backend.match(isWithdraw(ID))).toHaveLength(0);
    });

    it('offers a claim once the requested reads show it was withdrawn', async () => {
      await lostWithdrawal([pendingClaim]);
      reconcileButton()?.click();
      await settle();
      await answerReads(unverified, 'none', [cancelledClaim]);

      expect(notice()).toBeNull();
      expect(recordStatus(pendingClaim.id)).toBe('CANCELLED');
      expect(openButton()).not.toBeNull();
    });

    it.each([
      ['the history refused (403)', { status: 403 }],
      ['the history failed (503)', { status: 503 }],
      ['a network failure of the history', 'network' as const],
    ])('stays unknown when %s', async (_, history) => {
      await lostWithdrawal([pendingClaim]);
      reconcileButton()?.click();
      await settle();
      await answerReads(pendingVehicle, 'none', history);
      expect(notice()).toContain('Yêu cầu có thể đã được thu hồi.');
      expect(withdrawButtons()).toHaveLength(0);
      expect(openButton()).toBeNull();
    });

    it('stays unknown when the current owner failed', async () => {
      await lostWithdrawal([pendingClaim]);
      reconcileButton()?.click();
      await settle();
      await answerReads(pendingVehicle, { status: 500 }, [pendingClaim]);
      expect(notice()).toContain('Yêu cầu có thể đã được thu hồi.');
      expect(withdrawButtons()).toHaveLength(0);
    });
  });

  describe('a withdrawal cut off', () => {
    it('keeps an unknown outcome across a reload, and never resends', async () => {
      await openPending();
      const request = await sendWithdrawal();

      reloadVehicle();
      await settle();
      expect(request.cancelled).toBe(true);
      await answer(pendingVehicle, [pendingClaim]);
      expect(notice()).toContain('Yêu cầu có thể đã được thu hồi.');
      expect(statusButton('INACTIVE')?.disabled).toBe(false);
      expect(withdrawButtons()).toHaveLength(0);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(backend.match(isWithdraw(ID))).toHaveLength(0);
    });

    it('shows no notice of it on another vehicle', async () => {
      await openPending();
      const request = await sendWithdrawal();

      await harness.navigateByUrl(`/vehicles/${OTHER_ID}`);
      await settle();
      expect(request.cancelled).toBe(true);
      await answer({ ...pendingVehicle, id: OTHER_ID }, [
        { ...pendingClaim, vehicleId: OTHER_ID },
      ]);
      expect(notice()).toBeNull();
      expect(statusButton('INACTIVE')?.disabled).toBe(false);
      expect(withdrawButtons()).toHaveLength(1);
    });

    it('shows no notice of it to another user', async () => {
      await openPending();
      const request = await sendWithdrawal();

      await signInForTest(aUser({ id: OTHER_USER }));
      await settle();
      expect(request.cancelled).toBe(true);
      for (const read of backend.match((r) => r.url.includes('/ownerships'))) {
        expect(read.cancelled).toBe(true);
      }
      (await pending(isMasterData, 'The master data')).flush(
        someVehicleMasterData(),
      );
      await answer(pendingVehicle, [pendingClaim]);
      expect(notice()).toBeNull();
      expect(statusButton('INACTIVE')?.disabled).toBe(false);
      expect(withdrawButtons()).toHaveLength(1);
    });
  });
});
