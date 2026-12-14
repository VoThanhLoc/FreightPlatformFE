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
  respondToLogout,
  signInForTest,
} from '@freight-platform/auth/testing';
import {
  Vehicle,
  VehicleAgreement,
  VehiclePermissions,
} from '@freight-platform/models';
import {
  aUser,
  aVehicle,
  aVehicleAgreement,
} from '@freight-platform/models/testing';
import { VehicleAgreementDetailPage } from './vehicle-agreement-detail-page';

const VEHICLE = '0193a8c0-0000-7000-8000-0000000000f1';
const AGREEMENT = '0193a8c0-0000-7000-8000-0000000000e1';
const OWNER = '0193a8c0-0000-7000-8000-0000000000a1';

const draft = aVehicleAgreement({
  id: AGREEMENT,
  vehicleId: VEHICLE,
  agreementType: 'LEASE',
  status: 'DRAFT',
  startDate: '2026-01-01',
  endDate: null,
  submittedAt: null,
  canTerminate: true,
});
const pending: VehicleAgreement = {
  ...draft,
  status: 'PENDING_VERIFICATION',
  submittedAt: '2026-01-02T08:00:00+00:00',
};
const manager = aVehicle({
  id: VEHICLE,
  status: 'ACTIVE',
  permissions: [
    VehiclePermissions.AgreementRead,
    VehiclePermissions.AgreementManage,
  ],
});

