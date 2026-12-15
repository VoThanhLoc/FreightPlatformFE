import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthSession } from '@freight-platform/auth';
import {
  provideAuthTesting,
  respondToLogout,
  signInForTest,
} from '@freight-platform/auth/testing';
import { VehicleAgreement } from '@freight-platform/models';
import { aUser, aVehicleAgreement } from '@freight-platform/models/testing';
import { BreadcrumbLabels } from '@freight-platform/ui';
import { VehicleAgreementDetailPage } from './vehicle-agreement-detail-page';

const VEHICLE = '0193a8c0-0000-7000-8000-0000000000f1';
const AGREEMENT = '0193a8c0-0000-7000-8000-0000000000e1';
const OTHER = '0193a8c0-0000-7000-8000-0000000000e2';
const OWNER = '0193a8c0-0000-7000-8000-0000000000a1';
const OPERATOR_ORG = '0193a8c0-0000-7000-8000-0000000000c1';
const REVIEWER = '0193a8c0-0000-7000-8000-0000000000b9';
const DOC = '0193a8c0-0000-7000-8000-0000000000d1';

const active = aVehicleAgreement({
  id: AGREEMENT,
  vehicleId: VEHICLE,
  agreementType: 'LEASE',
  exclusiveRights: true,
  status: 'ACTIVE',
  startDate: '2026-01-01',
  endDate: '2026-12-31',
  agreementDocumentId: DOC,
  submittedAt: '2025-12-20T08:00:00+00:00',
  verifiedAt: '2025-12-22T09:30:00+00:00',
  verifiedByUserId: REVIEWER,
  createdAt: '2025-12-19T07:00:00+00:00',
  updatedAt: '2025-12-22T09:30:00+00:00',
  canTerminate: true,
});

const url = (agreement = AGREEMENT, vehicle = VEHICLE) =>
  `/api/vehicles/${vehicle}/operating-agreements/${agreement}`;
const isDetail =
  (agreement = AGREEMENT, vehicle = VEHICLE) =>
  (request: HttpRequest<unknown>) =>
    request.url === url(agreement, vehicle);

const isVehicleRead = (request: HttpRequest<unknown>) =>
  request.method === 'GET' && /^\/api\/vehicles\/[^/]+$/.test(request.url);

