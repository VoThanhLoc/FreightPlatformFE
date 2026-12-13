import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthSession, OrganizationContext } from '@freight-platform/auth';
import {
  provideAuthTesting,
  respondTo,
  respondToLogout,
  respondWithOrganizations,
  signInForTest,
} from '@freight-platform/auth/testing';
import {
  RegisterVehicleRequest,
  VehicleMasterData,
} from '@freight-platform/models';
import {
  anOrganization,
  aUser,
  aVehicle,
  someTokens,
  someVehicleMasterData,
} from '@freight-platform/models/testing';
import { VehicleRegisterPage } from './vehicle-register-page';

const ACME = '0193a8c0-0000-7000-8000-0000000000c1';
const GLOBEX = '0193a8c0-0000-7000-8000-0000000000c2';
const NEW_ID = '0193a8c0-0000-7000-8000-0000000000f9';
const OTHER_USER = '0193a8c0-0000-7000-8000-0000000000a7';

const acme = anOrganization({
  id: ACME,
  organizationCode: 'ACME',
  organizationName: 'Acme Logistics',
});
const globex = anOrganization({
  id: GLOBEX,
  organizationCode: 'GLOBEX',
  organizationName: 'Globex Freight',
  status: 'SUSPENDED',
});

/** The test master data plus an active van that takes no trailer. */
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
        compatibleBodyTypes: [],
      },
    ],
    bodyTypes: data.bodyTypes,
  };
};

const registered = aVehicle({
  id: NEW_ID,
  vehicleCode: 'VH-00000000F009',
  licensePlate: '51C12345',
  vehicleType: 'TRUCK',
  bodyType: 'BOX',
  ownershipStatus: 'PENDING_VERIFICATION',
  relation: 'MANAGER',
});

const isMasterData = (request: HttpRequest<unknown>) =>
  request.url === '/api/vehicle-types';
