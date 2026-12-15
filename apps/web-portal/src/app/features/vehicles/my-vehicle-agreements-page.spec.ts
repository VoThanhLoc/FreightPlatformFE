import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { convertToParamMap, provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthSession } from '@freight-platform/auth';
import {
  provideAuthTesting,
  respondToLogout,
  signInForTest,
} from '@freight-platform/auth/testing';
import { VehicleAgreement } from '@freight-platform/models';
import {
  aPage,
  aUser,
  aVehicleAgreement,
} from '@freight-platform/models/testing';
import {
  MY_VEHICLE_AGREEMENT_QUERY_STATE,
  myVehicleAgreementQueryParams,
  parseMyVehicleAgreementQuery,
  VEHICLE_AGREEMENT_LIST_DATA,
} from './my-vehicle-agreements-query';
import { MyVehicleAgreementsPage } from './my-vehicle-agreements-page';
import { VehicleAgreementDetailPage } from './vehicle-agreement-detail-page';
import { formatVehicleDate } from './vehicle-labels';

const VEHICLE_A = '0193a8c0-0000-7000-8000-0000000000f1';
const VEHICLE_B = '0193a8c0-0000-7000-8000-0000000000f2';
const OWNER = '0193a8c0-0000-7000-8000-0000000000a1';
const OPERATOR_ORG = '0193a8c0-0000-7000-8000-0000000000c1';

const lease = aVehicleAgreement({
  id: '0193a8c0-0000-7000-8000-0000000000e1',
  vehicleId: VEHICLE_A,
  vehicleCode: 'VH-00000000000A',
  licensePlate: '51C12345',
  ownerType: 'USER',
  ownerUserId: OWNER,
  operatorType: 'ORGANIZATION',
  operatorOrganizationId: OPERATOR_ORG,
  agreementType: 'LEASE',
  status: 'ACTIVE',
  startDate: '2026-01-01',
  endDate: '2026-12-31',
  canTerminate: true,
});
const service = aVehicleAgreement({
  id: '0193a8c0-0000-7000-8000-0000000000e2',
  vehicleId: VEHICLE_B,
  vehicleCode: 'VH-00000000000B',
  licensePlate: '60H99999',
  ownerType: 'ORGANIZATION',
  ownerUserId: null,
  ownerOrganizationId: OPERATOR_ORG,
  operatorType: 'USER',
  operatorUserId: OWNER,
  operatorOrganizationId: null,
  agreementType: 'SERVICE_CONTRACT',
  status: 'EXPIRED',
  startDate: '2025-03-01',
  endDate: null,
  canTerminate: false,
});

const isList = (request: HttpRequest<unknown>) =>
  request.url === '/api/vehicle-operating-agreements';

