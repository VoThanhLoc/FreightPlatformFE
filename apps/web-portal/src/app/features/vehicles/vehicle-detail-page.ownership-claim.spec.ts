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
const isStatus = (id: string) => (request: HttpRequest<unknown>) =>
  request.url === `/api/vehicles/${id}/status`;
const OTHER_USER = '0193a8c0-0000-7000-8000-0000000000a7';

describe('VehicleDetailPage ownership claim', () => {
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

  it('offers the claim from the vehicle’s own permissions', async () => {
    await openLoaded();
    expect(squash(openButton()?.textContent)).toBe(
      'Tạo yêu cầu xác nhận quyền sở hữu',
    );
  });

  it('offers nothing without VEHICLES.OWNERSHIP.MANAGE, even to the manager', async () => {
    await openLoaded({
      ...unverified,
      permissions: [
        VehiclePermissions.VehicleRead,
        VehiclePermissions.VehicleManage,
      ],
    });
    expect(currentCard()).not.toBeNull();
    expect(openButton()).toBeNull();
  });

  it('offers nothing while the vehicle reads PENDING_VERIFICATION, even when the history page shows none', async () => {
    await openLoaded({
      ...unverified,
      ownershipStatus: 'PENDING_VERIFICATION',
    });
    expect(openButton()).toBeNull();
  });

  it('after a 201, reads the vehicle, the current owner and the history again', async () => {
    await openLoaded();
    (await sendClaim()).flush(created, { status: 201, statusText: 'Created' });
    await settle();

    await answer({ ...unverified, ownershipStatus: 'PENDING_VERIFICATION' }, [
      created,
      withdrawn,
    ]);
    expect(notice()).toContain('Đã tạo yêu cầu xác nhận quyền sở hữu.');
    expect(ownershipField()).toBe('Chờ xác minh');
    // Still no verified owner: the pending claim is not the current owner.
    expect(squash(currentCard()?.textContent)).toContain(
      'Chưa có chủ sở hữu được xác minh.',
    );
    expect(currentCard()?.querySelector('.verified')).toBeNull();
    expect(openButton()).toBeNull();
  });

  it('after a refusal (422 Ownership.ClaimPending), says why and reads everything again', async () => {
    await openLoaded();
    (await sendClaim()).flush(
      { status: 422, errorCode: 'Ownership.ClaimPending', traceId: 'trace-3' },
      { status: 422, statusText: 'Unprocessable Entity' },
    );
    await settle();

    await answer({ ...unverified, ownershipStatus: 'PENDING_VERIFICATION' }, [
      created,
    ]);
    expect(notice()).toContain(
      'Phương tiện đã có một yêu cầu xác nhận quyền sở hữu đang chờ xác minh.',
    );
    expect(notice()).toContain('trace-3');
    expect(openButton()).toBeNull();
  });

  it('after an unknown outcome (503), never resends, and offers nothing after the automatic reload', async () => {
    await openLoaded();
    (await sendClaim()).flush(
      { status: 503, traceId: 'trace-5' },
      { status: 503, statusText: 'Service Unavailable' },
    );
    await settle();

    expect(openButton()).toBeNull();
    expect(backend.match(isClaim(ID))).toHaveLength(0);
    // NOT_VERIFIED and no claim in the history: still not proof, the claim
    // may still be being created.
    await answer(unverified, [withdrawn]);
    expect(notice()).toContain('Yêu cầu có thể đã được tạo.');
    expect(notice()).toContain('trace-5');
    expect(openButton()).toBeNull();
    expect(backend.match(isClaim(ID))).toHaveLength(0);
  });

  it('after an unknown outcome, offers nothing when the reads show the claim was created', async () => {
    await openLoaded();
    (await sendClaim()).error(new ProgressEvent('error'));
    await settle();

    await answer({ ...unverified, ownershipStatus: 'PENDING_VERIFICATION' }, [
      created,
      withdrawn,
    ]);
    expect(notice()).toContain('Yêu cầu có thể đã được tạo.');
    expect(openButton()).toBeNull();
  });

  it('shows the vehicle as not found after a 404', async () => {
    await openLoaded();
    (await sendClaim()).flush(
      { status: 404, errorCode: 'Vehicle.NotFound' },
      { status: 404, statusText: 'Not Found' },
    );
    await settle();
    expect(squash(el().textContent)).toContain('Không tìm thấy phương tiện');
    expect(currentCard()).toBeNull();
  });

  it('keeps no notice of the previous vehicle', async () => {
    await openLoaded();
    (await sendClaim()).flush(created, { status: 201, statusText: 'Created' });
    await settle();
    await answer({ ...unverified, ownershipStatus: 'PENDING_VERIFICATION' }, [
      created,
    ]);
    expect(notice()).not.toBeNull();

    await harness.navigateByUrl(`/vehicles/${OTHER_ID}`);
    await settle();
    await answer({ ...unverified, id: OTHER_ID }, [withdrawn]);
    expect(notice()).toBeNull();
  });

  describe('one change at a time', () => {
    it('disables the status changes while a claim is being sent', async () => {
      await openLoaded();
      expect(statusButton('INACTIVE')?.disabled).toBe(false);
      const request = await sendClaim();

      expect(statusButton('INACTIVE')?.disabled).toBe(true);
      expect(statusButton('DECOMMISSIONED')?.disabled).toBe(true);
      statusButton('DECOMMISSIONED')?.click();
      await settle();
      expect(dialog()).toBeNull();

      request.flush(
        { status: 400, errors: { OwnershipStartDate: ['Invalid.'] } },
        { status: 400, statusText: 'Bad Request' },
      );
      await settle();
      // Refused before anything was created: the status changes are back.
      expect(statusButton('INACTIVE')?.disabled).toBe(false);
    });

    it('withdraws the claim while a status change is confirmed or sent', async () => {
      await openLoaded();
      statusButton('INACTIVE')?.click();
      await settle();
      expect(dialog()).not.toBeNull();
      expect(openButton()).toBeNull();

      dialogButton('.confirm')?.click();
      await settle();
      const status = await pending(isStatus(ID), 'The status change');
      expect(openButton()).toBeNull();
      expect(backend.match(isClaim(ID))).toHaveLength(0);

      status.flush({ ...unverified, status: 'INACTIVE' });
      await settle();
      await answer({ ...unverified, status: 'INACTIVE' }, [withdrawn]);
      expect(openButton()).not.toBeNull();
    });

    it('offers the claim again when the status change is cancelled', async () => {
      await openLoaded();
      statusButton('INACTIVE')?.click();
      await settle();
      expect(openButton()).toBeNull();

      dialogButton('.cancel')?.click();
      await settle();
      expect(openButton()).not.toBeNull();
    });

    it('offers no claim while a status change’s outcome is unknown, until the vehicle is reloaded', async () => {
      await openLoaded();
      statusButton('DECOMMISSIONED')?.click();
      await settle();
      dialogButton('.confirm')?.click();
      await settle();
      (await pending(isStatus(ID), 'The status change')).flush(
        { status: 503, traceId: 'trace-7' },
        { status: 503, statusText: 'Service Unavailable' },
      );
      await settle();

      expect(el().querySelector('.status-notice.unknown')).not.toBeNull();
      expect(openButton()).toBeNull();

      el().querySelector<HTMLButtonElement>('button.reload')?.click();
      await settle();
      await answer(unverified, [withdrawn]);
      expect(openButton()).not.toBeNull();
    });

    it('offers no claim once the vehicle is decommissioned', async () => {
      await openLoaded();
      statusButton('DECOMMISSIONED')?.click();
      await settle();
      dialogButton('.confirm')?.click();
      await settle();
      (await pending(isStatus(ID), 'The status change')).flush({
        ...unverified,
        status: 'DECOMMISSIONED',
      });
      await settle();

      await answer({ ...unverified, status: 'DECOMMISSIONED' }, [withdrawn]);
      expect(currentCard()).not.toBeNull();
      expect(openButton()).toBeNull();
    });
  });

  describe('a claim cut off by a reload', () => {
    it('keeps an unknown outcome across the reload, and never resends', async () => {
      await openLoaded();
      const request = await sendClaim();

      reloadVehicle();
      await settle();
      expect(request.cancelled).toBe(true);
      // Busy no more, but no answer says whether the claim was created.
      await answer({ ...unverified, ownershipStatus: 'PENDING_VERIFICATION' }, [
        created,
        withdrawn,
      ]);
      expect(notice()).toContain('Yêu cầu có thể đã được tạo.');
      expect(statusButton('INACTIVE')?.disabled).toBe(false);
      expect(openButton()).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(backend.match(isClaim(ID))).toHaveLength(0);
    });

    it('shows no notice of it on another vehicle', async () => {
      await openLoaded();
      const request = await sendClaim();

      await harness.navigateByUrl(`/vehicles/${OTHER_ID}`);
      await settle();
      expect(request.cancelled).toBe(true);
      await answer({ ...unverified, id: OTHER_ID }, [withdrawn]);
      expect(notice()).toBeNull();
      expect(statusButton('INACTIVE')?.disabled).toBe(false);
    });

    it('shows no notice of it to another user', async () => {
      await openLoaded();
      const request = await sendClaim();

      await signInForTest(aUser({ id: OTHER_USER }));
      await settle();
      expect(request.cancelled).toBe(true);
      // The previous panel's reads (cancelled with it), and the new user's
      // master data.
      for (const read of backend.match((r) => r.url.includes('/ownerships'))) {
        expect(read.cancelled).toBe(true);
      }
      (await pending(isMasterData, 'The master data')).flush(
        someVehicleMasterData(),
      );
      await answer(unverified, [withdrawn]);
      expect(notice()).toBeNull();
      expect(statusButton('INACTIVE')?.disabled).toBe(false);
      expect(openButton()).not.toBeNull();
    });
  });

  describe('reconciling an unknown outcome', () => {
    const verifiedOwner = aVehicleOwnership({
      id: '0193a8c0-0000-7000-8000-0000000000b3',
      vehicleId: ID,
      status: 'VERIFIED',
      ownershipStartDate: '2026-01-01',
      verifiedAt: '2026-01-02T03:00:00+00:00',
    });
    const reconcileButton = () =>
      el().querySelector<HTMLButtonElement>('.claim-notice button.reconcile');

    /** A claim whose answer was lost (503), and the automatic reload. */
    async function lostClaim() {
      await openLoaded();
      (await sendClaim()).flush(
        { status: 503, traceId: 'trace-5' },
        { status: 503, statusText: 'Service Unavailable' },
      );
      await settle();
      await answer(unverified, [withdrawn]);
      expect(notice()).toContain('Chưa xác nhận được kết quả');
      expect(openButton()).toBeNull();
    }

    async function reconcile() {
      reconcileButton()?.click();
      await settle();
    }

    it('keeps the outcome unknown after the automatic reload, offering a reload', async () => {
      await lostClaim();
      expect(squash(reconcileButton()?.textContent)).toBe(
        'Tải lại thông tin sở hữu',
      );
      expect(notice()).toContain('trace-5');
    });

    it('offers the claim again once the requested reads show no claim, without resending', async () => {
      await lostClaim();
      await reconcile();
      await answerReads(unverified, 'none', [withdrawn]);

      expect(notice()).toBeNull();
      expect(openButton()).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(backend.match(isClaim(ID))).toHaveLength(0);
    });

    it('shows the pending claim and offers none when the reads find one', async () => {
      await lostClaim();
      await reconcile();
      await answerReads(
        { ...unverified, ownershipStatus: 'PENDING_VERIFICATION' },
        'none',
        [created, withdrawn],
      );

      expect(notice()).toBeNull();
      expect(ownershipField()).toBe('Chờ xác minh');
      expect(
        el().querySelector('.record[data-status="PENDING_VERIFICATION"]'),
      ).not.toBeNull();
      expect(openButton()).toBeNull();
      expect(backend.match(isClaim(ID))).toHaveLength(0);
    });

    it('offers none when the reads find a verified owner', async () => {
      await lostClaim();
      await reconcile();
      await answerReads(
        { ...unverified, ownershipStatus: 'VERIFIED' },
        verifiedOwner,
        [verifiedOwner],
      );

      expect(currentCard()?.querySelector('.verified')).not.toBeNull();
      expect(openButton()).toBeNull();
    });

    it('offers none when the vehicle is no longer eligible, even with no claim', async () => {
      await lostClaim();
      await reconcile();
      await answerReads(
        {
          ...unverified,
          permissions: [
            VehiclePermissions.VehicleRead,
            VehiclePermissions.VehicleManage,
          ],
        },
        'none',
        [withdrawn],
      );
      expect(openButton()).toBeNull();
    });

    it.each([
      ['the current owner failed (500)', { status: 500 }, [withdrawn]],
      ['the current owner was refused (403)', { status: 403 }, [withdrawn]],
      ['the history was refused (403)', 'none', { status: 403 }],
      ['the history failed (503)', 'none', { status: 503 }],
      ['the history met a network failure', 'none', 'network'],
    ] as [string, CurrentAnswer, HistoryAnswer][])(
      'stays unknown when %s',
      async (_what, current, history) => {
        await lostClaim();
        await reconcile();
        await answerReads(unverified, current, history);

        expect(notice()).toContain('Chưa xác nhận được kết quả');
        expect(reconcileButton()).not.toBeNull();
        expect(openButton()).toBeNull();
        expect(backend.match(isClaim(ID))).toHaveLength(0);
      },
    );

    it('stays unknown when the vehicle could not be read again', async () => {
      await lostClaim();
      await reconcile();
      (await pending(isDetail(ID), 'The vehicle')).flush(
        { status: 503 },
        { status: 503, statusText: 'Service Unavailable' },
      );
      await settle();
      expect(currentCard()).toBeNull();

      // "Thử lại" on the page: the panel comes back, still unknown.
      el()
        .querySelector<HTMLButtonElement>('fp-ui-error-state button')
        ?.click();
      await settle();
      (await pending(isDetail(ID), 'The vehicle')).flush(unverified);
      await settle();
      expect(notice()).toContain('Chưa xác nhận được kết quả');
      expect(openButton()).toBeNull();
      backend.match((r) => r.url.includes('/ownerships'));
    });

    it('stays unknown across a status change, opened or done', async () => {
      await lostClaim();
      statusButton('INACTIVE')?.click();
      await settle();
      dialogButton('.confirm')?.click();
      await settle();
      (await pending(isStatus(ID), 'The status change')).flush({
        ...unverified,
        status: 'INACTIVE',
      });
      await settle();
      await answer({ ...unverified, status: 'INACTIVE' }, [withdrawn]);

      expect(notice()).toContain('Chưa xác nhận được kết quả');
      expect(openButton()).toBeNull();
    });

    it('shows nothing of it on another vehicle', async () => {
      await lostClaim();
      await harness.navigateByUrl(`/vehicles/${OTHER_ID}`);
      await settle();
      await answer({ ...unverified, id: OTHER_ID }, [withdrawn]);

      expect(notice()).toBeNull();
      expect(openButton()).not.toBeNull();
    });

    it('shows nothing of it to another user', async () => {
      await lostClaim();
      await signInForTest(aUser({ id: OTHER_USER }));
      await settle();
      backend.match((r) => r.url.includes('/ownerships'));
      (await pending(isMasterData, 'The master data')).flush(
        someVehicleMasterData(),
      );
      await answer(unverified, [withdrawn]);

      expect(notice()).toBeNull();
      expect(openButton()).not.toBeNull();
    });

    it('a reconciliation requested before switching never clears another vehicle’s state', async () => {
      await lostClaim();
      await reconcile();
      await harness.navigateByUrl(`/vehicles/${OTHER_ID}`);
      await settle();
      backend.match(isDetail(ID));
      await answer({ ...unverified, id: OTHER_ID }, [withdrawn]);
      expect(notice()).toBeNull();

      // Back on the first vehicle: nothing pending reconciliation leaks in.
      await harness.navigateByUrl(`/vehicles/${ID}`);
      await settle();
      await answer(unverified, [withdrawn]);
      expect(notice()).toBeNull();
    });
  });
});
