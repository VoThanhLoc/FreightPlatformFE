import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { convertToParamMap, provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthSession } from '@freight-platform/auth';
import {
  provideAuthTesting,
  respondTo,
  respondToLogout,
  signInForTest,
} from '@freight-platform/auth/testing';
import { VehicleSummary } from '@freight-platform/models';
import {
  aPage,
  aUser,
  aVehicleSummary,
  someTokens,
  someVehicleMasterData,
} from '@freight-platform/models/testing';
import { normalizePlateSearch } from './vehicle-labels';
import { VehicleListPage } from './vehicle-list-page';
import { parseVehicleListQuery } from './vehicle-list-query';

const truck = aVehicleSummary({
  id: 'vehicle-truck',
  vehicleCode: 'VH-00000000000A',
  licensePlate: '51C12345',
  vehicleType: 'TRUCK',
  bodyType: 'BOX',
  status: 'ACTIVE',
  relation: 'MANAGER',
  updatedAt: '2026-12-01T08:30:00+00:00',
});
const tractor = aVehicleSummary({
  id: 'vehicle-tractor',
  vehicleCode: 'VH-00000000000B',
  licensePlate: '60H99999',
  vehicleType: 'TRACTOR',
  bodyType: null,
  status: 'INACTIVE',
  relation: 'OPERATOR',
});
const scrapped = aVehicleSummary({
  id: 'vehicle-scrapped',
  vehicleCode: 'VH-00000000000C',
  licensePlate: '29A00001',
  status: 'DECOMMISSIONED',
});

const isList = (request: HttpRequest<unknown>) =>
  request.url === '/api/vehicles';
const isMasterData = (request: HttpRequest<unknown>) =>
  request.url === '/api/vehicle-types';