describe('MyVehicleAgreementsPage', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'vehicle-agreements', component: MyVehicleAgreementsPage },
          {
            path: 'vehicle-agreements/:vehicleId/:agreementId',
            children: [],
          },
          { path: 'login', children: [] },
        ]),
        provideAuthTesting(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  // Nothing but the list is ever read: no request per row.
  afterEach(() => backend.verify());

  const el = () => harness.routeNativeElement as HTMLElement;
  const squash = (value: string | null | undefined) =>
    (value ?? '').replace(/\s+/g, ' ').trim();
  const text = (selector: string) =>
    squash(el().querySelector(selector)?.textContent);
  const record = (agreement: VehicleAgreement) =>
    el().querySelector<HTMLElement>(
      `li.record[data-agreement-id="${agreement.id}"]`,
    );
  const fieldsOf = (agreement: VehicleAgreement) =>
    Object.fromEntries(
      Array.from(record(agreement)?.querySelectorAll('.field') ?? []).map(
        (field) => [
          squash(field.querySelector('dt')?.textContent),
          squash(field.querySelector('dd')?.textContent),
        ],
      ),
    );
  const ids = () =>
    Array.from(el().querySelectorAll<HTMLElement>('li.record')).map(
      (li) => li.dataset['agreementId'],
    );
  const select = (id: string) =>
    el().querySelector<HTMLSelectElement>(`#${id}`) as HTMLSelectElement;
  const buttonNamed = (name: string) =>
    Array.from(el().querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => squash(button.textContent) === name,
    );
  const router = () => TestBed.inject(Router);

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  }

  /** Waits for the one pending list request (the auth interceptor sends it asynchronously). */
  async function listRequest(): Promise<TestRequest> {
    for (let tick = 0; tick < 50; tick++) {
      const [request, ...others] = backend.match(isList);
      if (request) {
        expect(others).toHaveLength(0);
        return request;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    throw new Error('The agreement list was not requested.');
  }

  const paramsOf = (request: TestRequest) =>
    Object.fromEntries(
      request.request.params
        .keys()
        .map((key) => [key, request.request.params.get(key)]),
    );

  async function answer(
    items: readonly VehicleAgreement[],
    page = 1,
    totalCount = items.length,
  ) {
    const request = await listRequest();
    request.flush(aPage(items, page, 20, totalCount));
    await settle();
    return request;
  }

  async function fail(
    request: TestRequest,
    status: number,
    body: object = { status, traceId: 'trace-7' },
  ) {
    request.flush(body, { status, statusText: 'Error' });
    await settle();
  }

  async function open(path = '/vehicle-agreements') {
    await signInForTest(aUser({ id: OWNER }));
    await harness.navigateByUrl(path);
    await settle();
  }

  async function choose(id: string, value: string) {
    const element = select(id);
    element.value = value;
    element.dispatchEvent(new Event('change'));
    await settle();
  }

  describe('loading', () => {
    it('shows a loading state, then asks for the first page without filters', async () => {
      await open();

      expect(text('h1')).toBe('Hợp đồng của tôi');
      expect(text('fp-ui-loading-state')).toContain(
        'Đang tải hợp đồng khai thác',
      );
      const request = await listRequest();
      expect(request.request.method).toBe('GET');
      // The API's defaults (both roles, page 1, 20 a page): nothing sent.
      expect(paramsOf(request)).toEqual({});
      request.flush(aPage([lease], 1, 20));
      await settle();
      expect(el().querySelector('fp-ui-loading-state')).toBeNull();
    });

    it('sends the role, status and page kept in the URL, read leniently', async () => {
      await open('/vehicle-agreements?role=%20owner&status=active&page=2');

      const request = await listRequest();
      expect(paramsOf(request)).toEqual({
        role: 'OWNER',
        status: 'ACTIVE',
        page: '2',
      });
      request.flush(aPage([], 2, 20, 0));
      await settle();
      expect(select('fpp-my-agreement-role').value).toBe('OWNER');
      expect(select('fpp-my-agreement-status').value).toBe('ACTIVE');
    });

    it('never sends what the API would refuse', async () => {
      await open('/vehicle-agreements?role=ADMIN&status=SIGNED&page=-1');

      const request = await listRequest();
      expect(paramsOf(request)).toEqual({});
      request.flush(aPage([], 1, 20, 0));
      await settle();
    });
  });

  describe('a loaded list', () => {
    it('shows each agreement across vehicles, in the API’s order', async () => {
      await open();
      await answer([service, lease]);

      expect(ids()).toEqual([service.id, lease.id]);
      expect(text('.summary')).toBe('2 hợp đồng');
    });

    it('shows the status, type, vehicle and period of an agreement', async () => {
      await open();
      await answer([lease, service]);

      const row = record(lease);
      expect(row?.dataset['status']).toBe('ACTIVE');
      expect(squash(row?.querySelector('fp-ui-status-tag')?.textContent)).toBe(
        'Đang hiệu lực',
      );
      expect(squash(row?.querySelector('.agreement-type')?.textContent)).toBe(
        'Cho thuê xe',
      );
      expect(squash(row?.querySelector('.plate')?.textContent)).toBe(
        '51C12345',
      );
      expect(squash(row?.querySelector('.vehicle-code')?.textContent)).toBe(
        'VH-00000000000A',
      );
      expect(fieldsOf(lease)).toEqual({
        'Chủ xe': 'Cá nhân',
        'Bên vận hành': 'Tổ chức',
        'Từ ngày': formatVehicleDate('2026-01-01'),
        'Đến ngày': formatVehicleDate('2026-12-31'),
      });
      expect(fieldsOf(service)).toMatchObject({
        'Chủ xe': 'Tổ chức',
        'Bên vận hành': 'Cá nhân',
        'Đến ngày': 'Không thời hạn',
      });
      expect(
        squash(record(service)?.querySelector('fp-ui-status-tag')?.textContent),
      ).toBe('Hết hạn');
    });

    it('shows no party or vehicle ids', async () => {
      await open();
      await answer([lease, service]);

      const shown = el().textContent ?? '';
      for (const id of [OWNER, OPERATOR_ORG, VEHICLE_A, VEHICLE_B, lease.id]) {
        expect(shown).not.toContain(id);
      }
    });

    it('names the vehicle by its code when the API gives no plate', async () => {
      await open();
      await answer([{ ...lease, licensePlate: null }]);

      expect(squash(record(lease)?.querySelector('.plate')?.textContent)).toBe(
        'VH-00000000000A',
      );
      expect(record(lease)?.querySelector('.vehicle-code')).toBeNull();
    });
  });

  describe('termination', () => {
    it('says the agreement can be terminated exactly when the API says so', async () => {
      await open();
      await answer([lease, service]);

      expect(
        squash(record(lease)?.querySelector('.termination')?.textContent),
      ).toBe('Bạn có thể chấm dứt hợp đồng này trong trang chi tiết.');
      expect(record(service)?.querySelector('.termination')).toBeNull();
    });

    it('derives nothing from the status or the parties', async () => {
      await open();
      // Active, the reader on both sides: still not terminable for the API.
      // And a draft the API says may be terminated: offered.
      const draft = {
        ...service,
        status: 'DRAFT',
        canTerminate: true,
      } as const;
      await answer([{ ...lease, canTerminate: false }, draft]);
      expect(record(lease)?.querySelector('.termination')).toBeNull();
      expect(record(draft)?.querySelector('.termination')).not.toBeNull();
    });

    it('sends nothing from the list: termination stays on the agreement page', async () => {
      await open();
      await answer([lease]);

      expect(record(lease)?.querySelectorAll('button')).toHaveLength(0);
      // backend.verify() (afterEach): no request besides the list.
    });
  });

  describe('opening an agreement', () => {
    it('links each agreement to its page under this list, never to the vehicle', async () => {
      await open();
      await answer([lease]);

      const link = record(lease)?.querySelector<HTMLAnchorElement>('a.open');
      expect(link?.getAttribute('href')).toBe(
        `/vehicle-agreements/${VEHICLE_A}/${lease.id}`,
      );
      expect(link?.getAttribute('aria-label')).toBe(
        `Xem chi tiết hợp đồng cho thuê xe của xe 51C12345 từ ngày ${formatVehicleDate('2026-01-01')}`,
      );
      expect(el().querySelector('a[href^="/vehicles"]')).toBeNull();
    });

    it('passes on this list, to come back to it', async () => {
      await open('/vehicle-agreements?role=OPERATOR&page=2');
      await answer([lease], 2, 21);

      record(lease)?.querySelector<HTMLAnchorElement>('a.open')?.click();
      await settle();

      expect(router().url).toBe(`/vehicle-agreements/${VEHICLE_A}/${lease.id}`);
      expect(
        router().lastSuccessfulNavigation()?.extras.state?.[
          MY_VEHICLE_AGREEMENT_QUERY_STATE
        ],
      ).toEqual({ role: 'OPERATOR', page: '2' });
    });
  });

  describe('empty', () => {
    it('says there is no agreement at all', async () => {
      await open();
      await answer([]);

      expect(text('fp-ui-empty-state h2')).toBe('Chưa có hợp đồng khai thác');
      expect(el().querySelector('ol.records')).toBeNull();
      expect(el().querySelector('.summary')).toBeNull();
      expect(buttonNamed('Xóa bộ lọc')).toBeUndefined();
    });

    it('says nothing matches a filter, and clears it', async () => {
      await open('/vehicle-agreements?status=REJECTED');
      await answer([]);

      expect(text('fp-ui-empty-state h2')).toBe('Không có hợp đồng phù hợp');
      el()
        .querySelector<HTMLButtonElement>('fp-ui-empty-state button')
        ?.click();
      await settle();

      expect(router().url).toBe('/vehicle-agreements');
      expect(paramsOf(await answer([lease]))).toEqual({});
      expect(ids()).toEqual([lease.id]);
    });

    it('offers the first page when the page asked for is past the last one', async () => {
      await open('/vehicle-agreements?page=4');
      await answer([], 4, 3);

      expect(text('fp-ui-empty-state h2')).toBe(
        'Trang này không có hợp đồng nào',
      );
      buttonNamed('Về trang đầu')?.click();
      await settle();
      expect(router().url).toBe('/vehicle-agreements');
      expect(paramsOf(await answer([lease]))).toEqual({});
    });
  });

  describe('filters', () => {
    it('filters by role, from the first page', async () => {
      await open('/vehicle-agreements?page=3');
      await answer([lease], 3, 60);

      await choose('fpp-my-agreement-role', 'OWNER');

      expect(router().url).toBe('/vehicle-agreements?role=OWNER');
      expect(paramsOf(await answer([lease]))).toEqual({ role: 'OWNER' });
    });

    it('filters by status and offers clearing every filter', async () => {
      await open('/vehicle-agreements?role=OPERATOR');
      await answer([lease]);

      await choose('fpp-my-agreement-status', 'EXPIRED');
      expect(paramsOf(await answer([service]))).toEqual({
        role: 'OPERATOR',
        status: 'EXPIRED',
      });

      buttonNamed('Xóa bộ lọc')?.click();
      await settle();
      expect(router().url).toBe('/vehicle-agreements');
      expect(paramsOf(await answer([lease, service]))).toEqual({});
    });

    it('offers only the API’s roles and statuses', async () => {
      await open();
      await answer([lease]);

      const options = (id: string) =>
        Array.from(select(id).options).map((option) => option.value);
      expect(options('fpp-my-agreement-role')).toEqual([
        '',
        'OWNER',
        'OPERATOR',
      ]);
      expect(options('fpp-my-agreement-status')).toEqual([
        '',
        'DRAFT',
        'PENDING_VERIFICATION',
        'ACTIVE',
        'EXPIRED',
        'TERMINATED',
        'REJECTED',
      ]);
    });
  });

  describe('pages', () => {
    it('shows the pager only when there is more than one page', async () => {
      await open();
      await answer([lease]);
      expect(el().querySelector('nav.pager')).toBeNull();
    });

    it('moves between the API’s pages through the URL', async () => {
      await open();
      await answer([lease], 1, 45);

      expect(text('.page-info')).toBe('Trang 1 / 3');
      expect(buttonNamed('Trang trước')?.getAttribute('aria-disabled')).toBe(
        'true',
      );
      buttonNamed('Trang sau')?.click();
      await settle();
      expect(router().url).toBe('/vehicle-agreements?page=2');
      const second = await listRequest();
      expect(paramsOf(second)).toEqual({ page: '2' });

      // The previous page stays, marked busy, while the next one loads.
      expect(el().querySelector('.results')?.getAttribute('aria-busy')).toBe(
        'true',
      );
      expect(ids()).toEqual([lease.id]);
      second.flush(aPage([service], 2, 20, 45));
      await settle();

      expect(ids()).toEqual([service.id]);
      expect(el().querySelector('.results')?.hasAttribute('aria-busy')).toBe(
        false,
      );
      buttonNamed('Trang trước')?.click();
      await settle();
      expect(router().url).toBe('/vehicle-agreements');
      await answer([lease], 1, 45);
    });

    it('ignores the pager while a page loads', async () => {
      await open();
      await answer([lease], 1, 45);
      buttonNamed('Trang sau')?.click();
      await settle();
      const second = await listRequest();

      buttonNamed('Trang sau')?.click();
      await settle();

      expect(router().url).toBe('/vehicle-agreements?page=2');
      expect(backend.match(isList)).toHaveLength(0);
      second.flush(aPage([service], 2, 20, 45));
      await settle();
    });

    it('drops the request in flight for a newer one, and never shows its late answer', async () => {
      await open();
      await answer([lease], 1, 45);
      buttonNamed('Trang sau')?.click();
      await settle();
      const second = await listRequest();

      await choose('fpp-my-agreement-status', 'EXPIRED');

      expect(second.cancelled).toBe(true);
      const filtered = await answer([service]);
      expect(paramsOf(filtered)).toEqual({ status: 'EXPIRED' });
      expect(ids()).toEqual([service.id]);
    });
  });

  describe('errors', () => {
    it('shows a failure and reads again only when asked', async () => {
      await open();
      await fail(await listRequest(), 503);

      expect(text('fp-ui-error-state h2')).toBe(
        'Không tải được danh sách hợp đồng',
      );
      expect(text('.trace')).toBe('Mã tham chiếu: trace-7');
      expect(el().querySelector('ol.records')).toBeNull();
      expect(backend.match(isList)).toHaveLength(0);

      buttonNamed('Thử lại')?.click();
      await settle();
      await answer([lease]);
      expect(el().querySelector('fp-ui-error-state')).toBeNull();
      expect(ids()).toEqual([lease.id]);
    });

    it.each([
      [0, 'Thử lại'],
      [500, 'Thử lại'],
      [429, 'Thử lại'],
    ])('offers a retry after %i', async (status, retry) => {
      await open();
      await fail(await listRequest(), status);
      expect(buttonNamed(retry)).toBeDefined();
    });

    it('explains a refused filter and offers clearing it, not a retry', async () => {
      await open('/vehicle-agreements?role=OWNER');
      await fail(await listRequest(), 400, {
        status: 400,
        errorCode: 'Agreement.RoleInvalid',
      });

      expect(text('fp-ui-error-state p')).toContain(
        'Vai trò trong bộ lọc không hợp lệ.',
      );
      expect(buttonNamed('Thử lại')).toBeUndefined();
      el()
        .querySelector<HTMLButtonElement>('fp-ui-error-state button')
        ?.click();
      await settle();
      expect(router().url).toBe('/vehicle-agreements');
      await answer([lease]);
    });

    it('shows no technical detail of a failure', async () => {
      await open();
      await fail(await listRequest(), 500, {
        status: 500,
        detail: 'System.NullReferenceException at Freight.Api',
        traceId: 'trace-9',
      });
      expect(el().textContent).not.toContain('NullReferenceException');
    });

    it('keeps the filters usable after a failure', async () => {
      await open();
      await fail(await listRequest(), 503);

      await choose('fpp-my-agreement-status', 'ACTIVE');
      expect(paramsOf(await answer([lease]))).toEqual({ status: 'ACTIVE' });
      expect(el().querySelector('fp-ui-error-state')).toBeNull();
    });
  });

  describe('sign-out and change of user', () => {
    const other = () => aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' });

    it('clears the agreements at once and cancels what is pending', async () => {
      await open();
      await answer([lease]);
      await choose('fpp-my-agreement-status', 'ACTIVE');
      const pendingList = await listRequest();

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      expect(pendingList.cancelled).toBe(true);
      expect(el().querySelector('ol.records')).toBeNull();
      expect(el().textContent).not.toContain('51C12345');
      await respondToLogout();
      await signedOut;
    });

    it('never shows the previous user’s agreements to the next one', async () => {
      await open();
      await answer([lease]);

      await signInForTest(other());
      await settle();

      expect(record(lease)).toBeNull();
      expect(el().querySelector('.results')).toBeNull();
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      await answer([service]);
      expect(ids()).toEqual([service.id]);
    });

    it('drops the previous user’s request in flight', async () => {
      await open();
      const first = await listRequest();

      await signInForTest(other());
      await settle();

      expect(first.cancelled).toBe(true);
      await answer([service]);
      expect(ids()).toEqual([service.id]);
    });
  });

  describe('accessibility and layout', () => {
    it('labels the filters, the list, the pager and each link', async () => {
      await open();
      await answer([lease, service], 1, 45);

      for (const id of ['fpp-my-agreement-role', 'fpp-my-agreement-status']) {
        expect(el().querySelector(`label[for="${id}"]`)).not.toBeNull();
      }
      expect(el().querySelector('ol.records')?.getAttribute('aria-label')).toBe(
        'Hợp đồng khai thác của tôi',
      );
      expect(el().querySelector('nav.pager')?.getAttribute('aria-label')).toBe(
        'Phân trang hợp đồng',
      );
      expect(text('.summary')).toBe('45 hợp đồng');
      expect(el().querySelector('.summary')?.getAttribute('aria-live')).toBe(
        'polite',
      );
      for (const link of Array.from(el().querySelectorAll('a.open'))) {
        expect(link.getAttribute('aria-label')).toMatch(/^Xem chi tiết/);
      }
      // Icons are decoration only.
      for (const icon of Array.from(el().querySelectorAll('i.pi'))) {
        expect(icon.getAttribute('aria-hidden')).toBe('true');
      }
    });

    it('lays each agreement out as a list item, not a wide table', async () => {
      await open();
      await answer([lease]);

      expect(el().querySelector('table')).toBeNull();
      expect(record(lease)?.tagName).toBe('LI');
      expect(record(lease)?.querySelector('dl.fields')).not.toBeNull();
    });
  });
});

