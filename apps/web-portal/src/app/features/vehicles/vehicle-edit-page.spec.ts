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
import {
  UpdateVehicleRequest,
  Vehicle,
  VehicleMasterData,
} from '@freight-platform/models';
import {
  aUser,
  aVehicle,
  MANAGER_VEHICLE_PERMISSIONS,
  READ_VEHICLE_PERMISSIONS,
  someTokens,
  someVehicleMasterData,
} from '@freight-platform/models/testing';
import { BreadcrumbLabels } from '@freight-platform/ui';
import { VehicleEditPage } from './vehicle-edit-page';
import { VehicleSavedNotice } from './vehicle-saved-notice';

const ID = '0193a8c0-0000-7000-8000-0000000000f1';
const OTHER_ID = '0193a8c0-0000-7000-8000-0000000000f2';
const OTHER_USER = '0193a8c0-0000-7000-8000-0000000000a7';

/**
 * The test master data (TRUCK takes BOX and the inactive FLATBED; TRACTOR no
 * body) plus an inactive type and a van that takes no trailer.
 */
const master = (): VehicleMasterData => {
  const data = someVehicleMasterData();
  return {
    vehicleTypes: [
      ...data.vehicleTypes,
      {
        code: 'VAN',
        name: 'Xe van',
        isActive: true,
        requiresBodyType: false,
        supportsTrailer: false,
        compatibleBodyTypes: ['BOX'],
      },
      {
        code: 'OLD',
        name: 'Loại cũ',
        isActive: false,
        requiresBodyType: false,
        supportsTrailer: true,
        compatibleBodyTypes: ['BOX'],
      },
    ],
    bodyTypes: data.bodyTypes,
  };
};

/** A truck with every optional field set, and a trailer. */
const truck = aVehicle({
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
  status: 'ACTIVE',
  relation: 'MANAGER',
  permissions: MANAGER_VEHICLE_PERMISSIONS,
});

/** `truck` as the form sends it back unchanged. */
const truckSpecification: UpdateVehicleRequest['specification'] = {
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
};

const isMasterData = (request: HttpRequest<unknown>) =>
  request.url === '/api/vehicle-types';