describe('VehicleListPage', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'vehicles', component: VehicleListPage },
          { path: 'vehicles/:vehicleId', children: [] },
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
  const text = (selector: string) =>
    el().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
  const row = (id: string) =>
    el().querySelector<HTMLElement>(`tr[data-vehicle-id="${id}"]`);
  const cells = (id: string) =>
    Array.from(row(id)?.querySelectorAll('td') ?? []).map((cell) =>
      cell.textContent?.replace(/\s+/g, ' ').trim(),
    );
  const select = (id: string) =>
    el().querySelector<HTMLSelectElement>(`#${id}`) as HTMLSelectElement;
  const optionTexts = (id: string) =>
    Array.from(select(id).options).map((option) => option.textContent?.trim());
  const buttonNamed = (name: string) =>
    Array.from(el().querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.replace(/\s+/g, ' ').trim() === name,
    );
  const url = () => TestBed.inject(Router).url;

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  }

  /** Waits for the one pending request (the auth interceptor sends it asynchronously). */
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
  const listRequest = () => pending(isList, 'The vehicle list');
  const masterDataRequest = () => pending(isMasterData, 'The master data');

  /** The list request's query parameters. */
  const paramsOf = (request: TestRequest) =>
    Object.fromEntries(
      request.request.params
        .keys()
        .map((key) => [key, request.request.params.get(key)]),
    );

  async function answer(
    items: readonly VehicleSummary[],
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
    headers: Record<string, string> = {},
  ) {
    request.flush(body, { status, statusText: 'Error', headers });
    await settle();
  }

  async function answerMasterData() {
    (await masterDataRequest()).flush(someVehicleMasterData());
    await settle();
  }

  /** Signs in and opens the page (it never needs the organization memberships). */
  async function open(path = '/vehicles') {
    await signInForTest(aUser());
    await harness.navigateByUrl(path);
    await settle();
  }

  /** Opens the page and answers the master data, leaving the list pending. */
  async function openWithMasterData(path = '/vehicles') {
    await open(path);
    await answerMasterData();
  }

  async function choose(id: string, value: string) {
    const element = select(id);
    element.value = value;
    element.dispatchEvent(new Event('change'));
    await settle();
  }

  async function searchPlate(value: string) {
    const input = el().querySelector<HTMLInputElement>('#fpp-vehicle-plate');
    if (!input) {
      throw new Error('No plate input.');
    }
    input.value = value;
    input.dispatchEvent(new Event('input'));
    el()
      .querySelector('form[role="search"]')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  describe('listing', () => {
    it('asks the API for the first page of 20 without filters', async () => {
      await openWithMasterData();
      const request = await listRequest();

      expect(request.request.method).toBe('GET');
      expect(paramsOf(request)).toEqual({ page: '1', pageSize: '20' });
      request.flush(aPage([truck], 1, 20));
      await settle();
      expect(row('vehicle-truck')).not.toBeNull();
    });

    it('shows each vehicle with its code, plate, type names, status, relation and update time', async () => {
      await openWithMasterData();
      await answer([truck, tractor]);

      const [code, plate, type, body, status, relation, updated] =
        cells('vehicle-truck');
      expect(code).toBe('VH-00000000000A');
      expect(plate).toBe('51C12345');
      // Names from the master data, not the codes.
      expect(type).toBe('Xe tải');
      expect(body).toBe('Thùng kín');
      expect(status).toBe('Đang hoạt động');
      expect(relation).toBe('Quản lý');
      expect(updated).toMatch(/2026/);
      expect(
        row('vehicle-truck')?.querySelector('time')?.getAttribute('datetime'),
      ).toBe('2026-12-01T08:30:00+00:00');

      expect(cells('vehicle-tractor').slice(2, 6)).toEqual([
        'Đầu kéo',
        '—',
        'Ngừng hoạt động',
        'Vận hành',
      ]);
    });

    it('colours each status and never relies on colour alone', async () => {
      await openWithMasterData();
      await answer([truck, tractor, scrapped]);

      const tag = (id: string) =>
        row(id)?.querySelector('fp-ui-status-tag .p-tag');
      expect(tag('vehicle-truck')?.className).toContain('p-tag-success');
      expect(tag('vehicle-tractor')?.className).toContain('p-tag-warn');
      expect(tag('vehicle-scrapped')?.className).toContain('p-tag-secondary');
      expect(tag('vehicle-scrapped')?.textContent?.trim()).toBe('Đã thanh lý');
    });

    it('keeps the order the API returns (licence plate order on the server)', async () => {
      await openWithMasterData();
      await answer([scrapped, truck, tractor]);

      expect(
        Array.from(el().querySelectorAll('tbody tr')).map((tr) =>
          tr.getAttribute('data-vehicle-id'),
        ),
      ).toEqual(['vehicle-scrapped', 'vehicle-truck', 'vehicle-tractor']);
    });

    it('shows codes it has no name for as they are', async () => {
      await openWithMasterData();
      await answer([
        aVehicleSummary({
          id: 'odd',
          vehicleType: 'HOVERCRAFT',
          bodyType: 'BUBBLE',
          status: 'MOTHBALLED' as never,
          relation: 'OBSERVER' as never,
        }),
      ]);

      expect(cells('odd').slice(2, 6)).toEqual([
        'HOVERCRAFT',
        'BUBBLE',
        'MOTHBALLED',
        'OBSERVER',
      ]);
    });

    it('links each plate to its detail page by the vehicle id, and offers no change', async () => {
      await openWithMasterData();
      await answer([truck, tractor]);

      const links = Array.from(
        el().querySelectorAll<HTMLAnchorElement>('tbody a'),
      );
      expect(links.map((link) => link.getAttribute('href'))).toEqual([
        '/vehicles/vehicle-truck',
        '/vehicles/vehicle-tractor',
      ]);
      expect(links[0].getAttribute('aria-label')).toBe('Xem xe 51C12345');
      expect(el().querySelectorAll('tbody button')).toHaveLength(0);
      expect(el().querySelector('table')?.textContent).not.toMatch(
        /Đăng ký|Chỉnh sửa|Thanh lý xe/,
      );
    });

    it('offers to register a vehicle, the only change on the page', async () => {
      await openWithMasterData();
      await answer([truck]);

      const register = Array.from(
        el().querySelectorAll<HTMLAnchorElement>('a'),
      ).filter((link) => link.textContent?.includes('Đăng ký phương tiện'));
      expect(register).toHaveLength(1);
      expect(register[0].getAttribute('href')).toBe('/vehicles/new');
      expect(el().textContent).not.toMatch(/Chỉnh sửa|Thanh lý xe/);
    });

    it('opens a vehicle from its link with the list query in the navigation state', async () => {
      await openWithMasterData(
        '/vehicles?status=ACTIVE&vehicleType=TRUCK&page=2',
      );
      await answer([truck], 2, 30);

      el().querySelector<HTMLAnchorElement>('tbody a')?.click();
      await settle();

      expect(url()).toBe('/vehicles/vehicle-truck');
      expect(TestBed.inject(Location).getState()).toMatchObject({
        vehicleListQuery: { status: 'ACTIVE', vehicleType: 'TRUCK', page: '2' },
      });
    });

    it('opens a vehicle from a click anywhere on its row', async () => {
      await openWithMasterData('/vehicles?licensePlate=60H');
      await answer([tractor]);

      row('vehicle-tractor')
        ?.querySelector<HTMLElement>('td[data-label="Loại xe"]')
        ?.click();
      await settle();

      expect(url()).toBe('/vehicles/vehicle-tractor');
      expect(TestBed.inject(Location).getState()).toMatchObject({
        vehicleListQuery: { licensePlate: '60H' },
      });
    });

    it('leaves a row alone when the click ends a text selection', async () => {
      await openWithMasterData();
      await answer([truck]);

      const cell = row('vehicle-truck')?.querySelector<HTMLElement>('td.code');
      const selection = getSelection();
      selection?.selectAllChildren(cell as Node);
      cell?.click();
      await settle();
      selection?.removeAllRanges();

      expect(url()).toBe('/vehicles');
    });

    it('shows the total from the API, not from the page', async () => {
      await openWithMasterData();
      await answer([truck], 1, 41);

      expect(text('.summary')).toBe('41 xe');
      expect(text('.page-info')).toBe('Trang 1 / 3');
    });
  });

  describe('master data', () => {
    it('loads the vehicle and body types once, from the API, for the filters', async () => {
      await open();
      const request = await masterDataRequest();
      expect(request.request.method).toBe('GET');
      expect(select('fpp-vehicle-type').disabled).toBe(true);
      expect(text('.notice')).toBe('Đang tải danh mục loại xe…');

      request.flush(someVehicleMasterData());
      await settle();
      await answer([truck]);

      expect(select('fpp-vehicle-type').disabled).toBe(false);
      expect(optionTexts('fpp-vehicle-type')).toEqual([
        'Tất cả',
        'Xe tải',
        'Đầu kéo',
      ]);
      // Inactive types stay findable: existing vehicles may still have them.
      expect(optionTexts('fpp-vehicle-body')).toEqual([
        'Tất cả',
        'Thùng kín',
        'Thùng lửng (ngừng sử dụng)',
      ]);
      expect(el().querySelector('.notice')).toBeNull();
    });

    it('shows the list without waiting for the master data, with the codes', async () => {
      await open();
      await answer([truck]);

      expect(cells('vehicle-truck').slice(2, 4)).toEqual(['TRUCK', 'BOX']);
      await answerMasterData();
      expect(cells('vehicle-truck').slice(2, 4)).toEqual([
        'Xe tải',
        'Thùng kín',
      ]);
    });

    it('keeps the list usable when the master data fails, and reloads it on request', async () => {
      await open();
      await fail(await masterDataRequest(), 503);
      await answer([truck]);

      expect(text('.notice')).toContain('Không tải được danh mục loại xe.');
      expect(select('fpp-vehicle-type').disabled).toBe(true);
      expect(cells('vehicle-truck').slice(2, 3)).toEqual(['TRUCK']);

      buttonNamed('Tải lại danh mục')?.click();
      await answerMasterData();

      expect(el().querySelector('.notice')).toBeNull();
      expect(cells('vehicle-truck').slice(2, 3)).toEqual(['Xe tải']);
    });

    it('keeps a type from the URL selected even when the master data lacks it', async () => {
      await openWithMasterData('/vehicles?vehicleType=LEGACY_VAN');
      await answer([]);

      expect(select('fpp-vehicle-type').value).toBe('LEGACY_VAN');
      expect(optionTexts('fpp-vehicle-type')).toContain('LEGACY_VAN');
    });
  });

  describe('filters', () => {
    it('sends every filter in the URL with its backend name', async () => {
      await openWithMasterData(
        '/vehicles?status=inactive&licensePlate=51c-12&vehicleType=truck&bodyType=%20box%20&page=2',
      );
      const request = await listRequest();

      expect(paramsOf(request)).toEqual({
        status: 'INACTIVE',
        licensePlate: '51C12',
        vehicleType: 'TRUCK',
        bodyType: 'BOX',
        page: '2',
        pageSize: '20',
      });
      request.flush(aPage([tractor], 2, 20, 21));
      await settle();
      expect(select('fpp-vehicle-status').value).toBe('INACTIVE');
      expect(select('fpp-vehicle-type').value).toBe('TRUCK');
      expect(select('fpp-vehicle-body').value).toBe('BOX');
      expect(
        el().querySelector<HTMLInputElement>('#fpp-vehicle-plate')?.value,
      ).toBe('51C12');
    });

    it('ignores URL values the API would refuse', async () => {
      await openWithMasterData(
        '/vehicles?status=PARKED&licensePlate=%C4%90%C3%80&vehicleType=a%20b&bodyType=X&page=0',
      );
      const request = await listRequest();

      expect(paramsOf(request)).toEqual({ page: '1', pageSize: '20' });
      request.flush(aPage([]));
      await settle();
    });

    it('filters by status from the select, back on the first page', async () => {
      await openWithMasterData('/vehicles?page=2');
      await answer([truck], 2, 21);

      await choose('fpp-vehicle-status', 'DECOMMISSIONED');
      const request = await listRequest();

      expect(url()).toBe('/vehicles?status=DECOMMISSIONED');
      expect(paramsOf(request)).toEqual({
        status: 'DECOMMISSIONED',
        page: '1',
        pageSize: '20',
      });
      request.flush(aPage([scrapped]));
      await settle();
      expect(row('vehicle-scrapped')).not.toBeNull();
    });

    it('filters by vehicle and body type from the master data options', async () => {
      await openWithMasterData();
      await answer([truck, tractor]);

      await choose('fpp-vehicle-type', 'TRUCK');
      expect(paramsOf(await answer([truck]))).toMatchObject({
        vehicleType: 'TRUCK',
      });
      await choose('fpp-vehicle-body', 'FLATBED');
      const request = await answer([]);

      expect(url()).toBe('/vehicles?vehicleType=TRUCK&bodyType=FLATBED');
      expect(paramsOf(request)).toEqual({
        vehicleType: 'TRUCK',
        bodyType: 'FLATBED',
        page: '1',
        pageSize: '20',
      });
    });

    it('searches a plate prefix, normalized like the API does', async () => {
      await openWithMasterData('/vehicles?page=3');
      await answer([truck], 3, 60);

      await searchPlate(' 51c-12.3 ');
      const request = await answer([truck]);

      expect(url()).toBe('/vehicles?licensePlate=51C123');
      expect(paramsOf(request)).toMatchObject({
        licensePlate: '51C123',
        page: '1',
      });
    });

    it('refuses a plate search the API would reject, without a request', async () => {
      await openWithMasterData();
      await answer([truck]);

      await searchPlate('Đà Nẵng');
      const input = el().querySelector('#fpp-vehicle-plate');
      expect(text('fp-ui-field-error')).toContain('chữ cái và chữ số');
      expect(input?.getAttribute('aria-invalid')).toBe('true');
      expect(input?.getAttribute('aria-describedby')).toBe(
        'fpp-vehicle-plate-error',
      );
      await searchPlate('1234567890123');
      expect(text('fp-ui-field-error')).toContain('tối đa 12');
      expect(backend.match(isList)).toHaveLength(0);
      expect(url()).toBe('/vehicles');

      // Typing again clears the message.
      const typing = el().querySelector<HTMLInputElement>('#fpp-vehicle-plate');
      if (typing) {
        typing.value = '51';
        typing.dispatchEvent(new Event('input'));
      }
      await settle();
      expect(el().querySelector('fp-ui-field-error small')).toBeNull();
    });

    it('clears the plate search with an empty search', async () => {
      await openWithMasterData('/vehicles?licensePlate=51C');
      await answer([truck]);

      await searchPlate('   ');
      const request = await answer([truck, tractor]);

      expect(url()).toBe('/vehicles');
      expect(paramsOf(request)).toEqual({ page: '1', pageSize: '20' });
    });

    it('clears every filter at once and keeps nothing else', async () => {
      await openWithMasterData(
        '/vehicles?status=ACTIVE&licensePlate=51C&vehicleType=TRUCK&bodyType=BOX&page=2',
      );
      await answer([truck], 2, 30);

      buttonNamed('Xóa bộ lọc')?.click();
      await settle();
      const request = await answer([truck, tractor]);

      expect(url()).toBe('/vehicles');
      expect(paramsOf(request)).toEqual({ page: '1', pageSize: '20' });
      expect(buttonNamed('Xóa bộ lọc')).toBeUndefined();
    });

    it('restores the filters of an earlier URL (browser Back)', async () => {
      await openWithMasterData('/vehicles?status=INACTIVE');
      await answer([tractor]);
      await choose('fpp-vehicle-status', 'ACTIVE');
      await answer([truck]);

      await harness.navigateByUrl('/vehicles?status=INACTIVE');
      await settle();
      const request = await answer([tractor]);

      expect(paramsOf(request)).toMatchObject({ status: 'INACTIVE' });
      expect(select('fpp-vehicle-status').value).toBe('INACTIVE');
      expect(row('vehicle-tractor')).not.toBeNull();
    });
  });

  describe('paging', () => {
    it('pages through the results with the page in the URL', async () => {
      await openWithMasterData();
      await answer([truck], 1, 45);

      buttonNamed('Trang sau')?.click();
      await settle();
      const second = await answer([tractor], 2, 45);
      expect(url()).toBe('/vehicles?page=2');
      expect(paramsOf(second)).toEqual({ page: '2', pageSize: '20' });
      expect(text('.page-info')).toBe('Trang 2 / 3');

      buttonNamed('Trang trước')?.click();
      await settle();
      const first = await answer([truck], 1, 45);
      expect(url()).toBe('/vehicles');
      expect(paramsOf(first)).toEqual({ page: '1', pageSize: '20' });
    });

    it('keeps the filters while paging', async () => {
      await openWithMasterData('/vehicles?status=ACTIVE');
      await answer([truck], 1, 25);

      buttonNamed('Trang sau')?.click();
      await settle();
      const request = await answer([truck], 2, 25);

      expect(url()).toBe('/vehicles?status=ACTIVE&page=2');
      expect(paramsOf(request)).toMatchObject({ status: 'ACTIVE', page: '2' });
    });

    it('hides the pager when everything fits on one page', async () => {
      await openWithMasterData();
      await answer([truck, tractor]);

      expect(el().querySelector('.pager')).toBeNull();
    });

    it('leads back to the first page from a page past the end', async () => {
      await openWithMasterData('/vehicles?page=9');
      await answer([], 9, 3);

      expect(text('fp-ui-empty-state h2')).toBe('Trang này không có xe nào');
      buttonNamed('Về trang đầu')?.click();
      await settle();
      await answer([truck, tractor, scrapped], 1, 3);

      expect(url()).toBe('/vehicles');
      expect(row('vehicle-truck')).not.toBeNull();
    });

    it('keeps the table, marked busy, while the next page loads, and ignores pager clicks', async () => {
      await openWithMasterData();
      await answer([truck], 1, 45);

      buttonNamed('Trang sau')?.click();
      await settle();
      const pendingPage = await listRequest();

      expect(row('vehicle-truck')).not.toBeNull();
      expect(el().querySelector('.results')?.getAttribute('aria-busy')).toBe(
        'true',
      );
      expect(buttonNamed('Trang sau')?.getAttribute('aria-disabled')).toBe(
        'true',
      );
      buttonNamed('Trang sau')?.click();
      await settle();
      expect(backend.match(isList)).toHaveLength(0);

      pendingPage.flush(aPage([tractor], 2, 20, 45));
      await settle();
      expect(url()).toBe('/vehicles?page=2');
      expect(el().querySelector('.results')?.hasAttribute('aria-busy')).toBe(
        false,
      );
    });
  });

  describe('empty states', () => {
    it('explains that there are no vehicles, without filters or actions', async () => {
      await openWithMasterData();
      await answer([]);

      expect(text('fp-ui-empty-state h2')).toBe('Chưa có phương tiện nào');
      expect(
        el().querySelector('fp-ui-empty-state button, fp-ui-empty-state a'),
      ).toBeNull();
      expect(el().querySelector('table')).toBeNull();
      expect(el().querySelector('select')).toBeNull();
    });

    it('offers to clear filters that match nothing', async () => {
      await openWithMasterData('/vehicles?status=DECOMMISSIONED');
      await answer([]);

      expect(text('fp-ui-empty-state h2')).toBe('Không có xe phù hợp');
      el()
        .querySelector<HTMLButtonElement>('fp-ui-empty-state button')
        ?.click();
      await settle();
      await answer([truck]);

      expect(url()).toBe('/vehicles');
      expect(row('vehicle-truck')).not.toBeNull();
    });
  });

  describe('errors', () => {
    it('offers a retry with the trace id after a server error', async () => {
      await openWithMasterData();
      await fail(await listRequest(), 503, {
        status: 503,
        detail: 'Not for users.',
        traceId: 'trace-7',
      });

      expect(text('fp-ui-error-state h2')).toBe(
        'Không tải được danh sách phương tiện',
      );
      expect(text('.trace')).toBe('Mã tham chiếu: trace-7');
      expect(el().textContent).not.toContain('Not for users.');

      buttonNamed('Thử lại')?.click();
      await settle();
      await answer([truck]);
      expect(row('vehicle-truck')).not.toBeNull();
    });

    it('sends one request for a double click on Thử lại', async () => {
      await openWithMasterData();
      await fail(await listRequest(), 503);

      buttonNamed('Thử lại')?.click();
      buttonNamed('Thử lại')?.click();
      await settle();
      await answer([truck]);

      expect(backend.match(isList)).toHaveLength(0);
      expect(row('vehicle-truck')).not.toBeNull();
    });

    it('offers a retry after a network failure', async () => {
      await openWithMasterData();
      (await listRequest()).error(new ProgressEvent('error'), { status: 0 });
      await settle();

      expect(buttonNamed('Thử lại')).toBeDefined();
      buttonNamed('Thử lại')?.click();
      await settle();
      await answer([truck]);
      expect(row('vehicle-truck')).not.toBeNull();
    });

    it('explains a rate limit with Retry-After', async () => {
      await openWithMasterData();
      await fail(
        await listRequest(),
        429,
        { status: 429 },
        { 'Retry-After': '9' },
      );

      expect(text('fp-ui-error-state')).toContain('9 giây');
      expect(buttonNamed('Thử lại')).toBeDefined();
    });

    it('explains a filter the API refused and offers to clear it, without a retry', async () => {
      await openWithMasterData('/vehicles?vehicleType=RETIRED_TYPE');
      await fail(await listRequest(), 400, {
        status: 400,
        errorCode: 'Vehicle.VehicleTypeUnknown',
        traceId: 'trace-8',
      });

      expect(text('fp-ui-error-state')).toContain(
        'Loại xe trong bộ lọc không còn tồn tại.',
      );
      expect(buttonNamed('Thử lại')).toBeUndefined();
      el()
        .querySelector<HTMLButtonElement>(
          'fp-ui-error-state .p-button-outlined',
        )
        ?.click();
      await settle();
      await answer([truck]);
      expect(url()).toBe('/vehicles');
    });

    it('retries once with a renewed token after a 401 and shows the list', async () => {
      await openWithMasterData();
      (await listRequest()).flush(null, {
        status: 401,
        statusText: 'Unauthorized',
      });
      await respondTo('/api/auth/refresh-token', someTokens(aUser()));

      await answer([truck]);
      expect(row('vehicle-truck')).not.toBeNull();
      expect(el().querySelector('fp-ui-error-state')).toBeNull();
    });

    it('shows no error when the session has ended: the login page takes over', async () => {
      await openWithMasterData();
      (await listRequest()).flush(null, {
        status: 401,
        statusText: 'Unauthorized',
      });
      await respondTo(
        '/api/auth/refresh-token',
        { status: 401, errorCode: 'Auth.InvalidRefreshToken' },
        { status: 401, statusText: 'Unauthorized' },
      );
      await settle();

      expect(url()).toMatch(/^\/login/);
      // The page is gone, and nothing of it reports the 401.
      const shown = harness.fixture.nativeElement as HTMLElement;
      expect(shown.querySelector('fp-vehicle-list-page')).toBeNull();
      expect(shown.textContent).not.toContain('Không tải được');
    });
  });

  describe('stale answers', () => {
    it('cancels the previous request when the filters change', async () => {
      await openWithMasterData();
      const first = await listRequest();

      await choose('fpp-vehicle-status', 'INACTIVE');
      expect(first.cancelled).toBe(true);
      await answer([tractor]);

      expect(row('vehicle-tractor')).not.toBeNull();
      expect(row('vehicle-truck')).toBeNull();
    });

    it('cancels the previous page when another page is asked for', async () => {
      await openWithMasterData('/vehicles?page=2');
      const second = await listRequest();

      await harness.navigateByUrl('/vehicles?page=3');
      await settle();
      expect(second.cancelled).toBe(true);
      const third = await answer([scrapped], 3, 60);

      expect(paramsOf(third)).toMatchObject({ page: '3' });
      expect(text('.page-info')).toBe('Trang 3 / 3');
    });
  });

  describe('sign-out and change of user', () => {
    it('clears the vehicles at once and cancels what is pending', async () => {
      await openWithMasterData();
      await answer([truck]);
      await choose('fpp-vehicle-status', 'ACTIVE');
      const pendingList = await listRequest();

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      expect(pendingList.cancelled).toBe(true);
      expect(el().querySelector('table')).toBeNull();
      expect(el().textContent).not.toContain('51C12345');
      await respondToLogout();
      await signedOut;
      await settle();
      expect(el().querySelector('table')).toBeNull();
    });

    it('never shows the previous user’s vehicles to the next one', async () => {
      await openWithMasterData();
      await answer([truck]);
      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await respondToLogout();
      await signedOut;

      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await settle();

      expect(row('vehicle-truck')).toBeNull();
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      await answerMasterData();
      await answer([tractor]);
      expect(row('vehicle-tractor')).not.toBeNull();
    });
  });

  describe('a different user signs in directly (e.g. in another tab)', () => {
    const other = () => aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' });

    it('drops the request in flight and loads the new user’s list', async () => {
      await openWithMasterData();
      const first = await listRequest();

      await signInForTest(other());
      await settle();

      expect(first.cancelled).toBe(true);
      await answerMasterData();
      await answer([tractor]);
      expect(row('vehicle-tractor')).not.toBeNull();
      expect(row('vehicle-truck')).toBeNull();
    });

    it('never shows the previous user’s vehicles while the new list loads', async () => {
      await openWithMasterData();
      await answer([truck]);
      expect(row('vehicle-truck')).not.toBeNull();

      await signInForTest(other());
      await settle();

      expect(row('vehicle-truck')).toBeNull();
      expect(el().querySelector('.results')).toBeNull();
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      await answerMasterData();
      await answer([tractor]);
      expect(row('vehicle-tractor')).not.toBeNull();
    });
  });
});

