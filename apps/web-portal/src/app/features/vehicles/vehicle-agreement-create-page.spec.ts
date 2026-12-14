import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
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
  VehicleOwnership,
  VehiclePermissions,
} from '@freight-platform/models';
import {
  aUser,
  aVehicle,
  aVehicleAgreement,
  aVehicleOwnership,
} from '@freight-platform/models/testing';
import { VehicleAgreementCreatePage } from './vehicle-agreement-create-page';
import { VehicleOperatorSelection } from './vehicle-agreement-operator';
import { VehicleAgreementOperatorField } from './vehicle-agreement-operator-field';

const VEHICLE = '0193a8c0-0000-7000-8000-0000000000f1';
const OTHER_VEHICLE = '0193a8c0-0000-7000-8000-0000000000f2';
const OWNER = '0193a8c0-0000-7000-8000-0000000000a1';
const OPERATOR_USER = '0193a8c0-0000-7000-8000-0000000000a5';
const OPERATOR_ORG = '0193a8c0-0000-7000-8000-0000000000c1';
const CREATED = '0193a8c0-0000-7000-8000-0000000000e9';

const manager = aVehicle({
  id: VEHICLE,
  licensePlate: '51C-123.45',
  status: 'ACTIVE',
  ownershipStatus: 'VERIFIED',
  permissions: [
    VehiclePermissions.AgreementRead,
    VehiclePermissions.AgreementManage,
  ],
});
const verified = aVehicleOwnership({
  vehicleId: VEHICLE,
  ownerType: 'USER',
  ownerUserId: OWNER,
  ownershipStartDate: '2026-01-01',
  status: 'VERIFIED',
});
const userOperator: VehicleOperatorSelection = {
  type: 'USER',
  userId: OPERATOR_USER,
  fullName: 'Trần Thị Bình',
};
const orgOperator: VehicleOperatorSelection = {
  type: 'ORGANIZATION',
  organizationId: OPERATOR_ORG,
  organizationCode: 'VT-SAIGON',
  organizationName: 'Vận tải Sài Gòn',
  organizationType: 'TRANSPORT_COMPANY',
};

const agreementsUrl = (vehicle = VEHICLE) =>
  `/api/vehicles/${vehicle}/operating-agreements`;
const isVehicleRead =
  (vehicle = VEHICLE) =>
  (request: HttpRequest<unknown>) =>
    request.method === 'GET' && request.url === `/api/vehicles/${vehicle}`;
const isOwnershipRead = (request: HttpRequest<unknown>) =>
  request.method === 'GET' &&
  request.url === `/api/vehicles/${VEHICLE}/ownerships/current`;