const isGet = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/vehicles/${id}`;
const isPut = (request: HttpRequest<unknown>) =>
  request.method === 'PUT' && request.url.startsWith('/api/vehicles/');

type Field =
  | 'vehicleType'
  | 'bodyType'
  | 'manufacturer'
  | 'model'
  | 'manufactureYear'
  | 'color'
  | 'designGrossWeight'
  | 'payloadCapacity'
  | 'length'
  | 'width'
  | 'height'
  | 'volume'
  | 'trailerType'
  | 'trailerGrossWeight'
  | 'transmissionType'
  | 'specialVehicleType';

describe('VehicleEditPage', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;
  let router: Router;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'login', children: [] },
          { path: 'vehicles', children: [] },
          {
            // As in the app: a componentless parent with the breadcrumb.
            path: 'vehicles/:vehicleId',
            data: { breadcrumb: 'Chi tiết phương tiện' },
            children: [
              { path: '', children: [] },
              { path: 'edit', component: VehicleEditPage },
            ],
          },
        ]),
        provideAuthTesting(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => backend.verify());

  const el = () =>
    document.querySelector('fp-vehicle-edit-page') as HTMLElement | null;
  const text = (selector: string) =>
    el()?.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
  const input = (field: Field | 'hasTrailer') =>
    el()?.querySelector<HTMLInputElement & HTMLSelectElement>(
      `#fp-veh-edit-${field}`,
    ) ?? null;
  const errorOf = (field: Field | 'hasTrailer') =>
    el()
      ?.querySelector(`#fp-veh-edit-${field}-error`)
      ?.textContent?.replace(/\s+/g, ' ')
      .trim() ?? null;
  const optionsOf = (field: Field) =>
    Array.from(input(field)?.querySelectorAll('option') ?? []).map(
      (option) => ({
        value: option.value,
        label: option.textContent?.replace(/\s+/g, ' ').trim(),
        disabled: option.disabled,
      }),
    );
  const alert = () => text('.alert');
  const save = () => el()?.querySelector<HTMLButtonElement>('button.submit');
  const buttonNamed = (name: string) =>
    Array.from(el()?.querySelectorAll<HTMLButtonElement>('button') ?? []).find(
      (button) => button.textContent?.replace(/\s+/g, ' ').trim() === name,
    );
  const url = () => router.url;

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
  const putRequest = () => pending(isPut, 'The update');

  async function answerVehicle(vehicle: Vehicle, id = vehicle.id) {
    (await pending(isGet(id), 'The vehicle')).flush(vehicle);
    await settle();
  }
  async function answerMaster(data: VehicleMasterData = master()) {
    (await pending(isMasterData, 'The master data')).flush(data);
    await settle();
  }

  /** Opens the edit page of `vehicle` with the master data answered. */
  async function open(
    vehicle: Vehicle = truck,
    data: VehicleMasterData = master(),
  ) {
    await signInForTest(aUser());
    await harness.navigateByUrl(`/vehicles/${vehicle.id}/edit`);
    await settle();
    await answerMaster(data);
    await answerVehicle(vehicle);
  }

  async function fill(field: Field, value: string) {
    const control = input(field);
    if (!control) {
      throw new Error(`No field ${field}.`);
    }
    control.value = value;
    control.dispatchEvent(
      new Event(control.tagName === 'SELECT' ? 'change' : 'input'),
    );
    control.dispatchEvent(new Event('blur'));
    await settle();
  }

  async function toggleTrailer() {
    input('hasTrailer')?.click();
    await settle();
  }

  async function submit() {
    save()?.click();
    await settle();
  }

  async function answerPutWithError(
    status: number,
    body: object = { status, traceId: 'trace-7' },
  ) {
    (await putRequest()).flush(body, { status, statusText: 'Error' });
    await settle();
  }

  describe('loading', () => {
    it('loads the vehicle and the master data, then fills every field', async () => {
      await signInForTest(aUser());
      await harness.navigateByUrl(`/vehicles/${ID}/edit`);
      await settle();
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      expect(el()?.querySelector('form')).toBeNull();
      await answerMaster();
      await answerVehicle(truck);

      expect(text('h1')).toBe('Chỉnh sửa phương tiện');
      expect(input('vehicleType')?.value).toBe('TRUCK');
      expect(input('bodyType')?.value).toBe('BOX');
      expect(input('manufacturer')?.value).toBe('Hino');
      expect(input('model')?.value).toBe('FL8JT7A');
      expect(input('manufactureYear')?.value).toBe('2022');
      expect(input('color')?.value).toBe('Trắng');
      expect(input('transmissionType')?.value).toBe('AUTOMATED_MANUAL');
      expect(input('specialVehicleType')?.value).toBe('HAZARDOUS_GOODS');
      expect(input('designGrossWeight')?.value).toBe('15000');
      expect(input('payloadCapacity')?.value).toBe('8250,5');
      expect(input('length')?.value).toBe('9,5');
      expect(input('width')?.value).toBe('2,45');
      expect(input('height')?.value).toBe('3,2');
      expect(input('volume')?.value).toBe('52,75');
      expect(input('hasTrailer')?.checked).toBe(true);
      expect(input('trailerType')?.value).toBe('SEMI_TRAILER');
      expect(input('trailerGrossWeight')?.value).toBe('12000');
    });

    it('shows plate, code and status read-only, with no input for them', async () => {
      await open();
      expect(text('.identity .plate')).toBe('51C12345');
      expect(text('.identity')).toContain('VH-00000000F001');
      expect(text('.identity fp-ui-status-tag')).toBe('Đang hoạt động');
      expect(
        el()?.querySelectorAll('.identity input, .identity select'),
      ).toHaveLength(0);
      for (const id of ['licensePlate', 'vehicleCode', 'status', 'ownerType']) {
        expect(el()?.querySelector(`#fp-veh-edit-${id}`)).toBeNull();
      }
    });

    it('states that the last write wins', async () => {
      await open();
      expect(text('.identity .note')).toContain('lần lưu sau cùng sẽ ghi đè');
    });

    it('requests nothing for an id that is not a GUID', async () => {
      await signInForTest(aUser());
      await harness.navigateByUrl('/vehicles/not-a-guid/edit');
      await settle();
      await answerMaster();
      expect(text('fp-ui-empty-state')).toContain('Không tìm thấy phương tiện');
      expect(backend.match((r) => r.url.startsWith('/api/vehicles/'))).toEqual(
        [],
      );
    });

    it('shows not-found on 404 and no form', async () => {
      await signInForTest(aUser());
      await harness.navigateByUrl(`/vehicles/${ID}/edit`);
      await settle();
      await answerMaster();
      (await pending(isGet(ID), 'The vehicle')).flush(
        { status: 404, errorCode: 'Vehicle.NotFound' },
        { status: 404, statusText: 'Not Found' },
      );
      await settle();
      expect(text('fp-ui-empty-state')).toContain('Không tìm thấy phương tiện');
      expect(el()?.querySelector('form')).toBeNull();
    });

    it('shows access denied on 403', async () => {
      await signInForTest(aUser());
      await harness.navigateByUrl(`/vehicles/${ID}/edit`);
      await settle();
      await answerMaster();
      (await pending(isGet(ID), 'The vehicle')).flush(
        { status: 403, errorCode: 'Vehicle.Forbidden' },
        { status: 403, statusText: 'Forbidden' },
      );
      await settle();
      expect(text('fp-ui-empty-state')).toContain(
        'Không có quyền xem phương tiện',
      );
    });

    it('offers Retry after a server error and requests the vehicle once more', async () => {
      await signInForTest(aUser());
      await harness.navigateByUrl(`/vehicles/${ID}/edit`);
      await settle();
      await answerMaster();
      (await pending(isGet(ID), 'The vehicle')).flush(
        { status: 500, traceId: 'trace-1' },
        { status: 500, statusText: 'Error' },
      );
      await settle();
      expect(text('fp-ui-error-state')).toContain('trace-1');

      buttonNamed('Thử lại')?.click();
      buttonNamed('Thử lại')?.click();
      await settle();
      await answerVehicle(truck);
      expect(input('vehicleType')?.value).toBe('TRUCK');
    });

    it('offers no form without VEHICLES.VEHICLE.MANAGE (e.g. an operator)', async () => {
      await open({
        ...truck,
        relation: 'OPERATOR',
        permissions: READ_VEHICLE_PERMISSIONS,
      });
      expect(el()?.querySelector('form')).toBeNull();
      expect(text('fp-ui-empty-state')).toContain(
        'Bạn không có quyền chỉnh sửa phương tiện này',
      );
      expect(el()?.querySelector('a.to-detail')?.getAttribute('href')).toBe(
        `/vehicles/${ID}`,
      );
    });

    it('decides from the permissions, not the relation', async () => {
      await open({ ...truck, relation: 'MANAGER', permissions: [] });
      expect(el()?.querySelector('form')).toBeNull();
    });

    it('offers no form for a decommissioned vehicle', async () => {
      await open({ ...truck, status: 'DECOMMISSIONED' });
      expect(el()?.querySelector('form')).toBeNull();
      expect(text('fp-ui-empty-state')).toContain('đã ngừng sử dụng vĩnh viễn');
    });

    it('offers the form for an inactive vehicle', async () => {
      await open({ ...truck, status: 'INACTIVE' });
      expect(el()?.querySelector('form')).not.toBeNull();
    });

    it('needs the master data and offers to reload it', async () => {
      await signInForTest(aUser());
      await harness.navigateByUrl(`/vehicles/${ID}/edit`);
      await settle();
      (await pending(isMasterData, 'The master data')).flush(
        { status: 500 },
        { status: 500, statusText: 'Error' },
      );
      await answerVehicle(truck);
      expect(el()?.querySelector('form')).toBeNull();
      expect(text('fp-ui-error-state')).toContain(
        'Không tải được danh mục loại xe',
      );

      buttonNamed('Tải lại danh mục')?.click();
      await settle();
      await answerMaster();
      expect(el()?.querySelector('form')).not.toBeNull();
    });

    it('names the vehicle by its plate in the breadcrumb of its detail page', async () => {
      await open();
      const labels = TestBed.inject(BreadcrumbLabels);
      expect(labels.labels().get(`/vehicles/${ID}`)).toBe('51C12345');
    });
  });

  describe('master data', () => {
    it('keeps and offers an inactive vehicle type the vehicle has', async () => {
      await open({ ...truck, vehicleType: 'OLD', bodyType: 'BOX' });
      expect(input('vehicleType')?.value).toBe('OLD');
      expect(optionsOf('vehicleType')).toContainEqual({
        value: 'OLD',
        label: 'Loại cũ (ngừng sử dụng)',
        disabled: false,
      });

      await fill('color', 'Xanh');
      await submit();
      const request = await putRequest();
      expect(
        (request.request.body as UpdateVehicleRequest).specification
          .vehicleType,
      ).toBe('OLD');
      request.flush({ ...truck, vehicleType: 'OLD', color: 'Xanh' });
      await settle();
    });

    it('never offers an inactive type for a new choice', async () => {
      await open();
      expect(optionsOf('vehicleType').map((o) => o.value)).toEqual([
        '',
        'TRUCK',
        'TRACTOR',
        'VAN',
      ]);
    });

    it('keeps and offers an inactive body type the vehicle has', async () => {
      await open({ ...truck, bodyType: 'FLATBED' });
      expect(input('bodyType')?.value).toBe('FLATBED');
      expect(optionsOf('bodyType')).toContainEqual({
        value: 'FLATBED',
        label: 'Thùng lửng (ngừng sử dụng)',
        disabled: false,
      });
      await submit(); // Unchanged: nothing is sent.
      expect(backend.match(isPut)).toEqual([]);
    });

    it('never offers an inactive body type the vehicle does not have', async () => {
      await open();
      expect(optionsOf('bodyType').map((o) => o.value)).toEqual(['', 'BOX']);
    });

    it('never silently clears a body the vehicle type no longer accepts', async () => {
      await open({
        ...truck,
        vehicleType: 'VAN',
        bodyType: 'FLATBED',
        hasTrailer: false,
        trailerType: null,
        trailerGrossWeight: null,
      });
      expect(input('bodyType')?.value).toBe('FLATBED');
      expect(optionsOf('bodyType')[1]).toEqual({
        value: 'FLATBED',
        label: 'Thùng lửng (không còn hợp lệ)',
        disabled: true,
      });

      await submit();
      expect(errorOf('bodyType')).toBe(
        'Loại thùng này không lắp được cho loại xe đã chọn.',
      );
      expect(backend.match(isPut)).toEqual([]);
    });

    it('clears an incompatible body and an unsupported trailer when the user changes the type', async () => {
      await open();
      await fill('vehicleType', 'TRACTOR');
      // TRACTOR takes no body: a note instead of the field.
      expect(input('bodyType')?.tagName).toBe('P');
      expect(input('bodyType')?.textContent?.trim()).toBe(
        'Loại xe này không có thùng hàng.',
      );
      expect(input('hasTrailer')?.checked).toBe(true);

      await fill('vehicleType', 'VAN');
      expect(input('bodyType')?.tagName).toBe('SELECT');
      expect(input('bodyType')?.value).toBe('');
      expect(input('hasTrailer')).toBeNull();
      expect(input('trailerType')).toBeNull();
    });

    it('still offers the vehicle’s inactive body after the user switches the type away and back', async () => {
      await open({ ...truck, bodyType: 'FLATBED' });
      await fill('vehicleType', 'TRACTOR');
      await fill('vehicleType', 'TRUCK');
      // Cleared by the user's change, but still selectable: it is the
      // vehicle's own body type.
      expect(input('bodyType')?.value).toBe('');
      expect(optionsOf('bodyType').map((o) => o.value)).toEqual([
        '',
        'BOX',
        'FLATBED',
      ]);
      await fill('bodyType', 'FLATBED');
      expect(save()?.getAttribute('aria-disabled')).toBe('true'); // unchanged
    });
  });

  describe('trailer', () => {
    it('clears the trailer details when the box is unticked and sends them as null', async () => {
      await open();
      await toggleTrailer();
      expect(input('trailerType')).toBeNull();
      await submit();
      const request = await putRequest();
      const body = request.request.body as UpdateVehicleRequest;
      expect(body.specification.hasTrailer).toBe(false);
      expect(body.specification.trailerType).toBeNull();
      expect(body.specification.trailerGrossWeight).toBeNull();
      request.flush({ ...truck, hasTrailer: false });
      await settle();
    });

    it('requires the trailer type and weight once the box is ticked', async () => {
      await open({
        ...truck,
        hasTrailer: false,
        trailerType: null,
        trailerGrossWeight: null,
      });
      await toggleTrailer();
      await submit();
      expect(errorOf('trailerType')).toBe('Vui lòng chọn loại rơ moóc.');
      expect(errorOf('trailerGrossWeight')).toBe('Vui lòng nhập giá trị này.');
      expect(backend.match(isPut)).toEqual([]);
    });
  });

  describe('validation', () => {
    it.each([
      [
        'designGrossWeight',
        '0',
        'Khối lượng phải lớn hơn 0 và không quá 500.000 kg.',
      ],
      [
        'designGrossWeight',
        '500000,01',
        'Khối lượng phải lớn hơn 0 và không quá 500.000 kg.',
      ],
      ['designGrossWeight', '1,234', 'Tối đa 2 chữ số thập phân.'],
      [
        'payloadCapacity',
        '15000,01',
        'Tải trọng phải từ 0 đến khối lượng toàn bộ thiết kế.',
      ],
      ['length', '50,01', 'Chiều dài phải lớn hơn 0 và không quá 50 m.'],
      ['width', '10,01', 'Chiều rộng phải lớn hơn 0 và không quá 10 m.'],
      ['height', '', 'Vui lòng nhập giá trị này.'],
      [
        'volume',
        '99,55',
        'Thể tích phải lớn hơn 0 và không quá chiều dài × chiều rộng × chiều cao.',
      ],
      ['manufactureYear', '1949', 'Năm sản xuất là số nguyên từ 1950 đến'],
      ['manufacturer', 'x'.repeat(101), 'Tối đa 100 ký tự.'],
      ['color', 'x'.repeat(51), 'Tối đa 50 ký tự.'],
      ['trailerGrossWeight', '1.5.0', 'Vui lòng nhập một số, ví dụ 8250,5.'],
    ] as const)(
      'refuses %s = %j without a request',
      async (field, value, message) => {
        await open();
        await fill(field, value);
        await submit();
        expect(errorOf(field)).toContain(message);
        expect(backend.match(isPut)).toEqual([]);
        expect(document.activeElement?.id).toBe(`fp-veh-edit-${field}`);
      },
    );

    it.each([
      ['designGrossWeight', '500000'],
      ['payloadCapacity', '15000'],
      ['payloadCapacity', '0'],
      ['length', '50'],
      ['volume', '74,48'],
    ] as const)('accepts the boundary %s = %j', async (field, value) => {
      await open();
      await fill(field, value);
      await submit();
      expect(errorOf(field)).toBeNull();
      (await putRequest()).flush(truck);
      await settle();
    });
  });

  describe('saving', () => {
    it('offers no save while nothing changed and sends nothing', async () => {
      await open();
      expect(save()?.getAttribute('aria-disabled')).toBe('true');
      expect(text('.unchanged')).toBe('Chưa có thay đổi nào để lưu.');
      await submit();
      expect(backend.match(isPut)).toEqual([]);

      // Typing the same value differently is still no change.
      await fill('payloadCapacity', '8250.50');
      await fill('manufacturer', '  Hino ');
      expect(save()?.getAttribute('aria-disabled')).toBe('true');
    });

    it('sends exactly { specification } with all 17 fields, typed values normalized', async () => {
      await open();
      await fill('manufacturer', '  Hino   Motors ');
      await fill('payloadCapacity', '9000,25');
      await fill('volume', '');
      await fill('transmissionType', '');
      await submit();

      const request = await putRequest();
      expect(request.request.url).toBe(`/api/vehicles/${ID}`);
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({
        specification: {
          ...truckSpecification,
          manufacturer: 'Hino Motors',
          payloadCapacity: 9000.25,
          volume: null,
          transmissionType: null,
        },
      });
      expect(Object.keys(request.request.body as object)).toEqual([
        'specification',
      ]);
      expect(
        Object.keys(
          (request.request.body as UpdateVehicleRequest).specification,
        ),
      ).toHaveLength(17);
      request.flush(truck);
      await settle();
    });

    it('clears optional fields by sending null', async () => {
      await open();
      for (const field of [
        'manufacturer',
        'model',
        'manufactureYear',
        'color',
        'volume',
      ] as const) {
        await fill(field, '');
      }
      await fill('specialVehicleType', '');
      await submit();
      const spec = ((await putRequest()).request.body as UpdateVehicleRequest)
        .specification;
      expect(spec).toMatchObject({
        manufacturer: null,
        model: null,
        manufactureYear: null,
        color: null,
        volume: null,
        specialVehicleType: null,
      });
      backend.match(isPut).forEach((r) => r.flush(truck));
    });

    it('opens the detail page after a save, with the notice and the list to return to', async () => {
      await signInForTest(aUser());
      await harness.navigateByUrl('/vehicles');
      await router.navigate(['/vehicles', ID, 'edit'], {
        state: { vehicleListQuery: { status: 'ACTIVE' } },
      });
      await settle();
      await answerMaster();
      await answerVehicle(truck);
      await fill('color', 'Xanh');
      await submit();
      expect(save()?.getAttribute('aria-disabled')).toBe('true');
      expect(text('button.submit')).toBe('Đang lưu…');

      (await putRequest()).flush({ ...truck, color: 'Xanh' });
      await settle();
      expect(url()).toBe(`/vehicles/${ID}`);
      const navigation = router.lastSuccessfulNavigation();
      expect(navigation?.extras.replaceUrl).toBe(true);
      expect(navigation?.extras.state).toEqual({
        vehicleListQuery: { status: 'ACTIVE' },
      });
      expect(TestBed.inject(VehicleSavedNotice).take(ID)).toBe(true);
    });

    it('sends one request however often Save is pressed', async () => {
      await open();
      await fill('color', 'Xanh');
      save()?.click();
      save()?.click();
      el()?.querySelector('form')?.dispatchEvent(new Event('submit'));
      await settle();
      const [request, ...others] = backend.match(isPut);
      expect(others).toHaveLength(0);
      request.flush(truck);
      await settle();
    });

    it('lets Cancel go back to the detail page with the list to return to', async () => {
      await signInForTest(aUser());
      await harness.navigateByUrl('/vehicles');
      await router.navigate(['/vehicles', ID, 'edit'], {
        state: { vehicleListQuery: { page: '3' } },
      });
      await settle();
      await answerMaster();
      await answerVehicle(truck);
      await fill('color', 'Xanh');

      el()?.querySelector<HTMLAnchorElement>('a.cancel')?.click();
      await settle();
      expect(url()).toBe(`/vehicles/${ID}`);
      expect(router.lastSuccessfulNavigation()?.extras.state).toEqual({
        vehicleListQuery: { page: '3' },
      });
      expect(backend.match(isPut)).toEqual([]);
    });
  });

  describe('refusals', () => {
    async function openChanged() {
      await open();
      await fill('length', '9,6');
      await submit();
    }

    it('shows a 400 errorCode on its field and keeps what was typed', async () => {
      await openChanged();
      await answerPutWithError(400, {
        status: 400,
        errorCode: 'Vehicle.DimensionsInvalid',
      });
      expect(errorOf('length')).toContain('Chiều dài (tối đa 50 m)');
      expect(alert()).toContain('Vui lòng sửa các trường được đánh dấu');
      expect(input('length')?.value).toBe('9,6');
      expect(document.activeElement?.id).toBe('fp-veh-edit-length');

      await fill('length', '9,7');
      expect(errorOf('length')).toBeNull();
    });

    it('shows ValidationProblemDetails errors on their fields', async () => {
      await openChanged();
      await answerPutWithError(400, {
        status: 400,
        errors: { 'Specification.Width': ['The field Width is invalid.'] },
      });
      expect(errorOf('width')).not.toBeNull();
      expect(input('width')?.value).toBe('2,45');
    });

    it('explains a 400 without a field above the form', async () => {
      await openChanged();
      await answerPutWithError(400, {
        status: 400,
        errorCode: 'Vehicle.CodeInvalid',
      });
      expect(alert()).toContain(
        'Loại rơ moóc, hộp số hoặc loại xe chuyên dùng',
      );
    });

    it('turns a 403 into “no permission” and offers no form', async () => {
      await openChanged();
      await answerPutWithError(403, {
        status: 403,
        errorCode: 'Vehicle.Forbidden',
      });
      expect(el()?.querySelector('form')).toBeNull();
      expect(text('fp-ui-empty-state')).toContain(
        'Bạn không có quyền chỉnh sửa phương tiện này',
      );
      expect(backend.match(isPut)).toEqual([]);
    });

    it('turns a 404 into not-found', async () => {
      await openChanged();
      await answerPutWithError(404, {
        status: 404,
        errorCode: 'Vehicle.NotFound',
      });
      expect(text('fp-ui-empty-state')).toContain('Không tìm thấy phương tiện');
    });

    it('asks for a reload after a 409 and blocks Save until then', async () => {
      await openChanged();
      await answerPutWithError(409, {
        status: 409,
        errorCode: 'Vehicle.ConcurrentModification',
        traceId: 'trace-9',
      });
      expect(alert()).toContain('đã bị thay đổi trong lúc lưu');
      expect(alert()).toContain('trace-9');
      expect(buttonNamed('Thử lại')).toBeUndefined();
      expect(save()?.getAttribute('aria-disabled')).toBe('true');
      await submit();
      expect(backend.match(isPut)).toEqual([]);

      buttonNamed('Tải lại thông tin phương tiện')?.click();
      await settle();
      await answerVehicle({ ...truck, length: 9.8 });
      expect(input('length')?.value).toBe('9,8');
      expect(alert()).toBeUndefined();
      await fill('length', '9,9');
      expect(save()?.hasAttribute('aria-disabled')).toBe(false);
    });

    it('turns a 422 Vehicle.Decommissioned into a read-only notice', async () => {
      await openChanged();
      await answerPutWithError(422, {
        status: 422,
        errorCode: 'Vehicle.Decommissioned',
      });
      expect(el()?.querySelector('form')).toBeNull();
      expect(text('fp-ui-empty-state')).toContain('đã ngừng sử dụng vĩnh viễn');
    });

    it('turns a 422 Vehicle.PartyNotActive into a read-only notice', async () => {
      await openChanged();
      await answerPutWithError(422, {
        status: 422,
        errorCode: 'Vehicle.PartyNotActive',
      });
      expect(el()?.querySelector('form')).toBeNull();
      expect(text('fp-ui-empty-state')).toContain(
        'Bên quản lý phương tiện hiện không hoạt động',
      );
    });

    it('offers Retry after a 429 (the API refused it), and resends only on click', async () => {
      await openChanged();
      (await putRequest()).flush(
        { status: 429 },
        {
          status: 429,
          statusText: 'Too Many Requests',
          headers: { 'Retry-After': '30' },
        },
      );
      await settle();
      expect(alert()).toBeTruthy();
      expect(backend.match(isPut)).toEqual([]);

      buttonNamed('Thử lại')?.click();
      await settle();
      (await putRequest()).flush(truck);
      await settle();
    });

    it.each([
      ['a 500', 500],
      ['a 503', 503],
    ])(
      'never resends after %s: the outcome is unknown',
      async (_name, status) => {
        await openChanged();
        await answerPutWithError(status, { status, traceId: 'trace-5' });
        expect(alert()).toContain('Không xác nhận được kết quả lưu');
        expect(alert()).toContain('trace-5');
        expect(buttonNamed('Thử lại')).toBeUndefined();
        expect(buttonNamed('Tải lại thông tin phương tiện')).toBeDefined();
        expect(save()?.getAttribute('aria-disabled')).toBe('true');
        await submit();
        expect(backend.match(isPut)).toEqual([]);
        expect(input('length')?.value).toBe('9,6');
      },
    );

    it('never resends after a network failure', async () => {
      await openChanged();
      (await putRequest()).error(new ProgressEvent('error'), { status: 0 });
      await settle();
      expect(alert()).toContain('Không xác nhận được kết quả lưu');
      expect(buttonNamed('Thử lại')).toBeUndefined();
      expect(backend.match(isPut)).toEqual([]);
    });
  });

  describe('session', () => {
    it('renews an expired token once and sends the update again', async () => {
      await open();
      await fill('color', 'Xanh');
      await submit();
      await answerPutWithError(401, { status: 401 });
      await respondTo('/api/auth/refresh-token', someTokens(aUser()));
      (await putRequest()).flush({ ...truck, color: 'Xanh' });
      await settle();
      expect(url()).toBe(`/vehicles/${ID}`);
    });

    it('clears the form at once on sign-out and drops a pending answer', async () => {
      await open();
      await fill('color', 'Xanh lá');
      await submit();
      const request = await putRequest();

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();
      expect(el()?.querySelector('form')).toBeNull();
      expect(el()?.textContent).not.toContain('51C12345');

      if (!request.cancelled) {
        request.flush(truck);
      }
      await settle();
      expect(url()).toBe(`/vehicles/${ID}/edit`);
      expect(TestBed.inject(VehicleSavedNotice).take(ID)).toBe(false);
      await respondToLogout();
      await signedOut;
    });

    it('reloads for another user and drops the previous user’s answer', async () => {
      await open();
      await fill('color', 'Xanh lá');
      await submit();
      const request = await putRequest();

      await signInForTest(aUser({ id: OTHER_USER }));
      await settle();
      expect(el()?.querySelector('form')).toBeNull();
      request.flush({ ...truck, color: 'Xanh lá' });
      await settle();
      expect(url()).toBe(`/vehicles/${ID}/edit`);

      await answerMaster();
      await answerVehicle({
        ...truck,
        color: 'Đỏ',
        permissions: READ_VEHICLE_PERMISSIONS,
      });
      // The new user's own permissions decide: read only.
      expect(el()?.querySelector('form')).toBeNull();
      expect(el()?.textContent).not.toContain('Xanh lá');
    });

    it('drops an answer for the vehicle shown before the route changed', async () => {
      await open();
      await fill('color', 'Xanh');
      await submit();
      const request = await putRequest();

      await harness.navigateByUrl(`/vehicles/${OTHER_ID}/edit`);
      await settle();
      request.flush(truck);
      await settle();
      expect(url()).toBe(`/vehicles/${OTHER_ID}/edit`);
      await answerVehicle({ ...truck, id: OTHER_ID, licensePlate: '29A99999' });
      expect(text('.identity .plate')).toBe('29A99999');
      expect(input('color')?.value).toBe('Trắng');
      expect(TestBed.inject(VehicleSavedNotice).take(ID)).toBe(false);
    });

    it('cancels the update in flight when the page is left', async () => {
      await open();
      await fill('color', 'Xanh');
      await submit();
      const request = await putRequest();
      await harness.navigateByUrl('/vehicles');
      await settle();
      expect(request.cancelled).toBe(true);
    });
  });
});