describe('parseVehicleListQuery', () => {
  const parse = (params: Record<string, string>) =>
    parseVehicleListQuery(convertToParamMap(params));

  it('defaults to page 1 without filters', () => {
    expect(parse({})).toEqual({
      page: 1,
      status: null,
      licensePlate: null,
      vehicleType: null,
      bodyType: null,
    });
  });

  it('accepts statuses in any case, padded', () => {
    expect(parse({ status: ' decommissioned ' }).status).toBe('DECOMMISSIONED');
    expect(parse({ status: 'SCRAPPED' }).status).toBeNull();
  });

  it('accepts only whole pages from 1 to 100000', () => {
    expect(parse({ page: '100000' }).page).toBe(100000);
    for (const page of ['0', '-1', '1.5', 'abc', '100001']) {
      expect(parse({ page }).page).toBe(1);
    }
  });

  it('accepts master data codes of 2–40 letters, digits or underscores', () => {
    expect(parse({ vehicleType: ' curtain_side ' }).vehicleType).toBe(
      'CURTAIN_SIDE',
    );
    expect(parse({ bodyType: 'B' }).bodyType).toBeNull();
    expect(parse({ bodyType: 'A-B' }).bodyType).toBeNull();
    expect(parse({ bodyType: 'X'.repeat(41) }).bodyType).toBeNull();
  });
});

describe('normalizePlateSearch', () => {
  it('keeps letters and digits, upper-cased, without separators', () => {
    expect(normalizePlateSearch(' 51c-123.45_6 ')).toBe('51C123456');
    expect(normalizePlateSearch('5')).toBe('5');
    expect(normalizePlateSearch('A'.repeat(12))).toBe('A'.repeat(12));
  });

  it('refuses what the API refuses', () => {
    expect(normalizePlateSearch('')).toBeNull();
    expect(normalizePlateSearch(' - . _ ')).toBeNull();
    expect(normalizePlateSearch('A'.repeat(13))).toBeNull();
    expect(normalizePlateSearch('ĐÀ1')).toBeNull();
    expect(normalizePlateSearch('51C/123')).toBeNull();
  });
});