const isCreate = (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === agreementsUrl();
const isDraftsRead = (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === agreementsUrl();

/** A draft as the API would return it for the request just sent. */
function draftLike(overrides: Partial<VehicleAgreement> = {}) {
  const now = new Date().toISOString();
  return aVehicleAgreement({
    id: CREATED,
    vehicleId: VEHICLE,
    ownerType: 'USER',
    ownerUserId: OWNER,
    ownerOrganizationId: null,
    agreementType: 'OWNER_OPERATED',
    operatorType: 'USER',
    operatorUserId: OWNER,
    operatorOrganizationId: null,
    exclusiveRights: true,
    startDate: '2026-02-01',
    endDate: null,
    agreementDocumentId: null,
    status: 'DRAFT',
    submittedAt: null,
    verifiedAt: null,
    verifiedByUserId: null,
    createdAt: now,
    updatedAt: now,
    canTerminate: true,
    ...overrides,
  });
}

describe('VehicleAgreementCreatePage', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'vehicles/:vehicleId', children: [] },
          {
            path: 'vehicles/:vehicleId/agreements/new',
            component: VehicleAgreementCreatePage,
          },
          { path: 'vehicles/:vehicleId/agreements/:agreementId', children: [] },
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
  const text = (selector: string) =>
    squash(el().querySelector(selector)?.textContent);
  const form = () => el().querySelector('[data-form="create-agreement"]');
  const submitButton = () => el().querySelector<HTMLButtonElement>('.submit');
  const button = (name: string) =>
    Array.from(el().querySelectorAll('button')).find(
      (b) => squash(b.textContent) === name,
    ) as HTMLButtonElement | undefined;
  const fieldError = (id: string) =>
    squash(
      el()
        .querySelector(`#${id}`)
        ?.closest('.field')
        ?.querySelector('.field-error')?.textContent,
    ) || null;
  const result = () => el().querySelector<HTMLElement>('[data-result]');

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

  function refuse(request: TestRequest, status: number, body: object) {
    request.flush(
      { status, traceId: 'trace-7', ...body },
      { status, statusText: 'Error' },
    );
  }

  async function answerContext(
    vehicle: Vehicle = manager,
    ownership: VehicleOwnership | number = verified,
  ) {
    (await one(isVehicleRead(), 'The vehicle')).flush(vehicle);
    await settle();
    if (!form() && !el().querySelector('fp-ui-loading-state')) {
      return; // Not allowed: the ownership is never read.
    }
    const read = await one(isOwnershipRead, 'The ownership');
    if (typeof ownership === 'number') {
      refuse(read, ownership, { errorCode: 'Ownership.NoVerifiedOwner' });
    } else {
      read.flush(ownership);
    }
    await settle();
  }

  async function open(
    vehicle: Vehicle = manager,
    ownership: VehicleOwnership | number = verified,
  ) {
    await signInForTest(aUser({ id: OWNER }));
    await harness.navigateByUrl(`/vehicles/${VEHICLE}/agreements/new`);
    await settle();
    await answerContext(vehicle, ownership);
  }

  async function choose(selector: string, value: string, event: string) {
    const input = el().querySelector<HTMLInputElement>(selector);
    if (!input) {
      throw new Error(`No ${selector}`);
    }
    input.value = value;
    input.dispatchEvent(new Event(event));
    await settle();
  }
  const chooseType = (type: string) =>
    choose('#fp-agreement-type', type, 'change');
  const typeStart = (date: string) =>
    choose('#fp-agreement-start', date, 'input');
  const typeEnd = (date: string) => choose('#fp-agreement-end', date, 'input');
  async function chooseOperator(selection: VehicleOperatorSelection) {
    harness.fixture.debugElement
      .query(By.directive(VehicleAgreementOperatorField))
      .componentInstance.selection.set(selection);
    await settle();
  }

  async function fill(
    type = 'OWNER_OPERATED',
    operator: VehicleOperatorSelection | null = null,
    start = '2026-02-01',
    end = '',
  ) {
    await chooseType(type);
    await typeStart(start);
    if (end) {
      await typeEnd(end);
    }
    if (operator) {
      await chooseOperator(operator);
    }
  }

  async function send(): Promise<TestRequest> {
    submitButton()?.click();
    await settle();
    return one(isCreate, 'The create request');
  }

  describe('what it needs before offering the form', () => {
    it('reads the vehicle, then its current ownership, and shows the owner read-only', async () => {
      await open();
      expect(form()).not.toBeNull();
      const owner = text('[data-owner]');
      expect(owner).toContain('51C-123.45');
      expect(owner).toContain(`Cá nhân · ${OWNER}`);
      expect(owner).toContain('1 thg 1, 2026');
      expect(
        el().querySelectorAll('[data-owner] input, [data-owner] select'),
      ).toHaveLength(0);
    });

    it.each<[string, Vehicle]>([
      [
        'read permission only',
        { ...manager, permissions: [VehiclePermissions.AgreementRead] },
      ],
      [
        'a manager relation without the permission',
        { ...manager, relation: 'MANAGER', permissions: [] },
      ],
      ['a decommissioned vehicle', { ...manager, status: 'DECOMMISSIONED' }],
      [
        'an ownership not verified',
        { ...manager, ownershipStatus: 'PENDING_VERIFICATION' },
      ],
    ])(
      'is not offered with %s (the ownership is not even read)',
      async (_, vehicle) => {
        await open(vehicle);
        expect(form()).toBeNull();
        expect(text('fp-ui-empty-state h2')).toBe(
          'Không thể tạo hợp đồng khai thác',
        );
        expect(backend.match(isOwnershipRead)).toHaveLength(0);
      },
    );

    it('offers nothing without a verified owner, and never makes the user the owner', async () => {
      await open(manager, 404);
      expect(form()).toBeNull();
      expect(text('fp-ui-empty-state h2')).toBe(
        'Phương tiện chưa có chủ sở hữu được xác minh',
      );
    });

    it('offers nothing when the current ownership is not VERIFIED', async () => {
      await open(manager, { ...verified, status: 'PENDING_VERIFICATION' });
      expect(form()).toBeNull();
      expect(text('fp-ui-empty-state h2')).toBe(
        'Phương tiện chưa có chủ sở hữu được xác minh',
      );
    });

    it('shows a retryable failure, and not found for a 404 vehicle', async () => {
      await signInForTest(aUser({ id: OWNER }));
      await harness.navigateByUrl(`/vehicles/${VEHICLE}/agreements/new`);
      await settle();
      refuse(await one(isVehicleRead(), 'The vehicle'), 500, {});
      await settle();
      expect(text('fp-ui-error-state')).toContain(
        'Không tải được thông tin phương tiện',
      );
      button('Thử lại')?.click();
      await settle();
      refuse(await one(isVehicleRead(), 'The vehicle again'), 404, {
        errorCode: 'Vehicle.NotFound',
      });
      await settle();
      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy phương tiện');
    });

    it('asks nothing for an id that cannot be a vehicle', async () => {
      await signInForTest(aUser({ id: OWNER }));
      await harness.navigateByUrl('/vehicles/not-a-guid/agreements/new');
      await settle();
      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy phương tiện');
    });
  });

  describe('the form', () => {
    it('sends nothing until the form is valid, and says why', async () => {
      await open();
      submitButton()?.click();
      await settle();
      expect(fieldError('fp-agreement-type')).toBe(
        'Vui lòng chọn loại hợp đồng.',
      );
      expect(fieldError('fp-agreement-start')).toBe(
        'Vui lòng chọn ngày bắt đầu.',
      );
      await chooseType('LEASE');
      await typeStart('2025-12-31');
      await typeEnd('2025-12-01');
      submitButton()?.click();
      await settle();
      expect(fieldError('fp-agreement-start')).toBe(
        'Ngày bắt đầu không được trước ngày bắt đầu sở hữu của chủ sở hữu hiện tại.',
      );
      expect(fieldError('fp-agreement-end')).toBe(
        'Ngày kết thúc không được trước ngày bắt đầu.',
      );
      expect(backend.match(isCreate)).toHaveLength(0);
    });

    it('shows no operator picker for OWNER_OPERATED, and one for every other type', async () => {
      await open();
      await chooseType('OWNER_OPERATED');
      expect(el().querySelector('fp-vehicle-operator-picker')).toBeNull();
      for (const type of ['LEASE', 'AFFILIATION', 'SERVICE_CONTRACT']) {
        await chooseType(type);
        expect(el().querySelector('fp-vehicle-operator-picker')).not.toBeNull();
      }
    });

    it('requires an operator other than OWNER_OPERATED', async () => {
      await open();
      await fill('LEASE');
      submitButton()?.click();
      await settle();
      expect(backend.match(isCreate)).toHaveLength(0);
      expect(text('fp-vehicle-agreement-operator-field')).toContain(
        'Vui lòng chọn bên khai thác',
      );
    });

    it('never sends the owner chosen as a different operator', async () => {
      await open();
      await fill('SERVICE_CONTRACT', {
        type: 'USER',
        userId: OWNER,
        fullName: 'Chủ xe',
      });
      submitButton()?.click();
      await settle();
      expect(backend.match(isCreate)).toHaveLength(0);
    });
  });

  describe('the request', () => {
    it('OWNER_OPERATED: no operator fields, calendar days as typed', async () => {
      await open();
      await fill('OWNER_OPERATED', null, '2026-02-01', '2026-12-31');
      const request = await send();
      expect(request.request.body).toEqual({
        agreementType: 'OWNER_OPERATED',
        startDate: '2026-02-01',
        endDate: '2026-12-31',
      });
      request.flush(draftLike({ endDate: '2026-12-31' }));
      await settle();
    });

    it.each<[string, VehicleOperatorSelection, object]>([
      [
        'LEASE',
        userOperator,
        { operatorType: 'USER', operatorUserId: OPERATOR_USER },
      ],
      [
        'AFFILIATION',
        orgOperator,
        { operatorType: 'ORGANIZATION', operatorOrganizationId: OPERATOR_ORG },
      ],
      [
        'SERVICE_CONTRACT',
        orgOperator,
        { operatorType: 'ORGANIZATION', operatorOrganizationId: OPERATOR_ORG },
      ],
    ])(
      '%s: the chosen operator by id, no owner, no end date when left empty',
      async (type, operator, fields) => {
        await open();
        await fill(type, operator);
        const request = await send();
        expect(request.request.body).toEqual({
          agreementType: type,
          startDate: '2026-02-01',
          ...fields,
        });
        request.flush(draftLike({ agreementType: type as never }));
        await settle();
      },
    );

    it('sends once: a second click while sending sends nothing', async () => {
      await open();
      await fill();
      const request = await send();
      expect(submitButton()?.disabled).toBe(true);
      submitButton()?.click();
      await settle();
      expect(backend.match(isCreate)).toHaveLength(0);
      request.flush(draftLike());
      await settle();
    });
  });

  describe('created', () => {
    it('shows the draft and a link to it, and never submits it', async () => {
      await open();
      await fill();
      (await send()).flush(draftLike());
      await settle();
      expect(result()?.dataset['result']).toBe('created');
      expect(text('[data-result] h2')).toBe('Đã tạo bản nháp hợp đồng');
      expect(text('[data-result] .summary')).toContain('Chủ xe tự khai thác');
      expect(text('[data-result] .summary')).toContain(
        '1 thg 2, 2026 – Không thời hạn',
      );
      const link = el().querySelector<HTMLAnchorElement>('a.open');
      expect(link?.getAttribute('href')).toBe(
        `/vehicles/${VEHICLE}/agreements/${CREATED}`,
      );
      link?.click();
      await settle();
      expect(TestBed.inject(Router).url).toBe(
        `/vehicles/${VEHICLE}/agreements/${CREATED}`,
      );
    });

    it('starts a new empty form on request', async () => {
      await open();
      await fill();
      (await send()).flush(draftLike());
      await settle();
      button('Tạo hợp đồng khác')?.click();
      await settle();
      expect(form()).not.toBeNull();
      expect(
        el().querySelector<HTMLSelectElement>('#fp-agreement-type')?.value,
      ).toBe('');
    });
  });

  describe('refusals', () => {
    it.each([
      [
        400,
        'Agreement.TypeInvalid',
        'fp-agreement-type',
        'Loại hợp đồng không hợp lệ.',
      ],
      [
        422,
        'Agreement.DatesInvalid',
        'fp-agreement-end',
        'Ngày kết thúc không được trước ngày bắt đầu.',
      ],
      [
        422,
        'Agreement.StartsBeforeOwnership',
        'fp-agreement-start',
        'Ngày bắt đầu không được trước ngày bắt đầu sở hữu của chủ sở hữu hiện tại.',
      ],
    ])(
      '%i %s: on its field, nothing sent again',
      async (status, code, id, message) => {
        await open();
        await fill();
        refuse(await send(), status, { errorCode: code });
        await settle();
        expect(fieldError(id)).toBe(message);
        expect(form()).not.toBeNull();
        expect(backend.match(isCreate)).toHaveLength(0);
      },
    );

    it.each([
      [400, 'Party.NotFound'],
      [422, 'Agreement.OperatorInvalid'],
    ])('%i %s: on the operator', async (status, code) => {
      await open();
      await fill('LEASE', userOperator);
      refuse(await send(), status, { errorCode: code });
      await settle();
      expect(text('fieldset.operator')).toContain(
        code === 'Party.NotFound'
          ? 'Bên khai thác không còn tồn tại hoặc không còn hoạt động.'
          : 'các loại khác phải là bên khác chủ sở hữu.',
      );
      expect(backend.match(isCreate)).toHaveLength(0);
    });

    it.each([
      [422, 'Vehicle.Decommissioned', 'thanh lý'],
      [422, 'Agreement.OwnershipNotVerified', 'xác minh'],
      [409, 'Vehicle.ConcurrentModification', 'thay đổi'],
      [403, 'Vehicle.Forbidden', 'quyền'],
    ])(
      '%i %s: shown above the form, and the vehicle read again',
      async (status, code, words) => {
        await open();
        await fill();
        refuse(await send(), status, { errorCode: code });
        await settle();
        expect(text('.failure')).toContain(words);
        expect(text('.failure')).toContain('trace-7');
        // The vehicle may no longer allow it: read again.
        await answerContext(manager, verified);
        expect(backend.match(isCreate)).toHaveLength(0);
      },
    );
  });

  describe('an unknown outcome', () => {
    async function lose(how: 'network' | 503 = 'network') {
      await open();
      await fill('LEASE', userOperator);
      const request = await send();
      if (how === 'network') {
        request.error(new ProgressEvent('error'));
      } else {
        refuse(request, 503, {});
      }
      await settle();
      expect(text('fp-ui-loading-state')).toContain('Đang kiểm tra');
      const read = await one(isDraftsRead, 'The drafts');
      expect(read.request.params.get('status')).toBe('DRAFT');
      expect(read.request.params.get('page')).toBe('1');
      expect(read.request.params.get('pageSize')).toBe('100');
      return read;
    }

    const leaseDraft = (overrides: Partial<VehicleAgreement> = {}) =>
      draftLike({
        agreementType: 'LEASE',
        operatorUserId: OPERATOR_USER,
        ...overrides,
      });

    it('finds the one matching draft instead of sending again', async () => {
      (await lose()).flush({
        items: [
          leaseDraft({
            id: '0193a8c0-0000-7000-8000-0000000000e7',
            startDate: '2026-03-01',
          }),
          leaseDraft(),
        ],
        page: 1,
        pageSize: 100,
        totalCount: 2,
        totalPages: 1,
      });
      await settle();
      expect(result()?.dataset['result']).toBe('created');
      expect(text('[data-result] h2')).toBe('Đã tìm thấy bản nháp hợp đồng');
      expect(el().querySelector('a.open')?.getAttribute('href')).toBe(
        `/vehicles/${VEHICLE}/agreements/${CREATED}`,
      );
      expect(backend.match(isCreate)).toHaveLength(0);
    });

    it('reads every page of drafts', async () => {
      (await lose(503)).flush({
        items: [],
        page: 1,
        pageSize: 100,
        totalCount: 101,
        totalPages: 2,
      });
      const second = await one(isDraftsRead, 'The second page');
      expect(second.request.params.get('page')).toBe('2');
      second.flush({
        items: [leaseDraft()],
        page: 2,
        pageSize: 100,
        totalCount: 101,
        totalPages: 2,
      });
      await settle();
      expect(result()?.dataset['result']).toBe('created');
    });

    it('says it cannot tell when no draft matches, and only reads on Check again', async () => {
      (await lose()).flush({
        items: [leaseDraft({ operatorUserId: OWNER })],
        page: 1,
        pageSize: 100,
        totalCount: 1,
        totalPages: 1,
      });
      await settle();
      expect(result()?.dataset['result']).toBe('uncertain');
      expect(text('[data-result]')).toContain('Chưa thấy bản nháp nào khớp');
      button('Kiểm tra lại')?.click();
      await settle();
      (await one(isDraftsRead, 'The drafts again')).flush({
        items: [leaseDraft()],
        page: 1,
        pageSize: 100,
        totalCount: 1,
        totalPages: 1,
      });
      await settle();
      expect(result()?.dataset['result']).toBe('created');
      expect(backend.match(isCreate)).toHaveLength(0);
    });

    it('lists several matches for the user to check', async () => {
      (await lose()).flush({
        items: [
          leaseDraft(),
          leaseDraft({ id: '0193a8c0-0000-7000-8000-0000000000e8' }),
        ],
        page: 1,
        pageSize: 100,
        totalCount: 2,
        totalPages: 1,
      });
      await settle();
      expect(result()?.dataset['result']).toBe('uncertain');
      expect(el().querySelectorAll('.candidates a')).toHaveLength(2);
    });

    it('gives the form back, values kept, only when the user says so', async () => {
      (await lose()).error(new ProgressEvent('error'));
      await settle();
      expect(text('[data-result]')).toContain(
        'Không đọc được danh sách hợp đồng nháp',
      );
      button('Tôi đã kiểm tra, quay lại biểu mẫu')?.click();
      await settle();
      expect(form()).not.toBeNull();
      expect(
        el().querySelector<HTMLSelectElement>('#fp-agreement-type')?.value,
      ).toBe('LEASE');
      expect(backend.match(isCreate)).toHaveLength(0);
      // Creating again is one more explicit click.
      const again = await send();
      again.flush(leaseDraft());
      await settle();
      expect(result()?.dataset['result']).toBe('created');
    });
  });

  describe('another vehicle or user', () => {
    it('clears the form and drops a pending request for another user', async () => {
      await open();
      await fill();
      const request = await send();
      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await settle();
      expect(request.cancelled).toBe(true);
      await answerContext();
      expect(result()).toBeNull();
      expect(
        el().querySelector<HTMLSelectElement>('#fp-agreement-type')?.value,
      ).toBe('');
    });

    it('shows nothing of the form after sign-out', async () => {
      await open();
      await fill();
      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();
      expect(form()).toBeNull();
      await respondToLogout();
      await signedOut;
    });

    it('starts again for another vehicle', async () => {
      await open();
      await fill();
      await harness.navigateByUrl(`/vehicles/${OTHER_VEHICLE}/agreements/new`);
      await settle();
      (await one(isVehicleRead(OTHER_VEHICLE), 'The other vehicle')).flush({
        ...manager,
        id: OTHER_VEHICLE,
        permissions: [],
      });
      await settle();
      expect(form()).toBeNull();
      expect(text('fp-ui-empty-state h2')).toBe(
        'Không thể tạo hợp đồng khai thác',
      );
    });
  });
});
