import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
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
import { VehicleAgreementPageQuery } from './vehicle-agreement-query';
import { VehicleAgreementsPanel } from './vehicle-agreements-panel';

const ID = '0193a8c0-0000-7000-8000-0000000000f1';
const OTHER_ID = '0193a8c0-0000-7000-8000-0000000000f2';
const USER = '0193a8c0-0000-7000-8000-0000000000a1';
const OPERATOR_ORG = '0193a8c0-0000-7000-8000-0000000000c1';
const OPERATOR_USER = '0193a8c0-0000-7000-8000-0000000000a9';

const lease = aVehicleAgreement({
  id: '0193a8c0-0000-7000-8000-0000000000e1',
  agreementType: 'LEASE',
  status: 'ACTIVE',
  startDate: '2026-01-01',
  endDate: '2026-12-31',
  submittedAt: '2025-12-20T08:00:00+00:00',
  verifiedAt: '2025-12-22T09:30:00+00:00',
  verifiedByUserId: '0193a8c0-0000-7000-8000-0000000000b9',
  canTerminate: true,
});
const service = aVehicleAgreement({
  id: '0193a8c0-0000-7000-8000-0000000000e2',
  agreementType: 'SERVICE_CONTRACT',
  operatorType: 'USER',
  operatorUserId: OPERATOR_USER,
  operatorOrganizationId: null,
  exclusiveRights: false,
  status: 'REJECTED',
  startDate: '2025-06-01',
  endDate: null,
  verifiedAt: '2025-06-03T10:00:00+00:00',
  rejectionReason: 'Thiếu giấy tờ',
});

@Component({
  imports: [VehicleAgreementsPanel],
  template: `
    @if (shown()) {
      <fp-vehicle-agreements-panel
        [vehicleId]="vehicleId()"
        [query]="query()"
        [navigationState]="state"
        (queryChange)="changes.push($event)"
      />
    }
  `,
})
class Host {
  readonly vehicleId = signal(ID);
  readonly query = signal<VehicleAgreementPageQuery>({
    status: null,
    page: 1,
  });
  readonly shown = signal(true);
  readonly state = { vehicleListQuery: { status: 'ACTIVE' } };
  readonly changes: VehicleAgreementPageQuery[] = [];
}

const isList = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' &&
  request.url === `/api/vehicles/${id}/operating-agreements`;

