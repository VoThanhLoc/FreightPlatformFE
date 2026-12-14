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

const isDetail = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/vehicles/${id}`;
const isCurrent = (id: string) => (request: HttpRequest<unknown>) =>
  request.url === `/api/vehicles/${id}/ownerships/current`;
const isHistory = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/vehicles/${id}/ownerships`;
const isMasterData = (request: HttpRequest<unknown>) =>
  request.url === '/api/vehicle-types';
const isTransfer = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'POST' &&
  request.url === `/api/vehicles/${id}/ownerships/transfers`;
const OTHER_USER = '0193a8c0-0000-7000-8000-0000000000a7';

describe('VehicleDetailPage ownership transfer', () => {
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

  const OWNER = '0193a8c0-0000-7000-8000-0000000000a1';
  const BUYER = '0193a8c0-0000-7000-8000-0000000000a9';
  const owner = aVehicleOwnership({
    id: '0193a8c0-0000-7000-8000-0000000000b3',
    vehicleId: ID,
    ownerUserId: OWNER,
    status: 'VERIFIED',
    ownershipStartDate: '2025-06-01',
    verifiedAt: '2025-06-02T03:00:00+00:00',
  });
  const transfer = aVehicleOwnership({
    id: '0193a8c0-0000-7000-8000-0000000000b7',
    vehicleId: ID,
    claimType: 'TRANSFER',
    ownerUserId: BUYER,
    status: 'PENDING_VERIFICATION',
    ownershipStartDate: '2026-03-01',
  });
  /** The vehicle with its verified owner (no transfer pending). */
  const verifiedVehicle: Vehicle = {
    ...unverified,
    ownershipStatus: 'VERIFIED',
  };

  const transferButton = () =>
    el().querySelector<HTMLButtonElement>('button.transfer-open');
  const currentOwnerId = () =>
    squash(
      Array.from(currentCard()?.querySelectorAll('.field') ?? [])
        .find(
          (f) => squash(f.querySelector('dt')?.textContent) === 'Mã người dùng',
        )
        ?.querySelector('dd')?.textContent,
    );
  const recordStatus = (id: string) =>
    el()
      .querySelector(`.record[data-ownership-id="${id}"]`)
      ?.getAttribute('data-status') ?? null;

  /** Signs in, opens the vehicle and answers its reads as given. */
  async function openWith(
    vehicle: Vehicle = verifiedVehicle,
    current: VehicleOwnership | 'none' = owner,
    history: HistoryAnswer = [owner],
  ) {
    await signInForTest(aUser());
    await harness.navigateByUrl(`/vehicles/${vehicle.id}`);
    await settle();
    (await pending(isMasterData, 'The master data')).flush(
      someVehicleMasterData(),
    );
    await settle();
    await answerReads(vehicle, current, history);
  }

  async function type(selector: string, value: string) {
    const input = el().querySelector<HTMLInputElement>(selector);
    if (!input) {
      throw new Error(`${selector} is not shown.`);
    }
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
  }

  /** Opens the form, fills it, confirms it; returns the POST. */
  async function sendTransfer(date = '2026-03-01') {
    transferButton()?.click();
    await settle();
    await type('#fp-vehicle-ownership-transfer-owner', BUYER);
    await type('#fp-vehicle-ownership-transfer-date', date);
    el().querySelector<HTMLButtonElement>('button.transfer-submit')?.click();
    await settle();
    dialogButton('.confirm')?.click();
    await settle();
    return pending(isTransfer(ID), 'The transfer');
  }

  describe('when it is offered', () => {
    it('offers it from the vehicle’s own permissions, with a verified owner and nothing pending', async () => {
      await openWith();
      expect(squash(transferButton()?.textContent)).toBe(
        'Chuyển nhượng quyền sở hữu',
      );
    });

    it('offers nothing without VEHICLES.OWNERSHIP.MANAGE, even to the manager', async () => {
      await openWith({
        ...verifiedVehicle,
        permissions: [
          VehiclePermissions.VehicleRead,
          VehiclePermissions.VehicleManage,
        ],
      });
      expect(currentCard()?.querySelector('.verified')).not.toBeNull();
      expect(transferButton()).toBeNull();
    });

    it('offers nothing on a decommissioned vehicle', async () => {
      await openWith({ ...verifiedVehicle, status: 'DECOMMISSIONED' });
      expect(transferButton()).toBeNull();
    });

    it('offers it on an INACTIVE vehicle', async () => {
      await openWith({ ...verifiedVehicle, status: 'INACTIVE' });
      expect(transferButton()).not.toBeNull();
    });

    it('offers nothing without a verified owner', async () => {
      await openWith(unverified, 'none', [withdrawn]);
      expect(transferButton()).toBeNull();
    });

    it('offers nothing while a transfer is pending, though the vehicle reads VERIFIED', async () => {
      await openWith(verifiedVehicle, owner, [transfer, owner]);
      expect(ownershipField()).toBe('Đã xác minh');
      expect(transferButton()).toBeNull();
    });

    it('offers nothing when the history was refused or failed', async () => {
      await openWith(verifiedVehicle, owner, { status: 503 });
      expect(transferButton()).toBeNull();
    });

    it('offers nothing while a status change is confirmed', async () => {
      await openWith();
      statusButton('INACTIVE')?.click();
      await settle();
      expect(transferButton()).toBeNull();
      dialogButton('.cancel')?.click();
      await settle();
      expect(transferButton()).not.toBeNull();
    });
  });

  describe('after a 201', () => {
    it('reads everything again; the pending transfer shows, the verified owner stays', async () => {
      await openWith();
      const request = await sendTransfer();
      expect(request.request.body).toEqual({
        newOwnerType: 'USER',
        newOwnerUserId: BUYER,
        newOwnerOrganizationId: null,
        transferDate: '2026-03-01',
        supportingDocumentId: null,
      });
      request.flush(transfer, { status: 201, statusText: 'Created' });
      await settle();

      await answerReads(verifiedVehicle, owner, [transfer, owner]);
      expect(notice()).toContain('Đã gửi yêu cầu chuyển nhượng.');
      expect(ownershipField()).toBe('Đã xác minh');
      expect(currentOwnerId()).toBe(OWNER);
      expect(recordStatus(transfer.id)).toBe('PENDING_VERIFICATION');
      expect(transferButton()).toBeNull();
      // The pending transfer may be withdrawn from the history.
      expect(
        el().querySelector(
          `.record[data-ownership-id="${transfer.id}"] button.withdraw`,
        ),
      ).not.toBeNull();
      expect(backend.match(isTransfer(ID))).toHaveLength(0);
    });

    it('disables the status changes while the transfer is being sent', async () => {
      await openWith();
      expect(statusButton('INACTIVE')?.disabled).toBe(false);
      const request = await sendTransfer();
      expect(statusButton('INACTIVE')?.disabled).toBe(true);
      request.flush(transfer, { status: 201, statusText: 'Created' });
      await settle();
      await answerReads(verifiedVehicle, owner, [transfer, owner]);
      expect(statusButton('INACTIVE')?.disabled).toBe(false);
    });
  });

  describe('refusals', () => {
    it('after 422 Ownership.ClaimPending, says why and reads everything again', async () => {
      await openWith();
      (await sendTransfer()).flush(
        {
          status: 422,
          errorCode: 'Ownership.ClaimPending',
          traceId: 'trace-3',
        },
        { status: 422, statusText: 'Unprocessable Entity' },
      );
      await settle();
      await answerReads(verifiedVehicle, owner, [transfer, owner]);
      expect(notice()).toContain(
        'Phương tiện đã có một yêu cầu sở hữu hoặc chuyển nhượng đang chờ xác minh.',
      );
      expect(notice()).toContain('trace-3');
      expect(transferButton()).toBeNull();
    });

    it('shows the vehicle as not found after a 404', async () => {
      await openWith();
      (await sendTransfer()).flush(
        { status: 404, errorCode: 'Vehicle.NotFound' },
        { status: 404, statusText: 'Not Found' },
      );
      await settle();
      expect(squash(el().textContent)).toContain('Không tìm thấy phương tiện');
    });
  });

  describe('an unknown outcome', () => {
    const reconcileButton = () =>
      el().querySelector<HTMLButtonElement>('.claim-notice button.reconcile');

    async function lostTransfer() {
      await openWith();
      (await sendTransfer()).flush(
        { status: 503, traceId: 'trace-5' },
        { status: 503, statusText: 'Service Unavailable' },
      );
      await settle();
      expect(transferButton()).toBeNull();
      // The automatic reload shows no transfer: still not proof.
      await answerReads(verifiedVehicle, owner, [owner]);
    }

    it('never resends, and offers nothing after the automatic reload', async () => {
      await lostTransfer();
      expect(notice()).toContain(
        'Chưa xác nhận được kết quả yêu cầu chuyển nhượng.',
      );
      expect(notice()).toContain('trace-5');
      expect(transferButton()).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(backend.match(isTransfer(ID))).toHaveLength(0);
    });

    it('offers it again once the requested reads show no transfer, without resending', async () => {
      await lostTransfer();
      reconcileButton()?.click();
      await settle();
      await answerReads(verifiedVehicle, owner, [owner]);
      expect(notice()).toBeNull();
      expect(transferButton()).not.toBeNull();
      expect(backend.match(isTransfer(ID))).toHaveLength(0);
    });

    it('shows the pending transfer and offers none when the requested reads find it', async () => {
      await lostTransfer();
      reconcileButton()?.click();
      await settle();
      await answerReads(verifiedVehicle, owner, [transfer, owner]);
      expect(notice()).toBeNull();
      expect(recordStatus(transfer.id)).toBe('PENDING_VERIFICATION');
      expect(transferButton()).toBeNull();
    });

    it('stays unknown when the requested history read fails', async () => {
      await lostTransfer();
      reconcileButton()?.click();
      await settle();
      await answerReads(verifiedVehicle, owner, { status: 403 });
      expect(notice()).toContain('Yêu cầu có thể đã được tạo.');
      expect(transferButton()).toBeNull();
    });

    it('keeps an unknown outcome across a reload that cut the transfer off', async () => {
      await openWith();
      const request = await sendTransfer();
      reloadVehicle();
      await settle();
      expect(request.cancelled).toBe(true);
      await answerReads(verifiedVehicle, owner, [owner]);
      expect(notice()).toContain(
        'Chưa xác nhận được kết quả yêu cầu chuyển nhượng.',
      );
      expect(transferButton()).toBeNull();
      expect(backend.match(isTransfer(ID))).toHaveLength(0);
    });

    it('shows no notice of it to another user', async () => {
      await openWith();
      const request = await sendTransfer();
      await signInForTest(aUser({ id: OTHER_USER }));
      await settle();
      expect(request.cancelled).toBe(true);
      for (const read of backend.match((r) => r.url.includes('/ownerships'))) {
        expect(read.cancelled).toBe(true);
      }
      (await pending(isMasterData, 'The master data')).flush(
        someVehicleMasterData(),
      );
      await answerReads(verifiedVehicle, owner, [owner]);
      expect(notice()).toBeNull();
      expect(transferButton()).not.toBeNull();
    });
  });

  describe('the states of a transfer', () => {
    const isWithdraw = (request: HttpRequest<unknown>) =>
      request.method === 'POST' &&
      request.url === `/api/vehicles/${ID}/ownerships/${transfer.id}/withdraw`;

    it('withdraws a pending transfer: CANCELLED and kept, the owner unchanged, a new transfer offered', async () => {
      await openWith(verifiedVehicle, owner, [transfer, owner]);
      expect(transferButton()).toBeNull();
      el()
        .querySelector<HTMLButtonElement>(
          `.record[data-ownership-id="${transfer.id}"] button.withdraw`,
        )
        ?.click();
      await settle();
      dialogButton('.confirm')?.click();
      await settle();
      const request = await pending(isWithdraw, 'The withdrawal');
      expect(request.request.body).toBeNull();
      const cancelled = { ...transfer, status: 'CANCELLED' as const };
      request.flush(cancelled);
      await settle();

      // Read again, the vehicle first: nothing applied before the answers.
      await answerReads(verifiedVehicle, owner, [cancelled, owner]);
      expect(recordStatus(transfer.id)).toBe('CANCELLED');
      expect(currentOwnerId()).toBe(OWNER);
      expect(ownershipField()).toBe('Đã xác minh');
      expect(currentCard()?.querySelector('.pending-transfer')).toBeNull();
      expect(transferButton()).not.toBeNull();
    });

    it('after the platform verified it, shows the new owner read; the permissions stay the vehicle’s', async () => {
      await openWith(verifiedVehicle, owner, [transfer, owner]);
      expect(currentOwnerId()).toBe(OWNER);
      expect(
        squash(currentCard()?.querySelector('.pending-transfer')?.textContent),
      ).toContain(BUYER);

      // Verified elsewhere; the page reads everything again.
      reloadVehicle();
      await settle();
      const verifiedTransfer = {
        ...transfer,
        status: 'VERIFIED' as const,
        verifiedAt: '2026-03-02T00:00:00+00:00',
      };
      const ended = {
        ...owner,
        status: 'ENDED' as const,
        ownershipEndDate: '2026-02-28',
      };
      // The vehicle answer no longer grants OWNERSHIP.MANAGE: no transfer,
      // whatever the history says.
      await answerReads(
        {
          ...verifiedVehicle,
          permissions: [VehiclePermissions.VehicleRead],
        },
        verifiedTransfer,
        [verifiedTransfer, ended],
      );
      expect(currentOwnerId()).toBe(BUYER);
      expect(recordStatus(transfer.id)).toBe('VERIFIED');
      expect(recordStatus(owner.id)).toBe('ENDED');
      expect(currentCard()?.querySelector('.pending-transfer')).toBeNull();
      expect(transferButton()).toBeNull();
    });

    it('reads the whole of a longer history before offering it', async () => {
      const older = Array.from({ length: 24 }, (_, i) =>
        aVehicleOwnership({
          id: `0193a8c0-0000-7000-8000-${(0x10000 + i).toString(16).padStart(12, '0')}`,
          vehicleId: ID,
          status: 'REJECTED',
          ownershipStartDate: '2025-01-01',
        }),
      );
      const all = [owner, ...older];
      await signInForTest(aUser());
      await harness.navigateByUrl(`/vehicles/${ID}`);
      await settle();
      (await pending(isMasterData, 'The master data')).flush(
        someVehicleMasterData(),
      );
      await settle();
      (await pending(isDetail(ID), 'The vehicle')).flush(verifiedVehicle);
      await settle();
      (await pending(isCurrent(ID), 'The current')).flush(owner);
      (await pending(isHistory(ID), 'The history')).flush(
        aPage(all.slice(0, 20), 1, 20, 25),
      );
      await settle();
      expect(transferButton()).toBeNull();
      const whole = await pending(
        (r) => isHistory(ID)(r) && r.params.get('pageSize') === '100',
        'The whole history',
      );
      expect(whole.request.params.get('page')).toBe('1');
      whole.flush(aPage(all, 1, 100, 25));
      await settle();
      expect(transferButton()).not.toBeNull();
    });
  });
});