describe('the agreement page under "my agreements"', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  const detailUrl = `/api/vehicles/${VEHICLE_A}/operating-agreements/${lease.id}`;
  const isVehicleRead = (request: HttpRequest<unknown>) =>
    request.method === 'GET' && request.url === `/api/vehicles/${VEHICLE_A}`;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'vehicle-agreements', children: [] },
          {
            path: 'vehicle-agreements/:vehicleId/:agreementId',
            data: { [VEHICLE_AGREEMENT_LIST_DATA]: 'mine' },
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

  afterEach(() => backend.verify());

  const el = () => harness.routeNativeElement as HTMLElement;
  const squash = (value: string | null | undefined) =>
    (value ?? '').replace(/\s+/g, ' ').trim();
  const backLink = () => el().querySelector<HTMLAnchorElement>('a.back');

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  }

  async function pending(
    matches: (request: HttpRequest<unknown>) => boolean,
  ): Promise<TestRequest> {
    for (let tick = 0; tick < 50; tick++) {
      const [request] = backend.match(matches);
      if (request) {
        return request;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    throw new Error('Not requested.');
  }

  async function open(state?: Record<string, unknown>) {
    await signInForTest(aUser({ id: OWNER }));
    await harness.navigateByUrl('/vehicle-agreements');
    await TestBed.inject(Router).navigate(
      ['/vehicle-agreements', VEHICLE_A, lease.id],
      { state },
    );
    await settle();
  }

  it('reads the agreement without the vehicle, and links back to the list it came from', async () => {
    await open({
      [MY_VEHICLE_AGREEMENT_QUERY_STATE]: { role: 'OWNER', page: '2' },
    });
    (await pending((r) => r.url === detailUrl)).flush(lease);
    // The reader cannot open the vehicle itself.
    (await pending(isVehicleRead)).flush(
      { status: 404, errorCode: 'Vehicle.NotFound' },
      { status: 404, statusText: 'Not Found' },
    );
    await settle();

    expect(squash(el().querySelector('h1')?.textContent)).toBe(
      'Hợp đồng cho thuê xe',
    );
    expect(backLink()?.getAttribute('href')).toBe(
      '/vehicle-agreements?role=OWNER&page=2',
    );
    expect(squash(backLink()?.textContent)).toBe('Về hợp đồng của tôi');
    expect(el().querySelector('a[href^="/vehicles"]')).toBeNull();
    // Termination is the same workflow, offered from the agreement's flag.
    expect(
      Array.from(el().querySelectorAll('button')).map((b) =>
        squash(b.textContent),
      ),
    ).toEqual(['Chấm dứt hợp đồng']);
  });

  it('links back to the unfiltered list when opened directly', async () => {
    await open();
    (await pending((r) => r.url === detailUrl)).flush({
      ...lease,
      canTerminate: false,
    });
    (await pending(isVehicleRead)).flush(
      { status: 404, errorCode: 'Vehicle.NotFound' },
      { status: 404, statusText: 'Not Found' },
    );
    await settle();

    expect(backLink()?.getAttribute('href')).toBe('/vehicle-agreements');
    expect(el().querySelectorAll('button')).toHaveLength(0);
  });
});

