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
  respondTo,
  respondToLogout,
  signInForTest,
} from '@freight-platform/auth/testing';
import { Vehicle } from '@freight-platform/models';
import {
  aUser,
  aVehicle,
  MANAGER_VEHICLE_PERMISSIONS,
  READ_VEHICLE_PERMISSIONS,
  someTokens,
  someVehicleMasterData,
} from '@freight-platform/models/testing';
import { BreadcrumbLabels } from '@freight-platform/ui';
import { VehicleDetailPage } from './vehicle-detail-page';
import { VehicleSavedNotice } from './vehicle-saved-notice';

const ID = '0193a8c0-0000-7000-8000-0000000000f1';
const OTHER_ID = '0193a8c0-0000-7000-8000-0000000000f2';

/** Every optional field set, with a trailer. */
const full = aVehicle({
  id: ID,
  vehicleCode: 'VH-00000000F001',
  licensePlate: '51C12345',
  vehicleType: 'TRUCK',
  bodyType: 'BOX',
  manufacturer: 'Hino',
  model: 'FL8JT7A',
  manufactureYear: 2022,
  color: 'Trắng',
  designGrossWeight: 15000,
  payloadCapacity: 8250.5,
  length: 9.5,
  width: 2.45,
  height: 3.2,
  volume: 52.75,
  hasTrailer: true,
  trailerType: 'SEMI_TRAILER',
  trailerGrossWeight: 12000,
  transmissionType: 'AUTOMATED_MANUAL',
  specialVehicleType: 'HAZARDOUS_GOODS',
  status: 'INACTIVE',
  ownershipStatus: 'VERIFIED',
  relation: 'OPERATOR',
  createdAt: '2026-11-02T03:04:00+00:00',
  updatedAt: '2026-12-01T08:30:00+00:00',
});
/** Only the required fields, no trailer. */
const bare = aVehicle({
  id: ID,
  licensePlate: '29A00001',
  vehicleType: 'TRACTOR',
  bodyType: null,
  ownershipStatus: 'NOT_VERIFIED',
});

const isDetail = (id: string) => (request: HttpRequest<unknown>) =>
  request.url === `/api/vehicles/${id}`;
const isOwnership = (request: HttpRequest<unknown>) =>
  request.url.includes('/ownerships');
const isMasterData = (request: HttpRequest<unknown>) =>
  request.url === '/api/vehicle-types';