describe('VehicleAgreementDetailPage', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'vehicles', children: [] },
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
    // The vehicle is read alongside, for its permissions only (the submit
    // action has its own spec): left unanswered here.
    backend.match(isVehicleRead);
    backend.verify();
  });

  const el = () => harness.routeNativeElement as HTMLElement;
  const squash = (value: string | null | undefined) =>
    (value ?? '').replace(/\s+/g, ' ').trim();
  const text = (selector: string) =>
    squash(el().querySelector(selector)?.textContent);
  const section = (id: string) =>
    Object.fromEntries(
      Array.from(
        el().querySelectorAll(`section[data-section="${id}"] .field`),
      ).map((field) => [
        squash(field.querySelector('dt')?.textContent),
        squash(field.querySelector('dd')?.textContent),
      ]),
    );
  const sections = () =>
    Array.from(el().querySelectorAll<HTMLElement>('section[data-section]')).map(
      (s) => s.dataset['section'],
    );
  const button = (name: string) =>
    Array.from(el().querySelectorAll('button')).find(
      (b) => squash(b.textContent) === name,
    ) as HTMLButtonElement | undefined;
  const backLink = () =>
    el().querySelector<HTMLAnchorElement>('a.back') ?? undefined;

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  }

  async function detailRequest(
    agreement = AGREEMENT,
    vehicle = VEHICLE,
  ): Promise<TestRequest> {
    for (let tick = 0; tick < 50; tick++) {
      const [request, ...others] = backend.match(isDetail(agreement, vehicle));
      if (request) {
        expect(others).toHaveLength(0);
        return request;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    throw new Error('The agreement was not requested.');
  }

  async function open(
    agreement = AGREEMENT,
    state?: Record<string, unknown>,
    vehicle = VEHICLE,
  ) {
    await signInForTest(aUser({ id: OWNER }));
    if (state) {
      await harness.navigateByUrl('/vehicles');
      await TestBed.inject(Router).navigate(
        ['/vehicles', vehicle, 'agreements', agreement],
        { state },
      );
      harness.detectChanges();
    } else {
      await harness.navigateByUrl(
        `/vehicles/${vehicle}/agreements/${agreement}`,
      );
    }
    await settle();
  }

  async function openWith(agreement: VehicleAgreement) {
    await open(agreement.id);
    (await detailRequest(agreement.id)).flush(agreement);
    await settle();
  }

  async function fail(status: number, errorCode?: string) {
    (await detailRequest()).flush(
      { status, errorCode, traceId: 'trace-5' },
      { status, statusText: 'Error' },
    );
    await settle();
  }

  describe('a loaded agreement', () => {
    it('reads the agreement of this vehicle by both ids', async () => {
      await open();
      const request = await detailRequest();
      expect(request.request.method).toBe('GET');
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      request.flush(active);
      await settle();
      expect(text('h1')).toBe('Hợp đồng cho thuê xe');
    });

    it('shows every field the API returns, by section', async () => {
      await openWith(active);

      expect(sections()).toEqual([
        'terms',
        'owner',
        'operator',
        'verification',
        'record',
      ]);
      expect(text('fp-ui-status-tag')).toBe('Đang hiệu lực');
      expect(section('terms')).toEqual({
        'Loại hợp đồng': 'Cho thuê xe',
        'Quyền khai thác': 'Độc quyền',
        'Từ ngày': '1 thg 1, 2026',
        'Đến ngày': '31 thg 12, 2026',
        'Mã giấy tờ hợp đồng': DOC,
      });
      expect(section('owner')).toEqual({
        'Loại chủ xe': 'Cá nhân',
        'Mã người dùng': OWNER,
      });
      expect(section('operator')).toEqual({
        'Loại bên vận hành': 'Tổ chức',
        'Mã tổ chức': OPERATOR_ORG,
      });
      const verification = section('verification');
      expect(verification['Gửi xác minh lúc']).not.toBe('Không có');
      expect(verification['Xác minh lúc']).not.toBe('Không có');
      expect(verification['Người xác minh']).toBe(REVIEWER);
      expect(verification['Lý do từ chối']).toBeUndefined();
      const record = section('record');
      expect(record['Mã hợp đồng']).toBe(AGREEMENT);
      expect(record['Tạo lúc']).toBeTruthy();
      expect(record['Cập nhật lúc']).toBeTruthy();
    });

    it('shows a draft with what it does not have yet as "none"', async () => {
      await openWith(
        aVehicleAgreement({
          id: AGREEMENT,
          agreementType: 'SERVICE_CONTRACT',
          exclusiveRights: false,
          endDate: null,
        }),
      );
      expect(section('terms')).toMatchObject({
        'Quyền khai thác': 'Không độc quyền',
        'Đến ngày': 'Không thời hạn',
        'Mã giấy tờ hợp đồng': 'Không có',
      });
      expect(section('verification')).toEqual({
        'Gửi xác minh lúc': 'Không có',
        'Xác minh lúc': 'Không có',
        'Người xác minh': 'Không có',
      });
      expect(sections()).not.toContain('termination');
    });

    it('labels a rejection as such, with its reason', async () => {
      await openWith(
        aVehicleAgreement({
          id: AGREEMENT,
          status: 'REJECTED',
          verifiedAt: '2026-01-03T10:00:00+00:00',
          verifiedByUserId: REVIEWER,
          rejectionReason: 'Thiếu giấy tờ',
        }),
      );
      expect(text('fp-ui-status-tag')).toBe('Bị từ chối');
      const verification = section('verification');
      expect(verification['Từ chối lúc']).not.toBe('Không có');
      expect(verification['Người từ chối']).toBe(REVIEWER);
      expect(verification['Lý do từ chối']).toBe('Thiếu giấy tờ');
      expect(verification['Xác minh lúc']).toBeUndefined();
    });

    it('shows a termination, with or without a reason', async () => {
      await openWith(
        aVehicleAgreement({
          ...active,
          status: 'TERMINATED',
          terminatedAt: '2026-06-01T08:00:00+00:00',
          terminationReason: 'Hết nhu cầu',
          canTerminate: false,
        }),
      );
      expect(text('fp-ui-status-tag')).toBe('Đã chấm dứt');
      expect(section('termination')['Lý do chấm dứt']).toBe('Hết nhu cầu');
      expect(section('termination')['Chấm dứt lúc']).not.toBe('Không có');
    });

    it('shows an owner organization and a user operator by their ids only', async () => {
      await openWith(
        aVehicleAgreement({
          id: AGREEMENT,
          ownerType: 'ORGANIZATION',
          ownerUserId: null,
          ownerOrganizationId: OPERATOR_ORG,
          operatorType: 'USER',
          operatorUserId: OWNER,
          operatorOrganizationId: null,
        }),
      );
      expect(section('owner')).toEqual({
        'Loại chủ xe': 'Tổ chức',
        'Mã tổ chức': OPERATOR_ORG,
      });
      expect(section('operator')).toEqual({
        'Loại bên vận hành': 'Cá nhân',
        'Mã người dùng': OWNER,
      });
    });

    it('names the agreement by its type in the breadcrumb once loaded', async () => {
      await openWith(active);
      expect(
        TestBed.inject(BreadcrumbLabels)
          .labels()
          .get(`/vehicles/${VEHICLE}/agreements/${AGREEMENT}`),
      ).toBe('Cho thuê xe');
    });
  });

  describe('canTerminate', () => {
    it.each([
      [true, 'Bạn được phép chấm dứt hợp đồng này.', ['Chấm dứt hợp đồng']],
      [false, 'Bạn không thể chấm dứt hợp đồng này.', []],
    ])(
      'shows canTerminate=%s as the API computed it, offering termination only then',
      async (canTerminate, message, buttons) => {
        await openWith(aVehicleAgreement({ ...active, canTerminate }));
        const shown = el().querySelector<HTMLElement>('.termination');
        expect(squash(shown?.textContent)).toBe(message);
        expect(shown?.dataset['canTerminate']).toBe(String(canTerminate));
        // No other action (the vehicle answer is not given here).
        expect(
          Array.from(el().querySelectorAll('button')).map((b) =>
            squash(b.textContent),
          ),
        ).toEqual(buttons);
      },
    );

    it('takes it from the answer alone, never from the status', async () => {
      // An active agreement this caller may not end, and a draft they may.
      await openWith(
        aVehicleAgreement({ ...active, status: 'ACTIVE', canTerminate: false }),
      );
      expect(
        el().querySelector<HTMLElement>('.termination')?.dataset[
          'canTerminate'
        ],
      ).toBe('false');
    });
  });

  describe('the way back', () => {
    it('links to the vehicle’s agreements tab, with the list it was opened from', async () => {
      await open(AGREEMENT, {
        vehicleAgreementQuery: {
          agreementStatus: 'EXPIRED',
          agreementPage: '2',
        },
        vehicleListQuery: { status: 'ACTIVE' },
      });
      (await detailRequest()).flush(active);
      await settle();

      expect(backLink()?.getAttribute('href')).toBe(
        `/vehicles/${VEHICLE}?tab=agreements&agreementStatus=EXPIRED&agreementPage=2`,
      );
      expect(squash(backLink()?.textContent)).toBe(
        'Về hợp đồng của phương tiện',
      );
    });

    it('ignores what the API would refuse in that state', async () => {
      await open(AGREEMENT, {
        vehicleAgreementQuery: {
          agreementStatus: 'SIGNED',
          agreementPage: '-3',
        },
      });
      (await detailRequest()).flush(active);
      await settle();
      expect(backLink()?.getAttribute('href')).toBe(
        `/vehicles/${VEHICLE}?tab=agreements`,
      );
    });

    it('passes on the vehicle list to come back to', async () => {
      await open(AGREEMENT, { vehicleListQuery: { status: 'INACTIVE' } });
      (await detailRequest()).flush(active);
      await settle();

      backLink()?.click();
      await settle();
      const router = TestBed.inject(Router);
      expect(router.url).toBe(`/vehicles/${VEHICLE}?tab=agreements`);
      expect(
        router.lastSuccessfulNavigation()?.extras.state?.['vehicleListQuery'],
      ).toEqual({ status: 'INACTIVE' });
    });
  });

  describe('errors', () => {
    it('does not ask the API about ids that cannot be an agreement', async () => {
      await open('not-a-guid');
      expect(text('fp-ui-empty-state h2')).toBe(
        'Không tìm thấy hợp đồng khai thác',
      );
      await open(AGREEMENT, undefined, 'not-a-guid');
      expect(text('fp-ui-empty-state h2')).toBe(
        'Không tìm thấy hợp đồng khai thác',
      );
      expect(backend.match(() => true)).toHaveLength(0);
    });

    it.each(['Agreement.NotFound', 'Vehicle.NotFound'])(
      'explains a 404 %s without saying whether it exists',
      async (code) => {
        await open();
        await fail(404, code);
        expect(text('fp-ui-empty-state h2')).toBe(
          'Không tìm thấy hợp đồng khai thác',
        );
        expect(text('fp-ui-empty-state')).toContain(
          'không tồn tại hoặc bạn không có quyền truy cập',
        );
      },
    );

    it('explains a 403', async () => {
      await open();
      await fail(403, 'Vehicle.Forbidden');
      expect(text('fp-ui-empty-state h2')).toBe(
        'Không có quyền xem hợp đồng khai thác',
      );
    });

    it('shows the trace id of a server failure and reads again on retry', async () => {
      await open();
      await fail(503);
      expect(text('fp-ui-error-state')).toContain(
        'Không tải được hợp đồng khai thác',
      );
      expect(text('.trace')).toBe('Mã tham chiếu: trace-5');
      button('Thử lại')?.click();
      await settle();
      (await detailRequest()).flush(active);
      await settle();
      expect(text('h1')).toBe('Hợp đồng cho thuê xe');
    });
  });

  describe('changes', () => {
    it('never shows the previous agreement under another one’s URL', async () => {
      await openWith(active);
      await harness.navigateByUrl(`/vehicles/${VEHICLE}/agreements/${OTHER}`);
      await settle();
      expect(el().textContent).not.toContain(AGREEMENT);
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      (await detailRequest(OTHER)).flush(
        aVehicleAgreement({
          ...active,
          id: OTHER,
          agreementType: 'AFFILIATION',
        }),
      );
      await settle();
      expect(text('h1')).toBe('Hợp đồng liên kết khai thác');
    });

    it('drops the answer for an agreement left before it came', async () => {
      await open();
      const stale = await detailRequest();
      await harness.navigateByUrl(`/vehicles/${VEHICLE}/agreements/${OTHER}`);
      await settle();
      expect(stale.cancelled).toBe(true);
      (await detailRequest(OTHER)).flush(
        aVehicleAgreement({ ...active, id: OTHER }),
      );
      await settle();
    });

    it('clears the agreement at once on sign-out', async () => {
      await openWith(active);
      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();
      expect(el().textContent).not.toContain(OPERATOR_ORG);
      expect(el().querySelectorAll('section')).toHaveLength(0);
      await respondToLogout();
      await signedOut;
    });

    it('cancels a pending read on sign-out', async () => {
      await open();
      const pending = await detailRequest();
      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();
      expect(pending.cancelled).toBe(true);
      await respondToLogout();
      await signedOut;
    });

    it('reads the agreement again for another user, never showing the previous answer', async () => {
      await openWith(active);
      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await settle();
      expect(el().textContent).not.toContain(OPERATOR_ORG);
      await fail(404, 'Vehicle.NotFound');
      expect(text('fp-ui-empty-state h2')).toBe(
        'Không tìm thấy hợp đồng khai thác',
      );
    });
  });
});