describe('parseMyVehicleAgreementQuery', () => {
  const parse = (params: Record<string, string>) =>
    parseMyVehicleAgreementQuery(convertToParamMap(params));

  it('defaults to both roles, every status, page 1', () => {
    expect(parse({})).toEqual({ role: null, status: null, page: 1 });
  });

  it('accepts codes in any case, padded', () => {
    expect(
      parse({ role: ' operator ', status: 'pending_verification', page: '7' }),
    ).toEqual({ role: 'OPERATOR', status: 'PENDING_VERIFICATION', page: 7 });
  });

  it.each([['0'], ['-2'], ['1.5'], ['abc'], ['100001']])(
    'falls back to page 1 for %s',
    (page) => {
      expect(parse({ page }).page).toBe(1);
    },
  );

  it('ignores roles and statuses the API does not know', () => {
    expect(parse({ role: 'MANAGER', status: 'SIGNED' })).toEqual({
      role: null,
      status: null,
      page: 1,
    });
  });

  it('writes the defaults out of the URL', () => {
    expect(
      myVehicleAgreementQueryParams({ role: null, status: null, page: 1 }),
    ).toEqual({});
    expect(
      myVehicleAgreementQueryParams({
        role: 'OWNER',
        status: 'ACTIVE',
        page: 3,
      }),
    ).toEqual({ role: 'OWNER', status: 'ACTIVE', page: '3' });
  });
});