const detailUrl = `/api/vehicles/${VEHICLE}/operating-agreements/${AGREEMENT}`;
const submitUrl = `${detailUrl}/submit`;
const isDetail = (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === detailUrl;
const isVehicleRead = (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/vehicles/${VEHICLE}`;
const isSubmit = (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === submitUrl;

describe('VehicleAgreementDetailPage — submit for verification', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'vehicles/:vehicleId', children: [] },
          {
            path: 'vehicles/:vehicleId/agreements/:agreementId',
            component: VehicleAgreementDetailPage,
          },
          { path: 'login', children: [] },
        ]),
        provideAuthTesting(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    backend.verify();
    document.body
      .querySelectorAll('.p-dialog-mask')
      .forEach((mask) => mask.remove());
  });

  const el = () => harness.routeNativeElement as HTMLElement;
  const squash = (value: string | null | undefined) =>
    (value ?? '').replace(/\s+/g, ' ').trim();
  const submitButton = () =>
    el().querySelector<HTMLButtonElement>('button.submit-agreement');
  const notice = () => el().querySelector<HTMLElement>('[data-notice]');
  const dialog = () =>
    document.querySelector<HTMLElement>('fp-ui-confirm-dialog .p-dialog');
  const dialogButton = (selector: '.confirm' | '.cancel') =>
    dialog()?.querySelector<HTMLButtonElement>(`button${selector}`) ?? null;

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  }

  async function one(
    match: (request: HttpRequest<unknown>) => boolean,
    what: string,
  ): Promise<TestRequest> {
    for (let tick = 0; tick < 50; tick++) {
      const [request, ...others] = backend.match(match);
      if (request) {
        expect(others).toHaveLength(0);
        return request;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    throw new Error(`${what} was not requested.`);
  }

  /** Answers the two reads the page makes (agreement, vehicle). */
  async function answerReads(
    agreement: VehicleAgreement,
    vehicle: Vehicle | number = manager,
  ) {
    (await one(isDetail, 'The agreement')).flush(agreement);
    const vehicleRead = await one(isVehicleRead, 'The vehicle');
    if (typeof vehicle === 'number') {
      vehicleRead.flush(
        { status: vehicle, errorCode: 'Vehicle.NotFound' },
        { status: vehicle, statusText: 'Error' },
      );
    } else {
      vehicleRead.flush(vehicle);
    }
    await settle();
  }

  async function open(
    agreement: VehicleAgreement = draft,
    vehicle: Vehicle | number = manager,
  ) {
    await signInForTest(aUser({ id: OWNER }));
    await harness.navigateByUrl(`/vehicles/${VEHICLE}/agreements/${AGREEMENT}`);
    await settle();
    await answerReads(agreement, vehicle);
  }

  /** Clicks Submit, then confirms: returns the one submit request. */
  async function confirm(): Promise<TestRequest> {
    submitButton()?.click();
    await settle();
    dialogButton('.confirm')?.click();
    await settle();
    return one(isSubmit, 'The submit');
  }

  function refuse(request: TestRequest, status: number, errorCode: string) {
    request.flush(
      { status, errorCode, traceId: 'trace-9' },
      { status, statusText: 'Error' },
    );
  }

  describe('who is offered the action', () => {
    it('is offered for a draft when the vehicle grants AGREEMENT.MANAGE', async () => {
      await open();
      expect(squash(submitButton()?.textContent)).toBe('Gửi xác minh');
    });

    it.each<[string, VehicleAgreement, Vehicle | number]>([
      [
        'read permission only',
        draft,
        aVehicle({
          id: VEHICLE,
          permissions: [VehiclePermissions.AgreementRead],
        }),
      ],
      [
        'no permissions at all, whatever the relation',
        draft,
        aVehicle({ id: VEHICLE, relation: 'MANAGER', permissions: [] }),
      ],
      ['an agreement that is no longer a draft', pending, manager],
      [
        'a decommissioned vehicle',
        draft,
        { ...manager, status: 'DECOMMISSIONED' },
      ],
      ['a vehicle that cannot be read', draft, 404],
    ])('is not offered with %s', async (_, agreement, vehicle) => {
      await open(agreement, vehicle);
      expect(el().querySelector('h1')).not.toBeNull();
      expect(submitButton()).toBeNull();
    });
  });

  describe('confirming', () => {
    it('asks first, and cancelling sends nothing', async () => {
      await open();
      submitButton()?.click();
      await settle();
      expect(squash(dialog()?.textContent)).toContain(
        'Gửi hợp đồng để xác minh?',
      );
      dialogButton('.cancel')?.click();
      await settle();
      expect(dialog()).toBeNull();
      expect(backend.match(isSubmit)).toHaveLength(0);
    });

    it('sends one POST without a body, and a second click sends nothing', async () => {
      await open();
      const request = await confirm();
      expect(request.request.body).toBeNull();
      dialogButton('.confirm')?.click();
      submitButton()?.click();
      await settle();
      expect(backend.match(isSubmit)).toHaveLength(0);
      expect(submitButton()?.disabled).toBe(true);
      request.flush(pending);
      await settle();
      await answerReads(pending);
    });
  });

  describe('success', () => {
    it('shows the submitted agreement, then reads it and the vehicle again', async () => {
      await open();
      (await confirm()).flush(pending);
      await settle();
      expect(dialog()).toBeNull();
      expect(notice()?.dataset['notice']).toBe('submitted');
      expect(squash(notice()?.textContent)).toBe(
        'Đã gửi hợp đồng để quản trị viên nền tảng xác minh.',
      );
      expect(squash(el().querySelector('fp-ui-status-tag')?.textContent)).toBe(
        'Chờ xác minh',
      );
      await answerReads(pending);
      expect(submitButton()).toBeNull();
      expect(notice()?.dataset['notice']).toBe('submitted');
    });
  });

  describe('refusals', () => {
    it.each([
      [
        422,
        'Agreement.OwnerChanged',
        'Bản nháp này do chủ sở hữu trước của phương tiện lập. Chủ sở hữu đã thay đổi nên không thể gửi bản nháp này; vui lòng tạo hợp đồng mới.',
      ],
      [
        422,
        'Agreement.Conflict',
        'Một hợp đồng khai thác đang có hiệu lực của phương tiện đã cấp quyền khai thác không tương thích (độc quyền) trong khoảng thời gian trùng với hợp đồng này. Hợp đồng chưa được gửi.',
      ],
      [
        422,
        'Agreement.NotDraft',
        'Hợp đồng không còn là bản nháp (có thể đã được gửi), nên không thể gửi lại.',
      ],
      [
        422,
        'Agreement.AlreadyEnded',
        'Ngày kết thúc của hợp đồng đã qua nên không thể gửi để xác minh.',
      ],
      [
        422,
        'Vehicle.Decommissioned',
        'Phương tiện đã được thanh lý nên không thể gửi hợp đồng để xác minh.',
      ],
      [
        409,
        'Vehicle.ConcurrentModification',
        'Phương tiện vừa được thay đổi bởi một thao tác khác nên hợp đồng chưa được gửi. Thông tin đã được tải lại; vui lòng kiểm tra rồi thử lại.',
      ],
      [
        403,
        'Vehicle.Forbidden',
        'Bạn không có quyền gửi hợp đồng này để xác minh. Hợp đồng chưa được gửi.',
      ],
    ])(
      '%i %s: explains it, sends nothing again, and reads everything again',
      async (status, code, message) => {
        await open();
        refuse(await confirm(), status, code);
        await settle();
        expect(notice()?.dataset['notice']).toBe('refused');
        expect(squash(notice()?.querySelector('p')?.textContent)).toBe(message);
        expect(squash(notice()?.textContent)).toContain('trace-9');
        await answerReads(draft);
        expect(backend.match(isSubmit)).toHaveLength(0);
        expect(notice()?.dataset['notice']).toBe('refused');
      },
    );
  });

  describe('an unknown outcome', () => {
    it('reads the agreement instead of sending again: submitted', async () => {
      await open();
      (await confirm()).error(new ProgressEvent('error'));
      await settle();
      expect(notice()?.dataset['notice']).toBe('checking');
      (await one(isDetail, 'The check')).flush(pending);
      await settle();
      expect(backend.match(isSubmit)).toHaveLength(0);
      expect(notice()?.dataset['notice']).toBe('submitted');
      expect(squash(notice()?.textContent)).toContain('đã đọc lại hợp đồng');
    });

    it('reads the agreement after a 5xx: still a draft, so the user may send it', async () => {
      await open();
      refuse(await confirm(), 503, 'Service.Unavailable');
      await settle();
      (await one(isDetail, 'The check')).flush(draft);
      await settle();
      expect(backend.match(isSubmit)).toHaveLength(0);
      expect(notice()?.dataset['notice']).toBe('still-draft');
      expect(squash(notice()?.textContent)).toContain('trace-9');
      expect(submitButton()?.disabled).toBe(false);
    });

    it('asks the user to check when even the read fails, and checks again on request', async () => {
      await open();
      (await confirm()).error(new ProgressEvent('error'));
      await settle();
      (await one(isDetail, 'The check')).error(new ProgressEvent('error'));
      await settle();
      expect(notice()?.dataset['notice']).toBe('unknown');
      expect(squash(notice()?.textContent)).toContain(
        'Hợp đồng có thể đã được gửi',
      );
      notice()?.querySelector<HTMLButtonElement>('button')?.click();
      await settle();
      (await one(isDetail, 'The second check')).flush(pending);
      await settle();
      expect(backend.match(isSubmit)).toHaveLength(0);
      expect(notice()?.dataset['notice']).toBe('submitted');
    });
  });

  describe('the session moving on', () => {
    it('drops a pending submit on sign-out, showing nothing of it', async () => {
      await open();
      const request = await confirm();
      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();
      expect(request.cancelled).toBe(true);
      expect(dialog()).toBeNull();
      expect(notice()).toBeNull();
      await respondToLogout();
      await signedOut;
    });

    it('never shows the previous user’s submit answer to another user', async () => {
      await open();
      const request = await confirm();
      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await settle();
      expect(request.cancelled).toBe(true);
      expect(notice()).toBeNull();
      await answerReads(draft, aVehicle({ id: VEHICLE, permissions: [] }));
      expect(submitButton()).toBeNull();
      expect(notice()).toBeNull();
    });
  });
});