describe('VehicleAgreementsPanel', () => {
  let fixture: ComponentFixture<Host>;
  let backend: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideAuthTesting()],
    });
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  const el = () => fixture.nativeElement as HTMLElement;
  const host = () => fixture.componentInstance;
  const squash = (value: string | null | undefined) =>
    (value ?? '').replace(/\s+/g, ' ').trim();
  const card = () =>
    el().querySelector<HTMLElement>('[data-section="operating-agreements"]');
  const records = () =>
    Array.from(el().querySelectorAll<HTMLElement>('.record'));
  const fieldsOf = (root: Element | null) =>
    Object.fromEntries(
      Array.from(root?.querySelectorAll('.field') ?? []).map((field) => [
        squash(field.querySelector('dt')?.textContent),
        squash(field.querySelector('dd')?.textContent),
      ]),
    );
  const button = (name: string) =>
    Array.from(el().querySelectorAll('button')).find(
      (b) => squash(b.textContent) === name,
    ) as HTMLButtonElement | undefined;
  const select = () =>
    el().querySelector<HTMLSelectElement>('#fp-agreement-status');
  /** Picks a status in the filter, as a user would. */
  function pick(value: string) {
    const filter = select();
    if (!filter) {
      throw new Error('No status filter.');
    }
    filter.value = value;
    filter.dispatchEvent(new Event('change'));
  }

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      await fixture.whenStable();
    }
  }

  async function listRequest(id = ID): Promise<TestRequest> {
    for (let tick = 0; tick < 50; tick++) {
      const [request, ...others] = backend.match(isList(id));
      if (request) {
        expect(others).toHaveLength(0);
        return request;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    throw new Error('The agreement list was not requested.');
  }

  const params = (request: TestRequest) =>
    Object.fromEntries(
      request.request.params
        .keys()
        .map((key) => [key, request.request.params.get(key)]),
    );

  function reject(request: TestRequest, status: number, errorCode?: string) {
    request.flush(
      { status, errorCode, traceId: 'trace-7' },
      { status, statusText: 'Error' },
    );
  }

  async function open(query: VehicleAgreementPageQuery = FIRST) {
    await signInForTest(aUser({ id: USER }));
    fixture = TestBed.createComponent(Host);
    host().query.set(query);
    await settle();
  }

  async function openWith(
    items: readonly VehicleAgreement[],
    page = 1,
    totalCount = items.length,
  ) {
    await open({ status: null, page });
    (await listRequest()).flush(aPage(items, page, 20, totalCount));
    await settle();
  }

  const FIRST: VehicleAgreementPageQuery = { status: null, page: 1 };

  describe('the list', () => {
    it('asks for the first page of every status, with no parameters', async () => {
      await open();
      const request = await listRequest();
      expect(request.request.method).toBe('GET');
      expect(params(request)).toEqual({});
      expect(squash(card()?.textContent)).toContain(
        'Đang tải hợp đồng khai thác',
      );
      request.flush(aPage([lease, service], 1, 20));
      await settle();
      expect(records()).toHaveLength(2);
    });

    it('shows each agreement by type, status, operator id and dates', async () => {
      await openWith([lease, service]);

      const [first, second] = records();
      expect(first.dataset['status']).toBe('ACTIVE');
      expect(first.dataset['agreementType']).toBe('LEASE');
      expect(squash(first.querySelector('fp-ui-status-tag')?.textContent)).toBe(
        'Đang hiệu lực',
      );
      expect(squash(first.querySelector('.agreement-type')?.textContent)).toBe(
        'Cho thuê xe',
      );
      expect(fieldsOf(first)).toEqual({
        'Bên vận hành': 'Tổ chức',
        'Mã tổ chức vận hành': OPERATOR_ORG,
        'Từ ngày': '1 thg 1, 2026',
        'Đến ngày': '31 thg 12, 2026',
        'Tạo lúc': expect.any(String),
        'Xác minh lúc': expect.any(String),
      });

      expect(second.dataset['status']).toBe('REJECTED');
      const rejected = fieldsOf(second);
      expect(rejected['Bên vận hành']).toBe('Cá nhân');
      expect(rejected['Mã người dùng vận hành']).toBe(OPERATOR_USER);
      // No end date: open-ended, never "missing".
      expect(rejected['Đến ngày']).toBe('Không thời hạn');
      // A rejection sets the same review fields: labelled as a rejection.
      expect(rejected['Từ chối lúc']).toBeTruthy();
      expect(rejected['Xác minh lúc']).toBeUndefined();
    });

    it('shows ids only: no party name is made up', async () => {
      await openWith([lease]);
      const text = squash(card()?.textContent);
      expect(text).toContain(OPERATOR_ORG);
      expect(text).not.toMatch(/Tên|Công ty|Ông|Bà/);
    });

    it('labels every agreement status the API can answer with', async () => {
      const statuses = [
        ['DRAFT', 'Bản nháp'],
        ['PENDING_VERIFICATION', 'Chờ xác minh'],
        ['ACTIVE', 'Đang hiệu lực'],
        ['EXPIRED', 'Hết hạn'],
        ['TERMINATED', 'Đã chấm dứt'],
        ['REJECTED', 'Bị từ chối'],
      ] as const;
      await openWith(
        statuses.map(([status], index) =>
          aVehicleAgreement({
            id: `0193a8c0-0000-7000-8000-0000000001${10 + index}`,
            status,
          }),
        ),
      );
      expect(
        records().map((r) =>
          squash(r.querySelector('fp-ui-status-tag')?.textContent),
        ),
      ).toEqual(statuses.map(([, label]) => label));
    });

    it('offers no action on an agreement, whatever canTerminate says', async () => {
      await openWith([lease, service]);
      expect(lease.canTerminate).toBe(true);
      expect(card()?.querySelectorAll('button')).toHaveLength(0);
      expect(squash(card()?.textContent)).not.toMatch(/Chấm dứt|Gửi xác minh/);
    });

    it('links each agreement to its page by id, keeping the list to come back to', async () => {
      await openWith([lease]);
      const link = records()[0].querySelector<HTMLAnchorElement>('a.open');
      expect(link?.getAttribute('href')).toBe(`/agreements/${lease.id}`);
      expect(link?.getAttribute('aria-label')).toBe(
        'Xem chi tiết hợp đồng cho thuê xe từ ngày 1 thg 1, 2026',
      );
    });

    it('explains an empty list', async () => {
      await openWith([]);
      expect(
        squash(card()?.querySelector('fp-ui-empty-state')?.textContent),
      ).toContain('Chưa có hợp đồng khai thác');
      expect(el().querySelector('.pager')).toBeNull();
    });
  });

  describe('the status filter', () => {
    it('offers every status, with "all" selected by default', async () => {
      await openWith([lease]);
      expect(
        Array.from(select()?.options ?? []).map((o) => [
          o.value,
          squash(o.textContent),
        ]),
      ).toEqual([
        ['', 'Tất cả'],
        ['DRAFT', 'Bản nháp'],
        ['PENDING_VERIFICATION', 'Chờ xác minh'],
        ['ACTIVE', 'Đang hiệu lực'],
        ['EXPIRED', 'Hết hạn'],
        ['TERMINATED', 'Đã chấm dứt'],
        ['REJECTED', 'Bị từ chối'],
      ]);
      expect(select()?.value).toBe('');
    });

    it('reports another status with its first page, and nothing for the same one', async () => {
      await openWith([lease], 3, 60);
      pick('EXPIRED');
      pick('');
      expect(host().changes).toEqual([{ status: 'EXPIRED', page: 1 }]);
    });

    it('asks the API for the status given', async () => {
      await open({ status: 'TERMINATED', page: 1 });
      const request = await listRequest();
      expect(params(request)).toEqual({ status: 'TERMINATED' });
      request.flush(aPage([], 1, 20));
      await settle();
      expect(select()?.value).toBe('TERMINATED');
      // Filtered and empty: says so, and offers every status again.
      expect(squash(card()?.textContent)).toContain(
        'Không có hợp đồng phù hợp',
      );
      button('Xem tất cả hợp đồng')?.click();
      expect(host().changes).toEqual([FIRST]);
    });

    it('never shows another filter’s agreements while the new one loads', async () => {
      await openWith([lease, service]);
      host().query.set({ status: 'ACTIVE', page: 1 });
      await settle();
      expect(records()).toHaveLength(0);
      expect(squash(card()?.textContent)).toContain('Đang tải');
      const request = await listRequest();
      expect(params(request)).toEqual({ status: 'ACTIVE' });
      request.flush(aPage([lease], 1, 20));
      await settle();
      expect(records()).toHaveLength(1);
    });

    it('drops the answer for a filter left before it came', async () => {
      await open();
      const stale = await listRequest();
      host().query.set({ status: 'DRAFT', page: 1 });
      await settle();
      expect(stale.cancelled).toBe(true);
      const current = await listRequest();
      expect(params(current)).toEqual({ status: 'DRAFT' });
      current.flush(aPage([aVehicleAgreement()], 1, 20));
      await settle();
      expect(records().map((r) => r.dataset['status'])).toEqual(['DRAFT']);
    });

    it('explains a status the API refuses, offering every status instead of a retry', async () => {
      await open({ status: 'DRAFT', page: 1 });
      reject(await listRequest(), 400, 'Agreement.StatusInvalid');
      await settle();
      expect(squash(card()?.textContent)).toContain(
        'Trạng thái trong bộ lọc không hợp lệ.',
      );
      expect(button('Thử lại')).toBeUndefined();
      button('Xem tất cả hợp đồng')?.click();
      expect(host().changes).toEqual([FIRST]);
    });
  });

  describe('pages', () => {
    it('asks for the page given, and offers the pages around it', async () => {
      await open({ status: 'ACTIVE', page: 2 });
      const request = await listRequest();
      expect(params(request)).toEqual({ status: 'ACTIVE', page: '2' });
      request.flush(aPage([lease], 2, 20, 45));
      await settle();

      expect(squash(el().querySelector('.page-info')?.textContent)).toBe(
        'Trang 2 / 3',
      );
      button('Trang trước')?.click();
      button('Trang sau')?.click();
      expect(host().changes).toEqual([
        { status: 'ACTIVE', page: 1 },
        { status: 'ACTIVE', page: 3 },
      ]);
    });

    it('does not move past the first or the last page', async () => {
      await openWith([lease], 1, 30);
      expect(button('Trang trước')?.getAttribute('aria-disabled')).toBe('true');
      button('Trang trước')?.click();
      expect(host().changes).toEqual([]);
    });

    it('keeps the page shown, marked busy, while the next page of the same list loads', async () => {
      await openWith([lease], 1, 30);
      host().query.set({ status: null, page: 2 });
      await settle();

      expect(records()).toHaveLength(1);
      expect(el().querySelector('.results')?.getAttribute('aria-busy')).toBe(
        'true',
      );
      // Busy: a second click does not ask for yet another page.
      button('Trang sau')?.click();
      expect(host().changes).toEqual([]);

      (await listRequest()).flush(aPage([service], 2, 20, 30));
      await settle();
      expect(records().map((r) => r.dataset['status'])).toEqual(['REJECTED']);
      expect(el().querySelector('.results')?.hasAttribute('aria-busy')).toBe(
        false,
      );
    });

    it('offers the first page when the one asked for is past the last', async () => {
      await openWith([], 4, 30);
      expect(squash(card()?.textContent)).toContain(
        'Trang này không còn hợp đồng nào.',
      );
      button('Về trang đầu')?.click();
      expect(host().changes).toEqual([FIRST]);
    });
  });

  describe('errors', () => {
    it('explains a 403 as an expected restriction, without a retry', async () => {
      await open();
      reject(await listRequest(), 403, 'Vehicle.Forbidden');
      await settle();
      expect(squash(card()?.textContent)).toContain(
        'Không có quyền xem hợp đồng khai thác',
      );
      expect(button('Thử lại')).toBeUndefined();
    });

    it('explains a 404 and reads again on retry', async () => {
      await open();
      reject(await listRequest(), 404, 'Vehicle.NotFound');
      await settle();
      expect(squash(card()?.textContent)).toContain(
        'Không tìm thấy phương tiện hoặc bạn không còn quyền truy cập.',
      );
      button('Thử lại')?.click();
      await settle();
      (await listRequest()).flush(aPage([lease], 1, 20));
      await settle();
      expect(records()).toHaveLength(1);
    });

    it('shows the trace id of a server failure and reads again on retry', async () => {
      await open();
      reject(await listRequest(), 500);
      await settle();
      expect(squash(card()?.textContent)).toContain(
        'Không tải được hợp đồng khai thác',
      );
      expect(squash(card()?.querySelector('.trace')?.textContent)).toBe(
        'Mã tham chiếu: trace-7',
      );
      button('Thử lại')?.click();
      await settle();
      (await listRequest()).flush(aPage([], 1, 20));
      await settle();
      expect(squash(card()?.textContent)).toContain(
        'Chưa có hợp đồng khai thác',
      );
    });

    it('explains a page the API refuses', async () => {
      await open({ status: null, page: 100_000 });
      reject(await listRequest(), 400, 'Paging.Invalid');
      await settle();
      expect(squash(card()?.textContent)).toContain(
        'Trang danh sách hợp đồng được yêu cầu không hợp lệ.',
      );
    });
  });

  describe('vehicle and session changes', () => {
    it('never shows the previous vehicle’s agreements, and drops its answer', async () => {
      await openWith([lease]);
      host().vehicleId.set(OTHER_ID);
      await settle();
      expect(records()).toHaveLength(0);
      expect(squash(card()?.textContent)).toContain('Đang tải');
      (await listRequest(OTHER_ID)).flush(aPage([service], 1, 20));
      await settle();
      expect(records().map((r) => r.dataset['agreementId'])).toEqual([
        service.id,
      ]);
    });

    it('cancels the read of a vehicle left before it answered', async () => {
      await open();
      const stale = await listRequest();
      host().vehicleId.set(OTHER_ID);
      await settle();
      expect(stale.cancelled).toBe(true);
      (await listRequest(OTHER_ID)).flush(aPage([], 1, 20));
      await settle();
    });

    it('clears what it showed at once on sign-out, and cancels what is pending', async () => {
      await openWith([lease]);
      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();
      expect(records()).toHaveLength(0);
      expect(el().textContent).not.toContain(OPERATOR_ORG);
      await respondToLogout();
      await signedOut;
    });

    it('cancels a pending read on sign-out', async () => {
      await open();
      const pending = await listRequest();
      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();
      expect(pending.cancelled).toBe(true);
      await respondToLogout();
      await signedOut;
    });

    it('reads the list again for another user, never showing the previous one’s', async () => {
      await openWith([lease]);
      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await settle();
      expect(records()).toHaveLength(0);
      (await listRequest()).flush(aPage([service], 1, 20));
      await settle();
      expect(records().map((r) => r.dataset['agreementId'])).toEqual([
        service.id,
      ]);
    });

    it('cancels its read when it goes away', async () => {
      await open();
      const pending = await listRequest();
      host().shown.set(false);
      await settle();
      expect(pending.cancelled).toBe(true);
    });
  });
});