describe('VehicleDetailPage', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'vehicles', children: [] },
          { path: 'vehicles/:vehicleId', component: VehicleDetailPage },
          { path: 'vehicles/:vehicleId/edit', children: [] },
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
  const text = (selector: string) =>
    el().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
  const url = () => TestBed.inject(Router).url;
  /** The fields of a section as label → shown text. */
  const section = (id: string) =>
    Object.fromEntries(
      Array.from(
        el().querySelectorAll(`section[data-section="${id}"] .field`),
      ).map((field) => [
        field.querySelector('dt')?.textContent?.trim(),
        field.querySelector('dd')?.textContent?.replace(/\s+/g, ' ').trim(),
      ]),
    );
  const buttonNamed = (name: string) =>
    Array.from(el().querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.replace(/\s+/g, ' ').trim() === name,
    );
  const backLink = () =>
    Array.from(el().querySelectorAll<HTMLAnchorElement>('a')).find((link) =>
      link.textContent?.includes('Về danh sách phương tiện'),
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
  const detailRequest = (id = ID) => pending(isDetail(id), 'The vehicle');

  async function answer(vehicle: Vehicle, id = ID) {
    const request = await detailRequest(id);
    request.flush(vehicle);
    await settle();
    return request;
  }

  async function answerMasterData() {
    (await pending(isMasterData, 'The master data')).flush(
      someVehicleMasterData(),
    );
    await settle();
  }

  async function fail(
    status: number,
    body: object = { status, traceId: 'trace-9' },
  ) {
    (await detailRequest()).flush(body, { status, statusText: 'Error' });
    await settle();
  }

  async function open(id = ID, state?: Record<string, unknown>) {
    await signInForTest(aUser());
    if (state) {
      await harness.navigateByUrl('/vehicles');
      await TestBed.inject(Router).navigate(['/vehicles', id], { state });
      harness.detectChanges();
    } else {
      await harness.navigateByUrl(`/vehicles/${id}`);
    }
    await settle();
  }

  /** Opens the vehicle with the master data answered. */
  async function openLoaded(vehicle: Vehicle = full) {
    await open();
    await answerMasterData();
    await answer(vehicle);
  }

  describe('a loaded vehicle', () => {
    it('requests the vehicle by its id and heads the page with its plate', async () => {
      await open();
      await answerMasterData();
      const request = await detailRequest();
      expect(request.request.method).toBe('GET');
      expect(text('fp-ui-loading-state')).toContain('Đang tải');

      request.flush(full);
      await settle();
      expect(text('h1')).toBe('51C12345');
    });

    it('shows the general information with names and labels', async () => {
      await openLoaded();

      expect(section('general')).toEqual({
        'Mã xe': 'VH-00000000F001',
        'Biển số': '51C12345',
        'Loại xe': 'Xe tải',
        'Loại thùng': 'Thùng kín',
        'Trạng thái': 'Ngừng hoạt động',
        'Xác minh sở hữu': 'Đã xác minh',
        'Quan hệ của bạn': 'Vận hành',
        'Ngày tạo': expect.stringMatching(/2026/),
        'Cập nhật lần cuối': expect.stringMatching(/2026/),
      });
      const tags = el().querySelectorAll(
        'section[data-section="general"] fp-ui-status-tag .p-tag',
      );
      expect(tags[0].className).toContain('p-tag-warn');
      expect(tags[1].className).toContain('p-tag-success');
    });

    it('shows the specification, Vietnamese labels for the coded values', async () => {
      await openLoaded();

      expect(section('specification')).toEqual({
        'Hãng sản xuất': 'Hino',
        'Mẫu xe': 'FL8JT7A',
        'Năm sản xuất': '2022',
        'Màu sơn': 'Trắng',
        'Hộp số': 'Số sàn tự động (AMT)',
        'Loại xe chuyên dùng': 'Chở hàng nguy hiểm',
      });
    });

    it('formats weights and dimensions with Vietnamese separators and units', async () => {
      await openLoaded();

      expect(section('dimensions')).toEqual({
        'Khối lượng toàn bộ thiết kế': '15.000 kg',
        'Tải trọng': '8.250,5 kg',
        'Chiều dài': '9,5 m',
        'Chiều rộng': '2,45 m',
        'Chiều cao': '3,2 m',
        'Thể tích thùng': '52,75 m³',
      });
    });

    it('shows the trailer type and weight when there is a trailer', async () => {
      await openLoaded();

      expect(section('trailer')).toEqual({
        'Có rơ moóc': 'Có',
        'Loại rơ moóc': 'Sơ mi rơ moóc',
        'Khối lượng rơ moóc': '12.000 kg',
      });
    });

    it('hides the trailer details when there is no trailer', async () => {
      await openLoaded(bare);

      expect(section('trailer')).toEqual({ 'Có rơ moóc': 'Không' });
    });

    it('marks what was never recorded instead of leaving it blank', async () => {
      await openLoaded(bare);

      expect(section('general')['Loại thùng']).toBe('Chưa cập nhật');
      expect(section('general')['Xác minh sở hữu']).toBe('Chưa xác minh');
      expect(section('specification')).toEqual({
        'Hãng sản xuất': 'Chưa cập nhật',
        'Mẫu xe': 'Chưa cập nhật',
        'Năm sản xuất': 'Chưa cập nhật',
        'Màu sơn': 'Chưa cập nhật',
        'Hộp số': 'Chưa cập nhật',
        'Loại xe chuyên dùng': 'Chưa cập nhật',
      });
      expect(section('dimensions')['Thể tích thùng']).toBe('Chưa cập nhật');
    });

    it('labels every ownership state and relation', async () => {
      await openLoaded(
        aVehicle({
          id: ID,
          ownershipStatus: 'PENDING_VERIFICATION',
          relation: 'MANAGER',
          status: 'DECOMMISSIONED',
        }),
      );

      expect(section('general')['Xác minh sở hữu']).toBe('Chờ xác minh');
      expect(section('general')['Quan hệ của bạn']).toBe('Quản lý');
      expect(section('general')['Trạng thái']).toBe('Đã thanh lý');
    });

    it('shows codes it has no label or name for as they are', async () => {
      await openLoaded(
        aVehicle({
          id: ID,
          vehicleType: 'HOVERCRAFT',
          bodyType: 'BUBBLE',
          status: 'MOTHBALLED' as never,
          ownershipStatus: 'DISPUTED' as never,
          relation: 'OBSERVER' as never,
          transmissionType: 'CVT' as never,
          specialVehicleType: 'CIRCUS' as never,
          hasTrailer: true,
          trailerType: 'DOLLY' as never,
          trailerGrossWeight: 900,
        }),
      );

      expect(section('general')).toMatchObject({
        'Loại xe': 'HOVERCRAFT',
        'Loại thùng': 'BUBBLE',
        'Trạng thái': 'MOTHBALLED',
        'Xác minh sở hữu': 'DISPUTED',
        'Quan hệ của bạn': 'OBSERVER',
      });
      expect(section('specification')).toMatchObject({
        'Hộp số': 'CVT',
        'Loại xe chuyên dùng': 'CIRCUS',
      });
      expect(section('trailer')['Loại rơ moóc']).toBe('DOLLY');
    });

    it('offers no change without the manage permission and shows no internal id', async () => {
      await openLoaded({ ...full, permissions: READ_VEHICLE_PERMISSIONS });

      expect(el().querySelectorAll('section button, section a')).toHaveLength(
        0,
      );
      expect(el().textContent).not.toMatch(
        /Chỉnh sửa|Thanh lý xe|Đổi trạng thái/,
      );
      // No status change either (see vehicle-detail-page.status.spec.ts).
      expect(el().querySelectorAll('button.status-action')).toHaveLength(0);
      expect(el().textContent).not.toContain(ID);
    });

    it('names the vehicle by its plate in the breadcrumb once loaded', async () => {
      await open();
      await answerMasterData();
      const labels = TestBed.inject(BreadcrumbLabels);
      expect(labels.labels().get(`/vehicles/${ID}`)).toBeUndefined();

      await answer(full);
      expect(labels.labels().get(`/vehicles/${ID}`)).toBe('51C12345');
    });
  });

  describe('edit action', () => {
    const editLink = () =>
      el().querySelector<HTMLAnchorElement>('a.edit') ?? null;

    it('offers Edit, linking to the edit page, with VEHICLES.VEHICLE.MANAGE', async () => {
      await openLoaded({ ...full, permissions: MANAGER_VEHICLE_PERMISSIONS });

      expect(editLink()?.textContent?.trim()).toBe('Chỉnh sửa');
      expect(editLink()?.getAttribute('href')).toBe(`/vehicles/${ID}/edit`);
      // Besides Edit, only the status changes the permissions allow
      // (vehicle-detail-page.status.spec.ts), and nothing in the sections.
      expect(
        Array.from(
          el().querySelectorAll<HTMLButtonElement>('button.status-action'),
          (button) => button.dataset['target'],
        ),
      ).toEqual(['ACTIVE', 'DECOMMISSIONED']);
      expect(el().textContent).not.toMatch(/Thanh lý xe|Đổi trạng thái/);
      expect(el().querySelectorAll('section button, section a')).toHaveLength(
        0,
      );
    });

    it('decides from the permissions only, never from the relation', async () => {
      await openLoaded({
        ...full,
        relation: 'MANAGER',
        permissions: READ_VEHICLE_PERMISSIONS,
      });
      expect(editLink()).toBeNull();
    });

    it('offers no Edit for an operator with read permissions', async () => {
      await openLoaded({
        ...full,
        relation: 'OPERATOR',
        permissions: READ_VEHICLE_PERMISSIONS,
      });
      expect(editLink()).toBeNull();
    });

    it('offers no Edit without any permission', async () => {
      await openLoaded({ ...full, relation: 'MANAGER', permissions: [] });
      expect(editLink()).toBeNull();
    });

    it('offers no Edit on a decommissioned vehicle, whatever the permissions', async () => {
      await openLoaded({
        ...full,
        status: 'DECOMMISSIONED',
        permissions: MANAGER_VEHICLE_PERMISSIONS,
      });
      expect(editLink()).toBeNull();
    });

    it('offers Edit on an inactive vehicle', async () => {
      await openLoaded({
        ...full,
        status: 'INACTIVE',
        permissions: ['VEHICLES.VEHICLE.MANAGE'],
      });
      expect(editLink()).not.toBeNull();
    });

    it('follows the permissions of the latest answer (another user)', async () => {
      await openLoaded({ ...full, permissions: MANAGER_VEHICLE_PERMISSIONS });
      expect(editLink()).not.toBeNull();

      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await settle();
      expect(editLink()).toBeNull();
      await answerMasterData();
      await answer({ ...full, permissions: READ_VEHICLE_PERMISSIONS });
      expect(editLink()).toBeNull();
    });

    it('gives the edit page the list query to come back to', async () => {
      await open(ID, { vehicleListQuery: { status: 'ACTIVE', page: '2' } });
      await answerMasterData();
      await answer({ ...full, permissions: MANAGER_VEHICLE_PERMISSIONS });

      editLink()?.click();
      await settle();
      const router = TestBed.inject(Router);
      expect(url()).toBe(`/vehicles/${ID}/edit`);
      expect(router.lastSuccessfulNavigation()?.extras.state).toEqual({
        vehicleListQuery: { status: 'ACTIVE', page: '2' },
      });
    });
  });

  describe('saved notice', () => {
    it('confirms a save the edit page just made, once', async () => {
      TestBed.inject(VehicleSavedNotice).set(ID);
      await openLoaded();
      expect(text('.saved')).toBe('Đã lưu thay đổi phương tiện.');
      expect(el().querySelector('.saved')?.getAttribute('role')).toBe('status');

      await harness.navigateByUrl('/vehicles');
      await harness.navigateByUrl(`/vehicles/${ID}`);
      await settle();
      await answerMasterData();
      await answer(full);
      expect(el().querySelector('.saved')).toBeNull();
    });

    it('is not shown for another vehicle', async () => {
      TestBed.inject(VehicleSavedNotice).set(OTHER_ID);
      await openLoaded();
      expect(el().querySelector('.saved')).toBeNull();
    });

    it('is gone when the page moves to another vehicle', async () => {
      TestBed.inject(VehicleSavedNotice).set(ID);
      await openLoaded();
      expect(el().querySelector('.saved')).not.toBeNull();

      await harness.navigateByUrl(`/vehicles/${OTHER_ID}`);
      await settle();
      await answer({ ...full, id: OTHER_ID }, OTHER_ID);
      expect(el().querySelector('.saved')).toBeNull();
    });
  });

  describe('master data', () => {
    it('shows the vehicle with codes before the master data arrives', async () => {
      await open();
      await answer(full);

      expect(section('general')['Loại xe']).toBe('TRUCK');
      await answerMasterData();
      expect(section('general')['Loại xe']).toBe('Xe tải');
    });

    it('keeps the page usable when the master data fails, and reloads it on request', async () => {
      await open();
      (await pending(isMasterData, 'The master data')).flush(
        { status: 503 },
        { status: 503, statusText: 'Unavailable' },
      );
      await answer(full);

      expect(text('.notice')).toContain('Không tải được danh mục loại xe.');
      expect(section('general')['Loại thùng']).toBe('BOX');

      buttonNamed('Tải lại danh mục')?.click();
      await answerMasterData();
      expect(el().querySelector('.notice')).toBeNull();
      expect(section('general')['Loại thùng']).toBe('Thùng kín');
    });
  });

  describe('back to the list', () => {
    it('returns to the list it was opened from, with its filters and page', async () => {
      await open(ID, {
        vehicleListQuery: { status: 'ACTIVE', vehicleType: 'TRUCK', page: '2' },
      });
      await answerMasterData();
      await answer(full);

      expect(backLink()?.getAttribute('href')).toBe(
        '/vehicles?status=ACTIVE&vehicleType=TRUCK&page=2',
      );
    });

    it('goes to the plain list without a known list, and lets nothing else in', async () => {
      await open(ID, {
        vehicleListQuery: {
          status: 'PARKED',
          licensePlate: '../../x',
          sneaky: 'value',
          page: '-3',
        },
      });
      await answerMasterData();
      await answer(full);
      expect(backLink()?.getAttribute('href')).toBe('/vehicles');
    });

    it('goes to the plain list when opened directly', async () => {
      await open();
      expect(backLink()?.getAttribute('href')).toBe('/vehicles');
      await answerMasterData();
      await answer(full);
    });
  });

  describe('errors', () => {
    it('does not ask the API about an id that cannot be a vehicle', async () => {
      await open('not-a-guid');
      await answerMasterData();

      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy phương tiện');
      expect(backend.match(() => true)).toHaveLength(0);
    });

    it('explains a missing vehicle (404) without saying whether it exists', async () => {
      await open();
      await answerMasterData();
      await fail(404, { status: 404, errorCode: 'Vehicle.NotFound' });

      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy phương tiện');
      expect(text('fp-ui-empty-state')).toContain(
        'không tồn tại hoặc bạn không có quyền truy cập',
      );
      expect(buttonNamed('Thử lại')).toBeUndefined();
      expect(text('h1')).toBe('Chi tiết phương tiện');
    });

    it('explains a vehicle the user may not read (403), without a retry', async () => {
      await open();
      await answerMasterData();
      await fail(403, { status: 403, errorCode: 'Vehicle.Forbidden' });

      expect(text('fp-ui-empty-state h2')).toBe(
        'Không có quyền xem phương tiện',
      );
      expect(buttonNamed('Thử lại')).toBeUndefined();
    });

    it('offers a retry with the trace id after a server error', async () => {
      await open();
      await answerMasterData();
      await fail(500, {
        status: 500,
        detail: 'NullReferenceException at …',
        traceId: 'trace-9',
      });

      expect(text('fp-ui-error-state h2')).toBe(
        'Không tải được thông tin phương tiện',
      );
      expect(text('.trace')).toBe('Mã tham chiếu: trace-9');
      expect(el().textContent).not.toContain('NullReferenceException');

      buttonNamed('Thử lại')?.click();
      await settle();
      await answer(full);
      expect(text('h1')).toBe('51C12345');
    });

    it('offers a retry after a network failure', async () => {
      await open();
      await answerMasterData();
      (await detailRequest()).error(new ProgressEvent('error'), { status: 0 });
      await settle();

      buttonNamed('Thử lại')?.click();
      await settle();
      await answer(full);
      expect(text('h1')).toBe('51C12345');
    });

    it('offers a retry when the session could not be renewed for now', async () => {
      await open();
      await answerMasterData();
      (await detailRequest()).flush(null, {
        status: 401,
        statusText: 'Unauthorized',
      });
      await respondTo(
        '/api/auth/refresh-token',
        { status: 503 },
        { status: 503, statusText: 'Service Unavailable' },
      );
      await settle();

      expect(text('fp-ui-error-state h2')).toBe(
        'Không tải được thông tin phương tiện',
      );
      expect(buttonNamed('Thử lại')).toBeDefined();
    });

    it('retries once with a renewed token after a 401', async () => {
      await open();
      await answerMasterData();
      (await detailRequest()).flush(null, {
        status: 401,
        statusText: 'Unauthorized',
      });
      await respondTo('/api/auth/refresh-token', someTokens(aUser()));

      await answer(full);
      expect(text('h1')).toBe('51C12345');
    });
  });

  describe('stale answers', () => {
    it('cancels the previous vehicle and clears it at once when the id changes', async () => {
      await openLoaded();
      await harness.navigateByUrl(`/vehicles/${OTHER_ID}`);
      await settle();

      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      expect(el().textContent).not.toContain('51C12345');
      expect(text('h1')).toBe('Chi tiết phương tiện');
      expect(
        TestBed.inject(BreadcrumbLabels).labels().get(`/vehicles/${OTHER_ID}`),
      ).toBeUndefined();
      await answer(
        aVehicle({ id: OTHER_ID, licensePlate: '43B55555' }),
        OTHER_ID,
      );
      expect(text('h1')).toBe('43B55555');
    });

    it('drops the answer for an id that is no longer shown', async () => {
      await open();
      await answerMasterData();
      const first = await detailRequest();

      await harness.navigateByUrl(`/vehicles/${OTHER_ID}`);
      await settle();
      expect(first.cancelled).toBe(true);
      await answer(
        aVehicle({ id: OTHER_ID, licensePlate: '43B55555' }),
        OTHER_ID,
      );
      expect(text('h1')).toBe('43B55555');
    });

    it('asks again after a retry, and only once', async () => {
      await open();
      await answerMasterData();
      await fail(503);
      buttonNamed('Thử lại')?.click();
      buttonNamed('Thử lại')?.click();
      await settle();

      await answer(full);
      expect(backend.match(isDetail(ID))).toHaveLength(0);
    });
  });

  describe('sign-out and change of user', () => {
    it('clears the vehicle at once on sign-out, and cancels what is pending', async () => {
      await openLoaded();
      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      expect(el().textContent).not.toContain('51C12345');
      expect(el().querySelector('section')).toBeNull();
      expect(
        TestBed.inject(BreadcrumbLabels).labels().get(`/vehicles/${ID}`),
      ).toBeUndefined();
      await respondToLogout();
      await signedOut;
    });

    it('cancels the request in flight when signing out', async () => {
      await open();
      await answerMasterData();
      const request = await detailRequest();
      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      expect(request.cancelled).toBe(true);
      await respondToLogout();
      await signedOut;
    });

    it('never shows the previous user’s vehicle to the next one', async () => {
      await openLoaded();

      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await settle();

      expect(el().textContent).not.toContain('51C12345');
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      await answerMasterData();
      await answer(aVehicle({ id: ID, licensePlate: '77C77777' }));
      expect(text('h1')).toBe('77C77777');
    });
  });

  it('is reached at /vehicles/:vehicleId only', async () => {
    await open();
    expect(url()).toBe(`/vehicles/${ID}`);
    await answerMasterData();
    await answer(full);
  });
});