const isRegister = (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === '/api/vehicles';

type Field =
  | 'licensePlate'
  | 'ownerOrganizationId'
  | 'ownershipStartDate'
  | 'vehicleType'
  | 'bodyType'
  | 'manufacturer'
  | 'manufactureYear'
  | 'designGrossWeight'
  | 'payloadCapacity'
  | 'length'
  | 'width'
  | 'height'
  | 'volume'
  | 'trailerType'
  | 'trailerGrossWeight'
  | 'transmissionType';

describe('VehicleRegisterPage', () => {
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
          { path: 'vehicles/new', component: VehicleRegisterPage },
          { path: 'vehicles/:vehicleId', children: [] },
          { path: 'organizations/new', children: [] },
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
    document.querySelector('fp-vehicle-register-page') as HTMLElement;
  const text = (selector: string) =>
    el()?.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
  const input = (field: Field | 'hasTrailer') =>
    el().querySelector<HTMLInputElement & HTMLSelectElement>(
      `#fp-veh-${field}`,
    );
  const errorOf = (field: Field | 'ownerType' | 'hasTrailer') =>
    el()
      .querySelector(`#fp-veh-${field}-error`)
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
  const buttonNamed = (name: string) =>
    Array.from(el().querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.replace(/\s+/g, ' ').trim() === name,
    );
  const linkNamed = (name: string) =>
    Array.from(el().querySelectorAll<HTMLAnchorElement>('a')).find(
      (link) => link.textContent?.replace(/\s+/g, ' ').trim() === name,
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
  const registerRequest = () => pending(isRegister, 'The registration');

  async function open(data: VehicleMasterData = master()) {
    await signInForTest(aUser());
    await harness.navigateByUrl('/vehicles/new');
    await settle();
    (await pending(isMasterData, 'The master data')).flush(data);
    await settle();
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

  async function choose(owner: 'USER' | 'ORGANIZATION') {
    el().querySelector<HTMLInputElement>(`#fp-veh-ownerType-${owner}`)?.click();
    await settle();
  }

  async function toggleTrailer() {
    input('hasTrailer')?.click();
    await settle();
  }

  /** The required fields of a personal truck with a box. */
  async function fillRequired() {
    await fill('licensePlate', '51c-123.45');
    await choose('USER');
    await fill('ownershipStartDate', '2026-12-01');
    await fill('vehicleType', 'TRUCK');
    await fill('bodyType', 'BOX');
    await fill('designGrossWeight', '15000');
    await fill('payloadCapacity', '8250,5');
    await fill('length', '9.5');
    await fill('width', '2,45');
    await fill('height', '3.2');
  }

  async function submit() {
    el().querySelector<HTMLButtonElement>('button.submit')?.click();
    await settle();
  }

  async function answerWithError(
    status: number,
    body: object = { status, traceId: 'trace-7' },
  ) {
    (await registerRequest()).flush(body, { status, statusText: 'Error' });
    await settle();
  }

  describe('master data', () => {
    it('loads the vehicle types first, then shows the form', async () => {
      await signInForTest(aUser());
      await harness.navigateByUrl('/vehicles/new');
      await settle();
      expect(text('fp-ui-loading-state')).toContain('Đang tải danh mục');
      expect(el().querySelector('form')).toBeNull();

      (await pending(isMasterData, 'The master data')).flush(master());
      await settle();
      expect(el().querySelector('form')).not.toBeNull();
      expect(text('h1')).toBe('Đăng ký phương tiện');
    });

    it('offers active vehicle types only, by their master-data names', async () => {
      await open();
      expect(optionsOf('vehicleType')).toEqual([
        { value: '', label: 'Chọn loại xe', disabled: true },
        { value: 'TRUCK', label: 'Xe tải', disabled: false },
        { value: 'TRACTOR', label: 'Đầu kéo', disabled: false },
        { value: 'VAN', label: 'Xe van', disabled: false },
      ]);
    });

    it('explains a failure and loads the types again on request', async () => {
      await signInForTest(aUser());
      await harness.navigateByUrl('/vehicles/new');
      await settle();
      (await pending(isMasterData, 'The master data')).flush(
        { status: 500 },
        { status: 500, statusText: 'Error' },
      );
      await settle();
      expect(text('fp-ui-error-state')).toContain(
        'Không tải được danh mục loại xe',
      );
      expect(el().querySelector('form')).toBeNull();

      buttonNamed('Tải lại danh mục')?.click();
      buttonNamed('Tải lại danh mục')?.click();
      await settle();
      (await pending(isMasterData, 'The master data again')).flush(master());
      await settle();
      expect(el().querySelector('form')).not.toBeNull();
    });
  });

  describe('dependent fields', () => {
    it('offers the active body types the chosen type accepts', async () => {
      await open();
      expect(optionsOf('bodyType')).toEqual([
        { value: '', label: 'Chọn loại xe trước', disabled: false },
      ]);

      await fill('vehicleType', 'TRUCK');
      // FLATBED fits a truck but is inactive.
      expect(optionsOf('bodyType')).toEqual([
        { value: '', label: 'Chọn loại thùng', disabled: true },
        { value: 'BOX', label: 'Thùng kín', disabled: false },
      ]);

      await fill('vehicleType', 'VAN');
      expect(optionsOf('bodyType')[0]).toEqual({
        value: '',
        label: 'Không chọn',
        disabled: false,
      });
    });

    it('says a type without a cargo body takes none, and clears a body type that no longer fits', async () => {
      await open();
      await fill('vehicleType', 'TRUCK');
      await fill('bodyType', 'BOX');

      await fill('vehicleType', 'TRACTOR');
      expect(input('bodyType')?.tagName).toBe('P');
      expect(text('#fp-veh-bodyType')).toBe('Loại xe này không có thùng hàng.');

      await fill('vehicleType', 'TRUCK');
      expect(input('bodyType')?.value).toBe('');
    });

    it('shows the trailer fields only with a trailer, and clears them when it is unticked', async () => {
      await open();
      await fill('vehicleType', 'TRUCK');
      expect(input('trailerType')).toBeNull();

      await toggleTrailer();
      expect(optionsOf('trailerType').map((o) => o.label)).toEqual([
        'Chọn loại rơ moóc',
        'Sơ mi rơ moóc',
        'Rơ moóc',
        'Khác',
      ]);
      await fill('trailerType', 'FULL_TRAILER');
      await fill('trailerGrossWeight', '9000');

      await toggleTrailer();
      expect(input('trailerType')).toBeNull();
      await toggleTrailer();
      expect(input('trailerType')?.value).toBe('');
      expect(input('trailerGrossWeight')?.value).toBe('');
    });

    it('drops the trailer when a type without trailer support is chosen', async () => {
      await open();
      await fill('vehicleType', 'TRUCK');
      await toggleTrailer();
      await fill('trailerType', 'SEMI_TRAILER');

      await fill('vehicleType', 'VAN');
      expect(input('hasTrailer')).toBeNull();
      expect(text('fieldset:nth-of-type(5)')).toContain(
        'Loại xe này không đăng ký kèm rơ moóc.',
      );
      expect(input('trailerType')).toBeNull();
    });
  });

  describe('validation', () => {
    it('sends nothing while fields are missing, marks them and focuses the first', async () => {
      await open();
      await submit();

      expect(backend.match(isRegister)).toHaveLength(0);
      expect(errorOf('licensePlate')).toBe('Vui lòng nhập biển số.');
      expect(errorOf('ownerType')).toBe('Vui lòng chọn chủ sở hữu.');
      expect(errorOf('ownershipStartDate')).toBe(
        'Vui lòng chọn ngày bắt đầu sở hữu.',
      );
      expect(errorOf('vehicleType')).toBe('Vui lòng chọn loại xe.');
      expect(errorOf('designGrossWeight')).toBe('Vui lòng nhập giá trị này.');
      expect(errorOf('volume')).toBeNull();
      expect(input('licensePlate')?.getAttribute('aria-invalid')).toBe('true');
      expect(input('licensePlate')?.getAttribute('aria-describedby')).toContain(
        'fp-veh-licensePlate-error',
      );
      expect(document.activeElement).toBe(input('licensePlate'));
    });

    it('shows a field’s problem once it is left, before any submit', async () => {
      await open();
      await fill('licensePlate', '123');
      expect(errorOf('licensePlate')).toContain('4–12 chữ cái');
      expect(errorOf('vehicleType')).toBeNull();
    });

    it('checks the cross-field limits: payload, volume and the future date', async () => {
      await open();
      await fillRequired();
      await fill('payloadCapacity', '15000,01');
      await fill('volume', '74.49');
      await fill('ownershipStartDate', '2999-01-01');
      await submit();

      expect(backend.match(isRegister)).toHaveLength(0);
      expect(errorOf('payloadCapacity')).toBe(
        'Tải trọng phải từ 0 đến khối lượng toàn bộ thiết kế.',
      );
      expect(errorOf('volume')).toContain('chiều dài × chiều rộng × chiều cao');
      expect(errorOf('ownershipStartDate')).toBe(
        'Ngày bắt đầu sở hữu không được ở tương lai.',
      );
      expect(document.activeElement).toBe(input('ownershipStartDate'));
    });

    it('limits the date picker to today in UTC', async () => {
      await open();
      expect(input('ownershipStartDate')?.max).toBe(
        new Date().toISOString().slice(0, 10),
      );
    });
  });

  describe('owner', () => {
    it('loads the caller’s organizations only when an organization owner is chosen', async () => {
      await open();
      await choose('USER');
      expect(input('ownerOrganizationId')).toBeNull();

      await choose('ORGANIZATION');
      expect(text('#fp-veh-ownerOrganizationId')).toBe('Đang tải tổ chức…');
      await respondWithOrganizations([acme, globex]);
      await settle();

      expect(optionsOf('ownerOrganizationId')).toEqual([
        { value: '', label: 'Chọn tổ chức', disabled: true },
        { value: ACME, label: 'Acme Logistics (ACME)', disabled: false },
        {
          value: GLOBEX,
          label: 'Globex Freight (GLOBEX) – Tạm ngưng',
          disabled: true,
        },
      ]);

      // Back and forth: loaded once.
      await choose('USER');
      await choose('ORGANIZATION');
      expect(optionsOf('ownerOrganizationId')).toHaveLength(3);
    });

    it('needs an organization to be chosen', async () => {
      await open();
      await fillRequired();
      await choose('ORGANIZATION');
      await respondWithOrganizations([acme]);
      await settle();
      await submit();

      expect(backend.match(isRegister)).toHaveLength(0);
      expect(errorOf('ownerOrganizationId')).toBe(
        'Vui lòng chọn tổ chức sở hữu xe.',
      );
    });

    it('explains a failed organization list and loads it again on request', async () => {
      await open();
      await choose('ORGANIZATION');
      (
        await pending(
          (r) => r.url === '/api/organizations',
          'The organizations',
        )
      ).flush({ status: 503 }, { status: 503, statusText: 'Error' });
      await settle();
      expect(text('#fp-veh-ownerOrganizationId')).toContain(
        'Không tải được danh sách tổ chức của bạn.',
      );

      buttonNamed('Thử lại')?.click();
      await settle();
      await respondWithOrganizations([acme]);
      await settle();
      expect(optionsOf('ownerOrganizationId')).toHaveLength(2);
    });

    it('offers to create an organization when the caller has none', async () => {
      await open();
      await choose('ORGANIZATION');
      await respondWithOrganizations([]);
      await settle();

      expect(text('#fp-veh-ownerOrganizationId')).toContain(
        'Bạn chưa là thành viên của tổ chức nào.',
      );
      expect(linkNamed('Tạo tổ chức')?.getAttribute('href')).toBe(
        '/organizations/new',
      );
    });
  });

  describe('submission', () => {
    it('posts every property for a personal vehicle', async () => {
      await open();
      await fillRequired();
      await submit();

      const request = await registerRequest();
      expect(request.request.body).toEqual({
        licensePlate: '51C12345',
        specification: {
          vehicleType: 'TRUCK',
          bodyType: 'BOX',
          manufacturer: null,
          model: null,
          manufactureYear: null,
          color: null,
          designGrossWeight: 15000,
          payloadCapacity: 8250.5,
          length: 9.5,
          width: 2.45,
          height: 3.2,
          volume: null,
          hasTrailer: false,
          trailerType: null,
          trailerGrossWeight: null,
          transmissionType: null,
          specialVehicleType: null,
        },
        ownerType: 'USER',
        ownerOrganizationId: null,
        ownershipStartDate: '2026-12-01',
      } satisfies RegisterVehicleRequest);
      request.flush(registered, { status: 201, statusText: 'Created' });
      await settle();
    });

    it('posts the organization and the optional values for an organization vehicle', async () => {
      await open();
      await fillRequired();
      await choose('ORGANIZATION');
      await respondWithOrganizations([acme, globex]);
      await settle();
      await fill('ownerOrganizationId', ACME);
      await fill('manufacturer', ' Hino ');
      await fill('manufactureYear', '2022');
      await fill('transmissionType', 'MANUAL');
      await fill('volume', '52,75');
      await toggleTrailer();
      await fill('trailerType', 'SEMI_TRAILER');
      await fill('trailerGrossWeight', '12000');
      await submit();

      const body = (await registerRequest()).request
        .body as RegisterVehicleRequest;
      expect(body.ownerType).toBe('ORGANIZATION');
      expect(body.ownerOrganizationId).toBe(ACME);
      expect(body.specification).toMatchObject({
        manufacturer: 'Hino',
        manufactureYear: 2022,
        transmissionType: 'MANUAL',
        volume: 52.75,
        hasTrailer: true,
        trailerType: 'SEMI_TRAILER',
        trailerGrossWeight: 12000,
      });
      backend.match(isRegister);
    });

    it('sends one request however often Register is clicked', async () => {
      await open();
      await fillRequired();
      const button = el().querySelector<HTMLButtonElement>('button.submit');
      button?.click();
      button?.click();
      await settle();
      button?.click();
      await settle();

      const request = await registerRequest();
      expect(button?.getAttribute('aria-disabled')).toBe('true');
      expect(text('button.submit')).toBe('Đang đăng ký…');
      request.flush(registered, { status: 201, statusText: 'Created' });
      await settle();
    });

    it('shows the registered vehicle with its pending ownership verification and links to it', async () => {
      await open();
      await fillRequired();
      await submit();
      (await registerRequest()).flush(registered, {
        status: 201,
        statusText: 'Created',
      });
      await settle();

      expect(el().querySelector('form')).toBeNull();
      expect(text('.result h2')).toBe('Đã đăng ký phương tiện');
      expect(document.activeElement).toBe(el().querySelector('.result h2'));
      expect(text('.summary')).toContain('51C12345');
      expect(text('.summary')).toContain('VH-00000000F009');
      expect(text('.summary')).toContain('Xe tải');
      expect(text('.summary fp-ui-status-tag')).toBe('Chờ xác minh');
      expect(text('.note')).toContain(
        'đang chờ quản trị viên nền tảng xác minh',
      );
      expect(text('.result')).not.toContain('Đã xác minh');
      expect(linkNamed('Xem chi tiết phương tiện')?.getAttribute('href')).toBe(
        `/vehicles/${NEW_ID}`,
      );
      expect(router.url).toBe('/vehicles/new');
    });

    it('reports the ownership status the API returned, whatever it is', async () => {
      await open();
      await fillRequired();
      await submit();
      (await registerRequest()).flush(
        aVehicle({ id: NEW_ID, ownershipStatus: 'NOT_VERIFIED' }),
        { status: 201, statusText: 'Created' },
      );
      await settle();
      expect(text('.summary fp-ui-status-tag')).toBe('Chưa xác minh');
      expect(text('.note')).toBe('Quyền sở hữu chưa được xác minh.');
    });

    it('starts an empty form for another vehicle', async () => {
      await open();
      await fillRequired();
      await submit();
      (await registerRequest()).flush(registered, {
        status: 201,
        statusText: 'Created',
      });
      await settle();

      buttonNamed('Đăng ký xe khác')?.click();
      await settle();
      expect(el().querySelector('.result')).toBeNull();
      expect(input('licensePlate')?.value).toBe('');
      expect(errorOf('licensePlate')).toBeNull();
      expect(document.activeElement).toBe(input('licensePlate'));
    });
  });

  describe('refusals', () => {
    it('puts a field errorCode on its field and keeps what was typed', async () => {
      await open();
      await fillRequired();
      await submit();
      await answerWithError(400, {
        status: 400,
        errorCode: 'Vehicle.BodyTypeIncompatible',
        detail: 'This body type cannot be fitted to this vehicle type.',
      });

      expect(errorOf('bodyType')).toBe(
        'Loại thùng này không lắp được cho loại xe đã chọn.',
      );
      expect(alert()).toContain('Vui lòng sửa các trường được đánh dấu.');
      expect(alert()).not.toContain('cannot be fitted');
      expect(input('licensePlate')?.value).toBe('51c-123.45');
      expect(input('payloadCapacity')?.value).toBe('8250,5');
      expect(document.activeElement).toBe(input('bodyType'));

      // Editing the field clears the API's message.
      await fill('vehicleType', 'VAN');
      expect(errorOf('bodyType')).toBeNull();
    });

    it('puts ASP.NET model-validation errors on their fields', async () => {
      await open();
      await fillRequired();
      await submit();
      await answerWithError(400, {
        status: 400,
        title: 'One or more validation errors occurred.',
        errors: {
          'Specification.DesignGrossWeight': ['The field is required.'],
          LicensePlate: ['The field is too long.'],
        },
      });

      expect(errorOf('designGrossWeight')).toBe('Giá trị này không hợp lệ.');
      expect(errorOf('licensePlate')).toBe('Giá trị này không hợp lệ.');
      expect(alert()).not.toContain('required');
    });

    it('explains a 403 for the chosen organization, on the field and above the form', async () => {
      await open();
      await fillRequired();
      await choose('ORGANIZATION');
      await respondWithOrganizations([acme]);
      await settle();
      await fill('ownerOrganizationId', ACME);
      await submit();
      await answerWithError(403, {
        status: 403,
        errorCode: 'Vehicle.OwnerOrganizationNotAllowed',
      });

      const message =
        'Bạn không có quyền đăng ký xe cho chủ sở hữu đã chọn. Chỉ có thể đăng ký cho chính bạn hoặc cho tổ chức đang hoạt động mà bạn được phép quản lý quyền sở hữu xe.';
      expect(alert()).toContain(message);
      expect(errorOf('ownerOrganizationId')).toBe(message);
      expect(buttonNamed('Thử lại')).toBeUndefined();
      expect(backend.match(isRegister)).toHaveLength(0);
    });

    it('explains a 409 duplicate plate on the plate field', async () => {
      await open();
      await fillRequired();
      await submit();
      await answerWithError(409, {
        status: 409,
        errorCode: 'Vehicle.LicensePlateInUse',
      });

      expect(errorOf('licensePlate')).toBe(
        'Biển số này đã được đăng ký cho một xe khác.',
      );
      expect(linkNamed('Tìm biển số trong danh sách')).toBeUndefined();
    });

    it('puts a 422 future start date on the date field', async () => {
      await open();
      await fillRequired();
      await submit();
      await answerWithError(422, {
        status: 422,
        errorCode: 'Ownership.StartInFuture',
      });
      expect(errorOf('ownershipStartDate')).toBe(
        'Ngày bắt đầu sở hữu không được ở tương lai.',
      );
    });

    it('shows other 422 business rules above the form, without the server text', async () => {
      await open();
      await fillRequired();
      await submit();
      await answerWithError(422, {
        status: 422,
        errorCode: 'Vehicle.Something',
        detail: 'Internal rule text',
        traceId: 'trace-422',
      });
      expect(alert()).toContain(
        'Không thể thực hiện thao tác này ở trạng thái hiện tại.',
      );
      expect(alert()).toContain('trace-422');
      expect(alert()).not.toContain('Internal rule text');
    });
  });

  describe('unknown outcome', () => {
    it.each([
      ['a 500', 500],
      ['a network failure', 0],
    ])(
      'never resends after %s and points to the list filtered by the plate',
      async (_, status) => {
        await open();
        await fillRequired();
        await submit();
        const request = await registerRequest();
        if (status) {
          request.flush(
            { status, traceId: 'trace-5xx' },
            { status, statusText: 'Error' },
          );
        } else {
          request.error(new ProgressEvent('error'), { status: 0 });
        }
        await settle();

        expect(alert()).toContain(
          'Không xác nhận được kết quả đăng ký. Phương tiện có thể đã được đăng ký.',
        );
        expect(buttonNamed('Thử lại')).toBeUndefined();
        const link = linkNamed('Tìm biển số trong danh sách');
        expect(link?.getAttribute('href')).toBe(
          '/vehicles?licensePlate=51C12345',
        );
        expect(backend.match(isRegister)).toHaveLength(0);
        expect(input('licensePlate')?.value).toBe('51c-123.45');
      },
    );

    it('says a later duplicate plate may be the earlier attempt', async () => {
      await open();
      await fillRequired();
      await submit();
      await answerWithError(502);

      await submit();
      await answerWithError(409, {
        status: 409,
        errorCode: 'Vehicle.LicensePlateInUse',
      });
      expect(errorOf('licensePlate')).toContain(
        'có thể bởi chính lần gửi trước của bạn',
      );
      expect(linkNamed('Tìm biển số trong danh sách')).toBeDefined();
    });
  });

  describe('session', () => {
    it('renews an expired token once and sends the registration again', async () => {
      await open();
      await fillRequired();
      await submit();
      await answerWithError(401, { status: 401 });
      await respondTo('/api/auth/refresh-token', someTokens(aUser()));
      const retried = await registerRequest();
      retried.flush(registered, { status: 201, statusText: 'Created' });
      await settle();
      expect(text('.result h2')).toBe('Đã đăng ký phương tiện');
    });

    it('clears the form at once on sign-out and drops a pending answer', async () => {
      await open();
      await fillRequired();
      await submit();
      const request = await registerRequest();

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();
      // Nobody is signed in: nothing typed stays on screen.
      expect(el().querySelector('form')).toBeNull();
      expect(el().textContent).not.toContain('51c-123.45');

      if (!request.cancelled) {
        request.flush(registered, { status: 201, statusText: 'Created' });
      }
      await settle();
      expect(el().querySelector('.result')).toBeNull();
      expect(el().querySelector('.alert')).toBeNull();
      await respondToLogout();
      await signedOut;
    });

    it('clears what was typed and drops a pending answer when another user signs in', async () => {
      await open();
      await fillRequired();
      await submit();
      const request = await registerRequest();

      await signInForTest(aUser({ id: OTHER_USER }));
      request.flush(registered, { status: 201, statusText: 'Created' });
      await settle();
      // The new user's master data.
      (await pending(isMasterData, 'The master data')).flush(master());
      await settle();

      expect(el().querySelector('.result')).toBeNull();
      expect(el().querySelector('.alert')).toBeNull();
      expect(input('licensePlate')?.value).toBe('');
      expect(errorOf('licensePlate')).toBeNull();
      expect(
        el().querySelector('button.submit')?.hasAttribute('aria-disabled'),
      ).toBe(false);
    });

    it('loads the new user’s organizations, not the previous user’s', async () => {
      await open();
      await choose('ORGANIZATION');
      await respondWithOrganizations([acme]);
      await settle();

      await signInForTest(aUser({ id: OTHER_USER }));
      (await pending(isMasterData, 'The master data')).flush(master());
      await settle();
      expect(input('ownerOrganizationId')).toBeNull();

      await choose('ORGANIZATION');
      await respondWithOrganizations([globex]);
      await settle();
      expect(optionsOf('ownerOrganizationId').map((o) => o.value)).toEqual([
        '',
        GLOBEX,
      ]);
    });

    it('never reads or changes the active organization', async () => {
      const context = TestBed.inject(OrganizationContext);
      await signInForTest(aUser());
      await respondWithOrganizations([acme, globex]);
      await context.whenSettled();
      const active = context.activeOrganization()?.id;

      await harness.navigateByUrl('/vehicles/new');
      await settle();
      (await pending(isMasterData, 'The master data')).flush(master());
      await settle();
      await fillRequired();
      await choose('ORGANIZATION');
      await respondWithOrganizations([acme, globex]);
      await settle();
      await fill('ownerOrganizationId', ACME);
      await submit();
      (await registerRequest()).flush(registered, {
        status: 201,
        statusText: 'Created',
      });
      await settle();

      expect(context.activeOrganization()?.id).toBe(active);
    });
  });
});
