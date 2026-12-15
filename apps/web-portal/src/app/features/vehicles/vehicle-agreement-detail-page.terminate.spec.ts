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
  respondTo,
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
  someTokens,
} from '@freight-platform/models/testing';
import { VehicleAgreementDetailPage } from './vehicle-agreement-detail-page';
import {
  agreementTerminateReasonError,
  describeAgreementForTermination,
  vehicleAgreementTerminateRequest,
} from './vehicle-agreement-terminate';
import { describeApiError } from '@freight-platform/api';
import { HttpErrorResponse } from '@angular/common/http';

const VEHICLE = '0193a8c0-0000-7000-8000-0000000000f1';
const AGREEMENT = '0193a8c0-0000-7000-8000-0000000000e1';
const OTHER_AGREEMENT = '0193a8c0-0000-7000-8000-0000000000e2';
const OWNER = '0193a8c0-0000-7000-8000-0000000000a1';

const active = aVehicleAgreement({
  id: AGREEMENT,
  vehicleId: VEHICLE,
  agreementType: 'LEASE',
  status: 'ACTIVE',
  startDate: '2026-03-01',
  endDate: '2027-02-28',
  submittedAt: '2026-02-20T03:00:00+00:00',
  verifiedAt: '2026-02-22T03:00:00+00:00',
  canTerminate: true,
});
const terminated: VehicleAgreement = {
  ...active,
  status: 'TERMINATED',
  terminatedAt: '2026-12-15T03:00:00+00:00',
  terminationReason: null,
  canTerminate: false,
};
const manager = aVehicle({
  id: VEHICLE,
  status: 'ACTIVE',
  permissions: [
    VehiclePermissions.AgreementRead,
    VehiclePermissions.AgreementManage,
  ],
});

const detailUrl = (agreement = AGREEMENT) =>
  `/api/vehicles/${VEHICLE}/operating-agreements/${agreement}`;
const terminateUrl = `${detailUrl()}/terminate`;
const isDetail =
  (agreement = AGREEMENT) =>
  (request: HttpRequest<unknown>) =>
    request.method === 'GET' && request.url === detailUrl(agreement);
const isVehicleRead = (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/vehicles/${VEHICLE}`;
const isTerminate = (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === terminateUrl;
const isSubmit = (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === `${detailUrl()}/submit`;

describe('VehicleAgreementDetailPage — terminate', () => {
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
  const terminateButton = () =>
    el().querySelector<HTMLButtonElement>('button.terminate-agreement');
  const submitButton = () =>
    el().querySelector<HTMLButtonElement>('button.submit-agreement');
  const notice = () => el().querySelector<HTMLElement>('[data-notice]');
  const dialog = () =>
    document.querySelector<HTMLElement>('fp-ui-confirm-dialog .p-dialog');
  const dialogButton = (selector: '.confirm' | '.cancel') =>
    dialog()?.querySelector<HTMLButtonElement>(`button${selector}`) ?? null;
  const reasonInput = () =>
    dialog()?.querySelector<HTMLTextAreaElement>('textarea') ?? null;
  const reasonError = () =>
    dialog()?.querySelector<HTMLElement>('.field-error') ?? null;
  const statusTag = () =>
    squash(el().querySelector('fp-ui-status-tag')?.textContent);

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
    (await one(isDetail(agreement.id), 'The agreement')).flush(agreement);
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
    agreement: VehicleAgreement = active,
    vehicle: Vehicle | number = manager,
  ) {
    await signInForTest(aUser({ id: OWNER }));
    await harness.navigateByUrl(
      `/vehicles/${VEHICLE}/agreements/${agreement.id}`,
    );
    await settle();
    await answerReads(agreement, vehicle);
  }

  async function typeReason(value: string) {
    const input = reasonInput();
    if (!input) {
      throw new Error('No reason input.');
    }
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
  }

  /** Clicks Terminate, then confirms: returns the one terminate request. */
  async function confirm(reason?: string): Promise<TestRequest> {
    terminateButton()?.click();
    await settle();
    if (reason !== undefined) {
      await typeReason(reason);
    }
    dialogButton('.confirm')?.click();
    await settle();
    return one(isTerminate, 'The termination');
  }

  function refuse(
    request: TestRequest,
    status: number,
    errorCode?: string,
    extra: object = {},
  ) {
    request.flush(
      { status, errorCode, traceId: 'trace-9', ...extra },
      { status, statusText: 'Error' },
    );
  }

  describe('who is offered the action', () => {
    it('is offered when the agreement answer says canTerminate', async () => {
      await open();
      expect(squash(terminateButton()?.textContent)).toBe('Chấm dứt hợp đồng');
      expect(terminateButton()?.disabled).toBe(false);
    });

    it.each<[string, VehicleAgreement, Vehicle | number]>([
      [
        'canTerminate=false, even for a manager with AGREEMENT.MANAGE on an active agreement',
        { ...active, canTerminate: false },
        manager,
      ],
      [
        'canTerminate=false on a draft',
        { ...active, status: 'DRAFT', canTerminate: false },
        manager,
      ],
    ])('is not offered with %s', async (_, agreement, vehicle) => {
      await open(agreement, vehicle);
      expect(el().querySelector('h1')).not.toBeNull();
      expect(terminateButton()).toBeNull();
    });

    it.each<[string, Vehicle | number]>([
      [
        'no vehicle permissions at all',
        aVehicle({ id: VEHICLE, permissions: [] }),
      ],
      ['a vehicle that cannot be read (a party of the agreement)', 404],
    ])(
      'is offered with canTerminate=true and %s: never derived from the vehicle',
      async (_, vehicle) => {
        await open(active, vehicle);
        expect(terminateButton()).not.toBeNull();
      },
    );
  });

  describe('confirming', () => {
    it('asks first, naming the agreement and what changes; cancelling sends nothing', async () => {
      await open();
      terminateButton()?.click();
      await settle();
      expect(dialog()?.getAttribute('role')).toBe('alertdialog');
      expect(squash(dialog()?.textContent)).toContain(
        'Chấm dứt hợp đồng khai thác?',
      );
      expect(squash(dialog()?.textContent)).toContain(
        'Hợp đồng cho thuê xe (đang hiệu lực, từ',
      );
      expect(squash(dialog()?.textContent)).toContain(
        'sẽ chuyển sang trạng thái “Đã chấm dứt”. Không thể hoàn tác thao tác này',
      );
      expect(dialogButton('.confirm')?.className).toContain('p-button-danger');
      dialogButton('.cancel')?.click();
      await settle();
      expect(dialog()).toBeNull();
      expect(backend.match(isTerminate)).toHaveLength(0);
      expect(statusTag()).toBe('Đang hiệu lực');
    });

    it('has a labelled, optional reason with its limit', async () => {
      await open();
      terminateButton()?.click();
      await settle();
      const input = reasonInput();
      const label = dialog()?.querySelector(`label[for="${input?.id}"]`);
      expect(squash(label?.textContent)).toBe(
        'Lý do chấm dứt (không bắt buộc)',
      );
      expect(input?.getAttribute('maxlength')).toBe('500');
      expect(input?.getAttribute('aria-invalid')).toBe('false');
      const hint = document.getElementById(
        input?.getAttribute('aria-describedby') ?? '',
      );
      expect(squash(hint?.textContent)).toContain('0/500 ký tự');
      dialogButton('.cancel')?.click();
      await settle();
    });

    it('sends one POST with {} without a reason, and a second click sends nothing', async () => {
      await open();
      const request = await confirm();
      expect(request.request.body).toEqual({});
      dialogButton('.confirm')?.click();
      terminateButton()?.click();
      await settle();
      expect(backend.match(isTerminate)).toHaveLength(0);
      expect(dialogButton('.confirm')?.disabled).toBe(true);
      expect(dialogButton('.cancel')?.disabled).toBe(true);
      expect(reasonInput()?.readOnly).toBe(true);
      request.flush(terminated);
      await settle();
      await answerReads(terminated);
    });

    it('sends the trimmed reason', async () => {
      await open();
      const request = await confirm('  Hết nhu cầu khai thác  ');
      expect(request.request.body).toEqual({
        reason: 'Hết nhu cầu khai thác',
      });
      request.flush({
        ...terminated,
        terminationReason: 'Hết nhu cầu khai thác',
      });
      await settle();
      await answerReads(terminated);
    });

    it('sends nothing with a reason over 500 characters', async () => {
      await open();
      terminateButton()?.click();
      await settle();
      await typeReason('x'.repeat(501));
      dialogButton('.confirm')?.click();
      await settle();
      expect(backend.match(isTerminate)).toHaveLength(0);
      expect(squash(reasonError()?.textContent)).toBe(
        'Lý do chấm dứt tối đa 500 ký tự và không được chứa ký tự điều khiển.',
      );
      expect(reasonInput()?.getAttribute('aria-invalid')).toBe('true');
      expect(reasonInput()?.getAttribute('aria-describedby')).toContain(
        `${reasonInput()?.id}-error`,
      );
      await typeReason('x'.repeat(500));
      expect(reasonError()).toBeNull();
      dialogButton('.cancel')?.click();
      await settle();
    });
  });

  describe('success', () => {
    it('shows the terminated agreement, then reads it and the vehicle again; the action goes', async () => {
      await open();
      (await confirm('Hết nhu cầu')).flush({
        ...terminated,
        terminationReason: 'Hết nhu cầu',
      });
      await settle();
      expect(dialog()).toBeNull();
      expect(notice()?.dataset['notice']).toBe('terminated');
      expect(squash(notice()?.textContent)).toBe('Đã chấm dứt hợp đồng.');
      expect(statusTag()).toBe('Đã chấm dứt');
      expect(terminateButton()).toBeNull();
      // The authoritative read again decides what is shown and offered.
      await answerReads({ ...terminated, terminationReason: 'Hết nhu cầu' });
      expect(statusTag()).toBe('Đã chấm dứt');
      expect(terminateButton()).toBeNull();
      expect(
        squash(el().querySelector('[data-section="termination"]')?.textContent),
      ).toContain('Hết nhu cầu');
      expect(notice()?.dataset['notice']).toBe('terminated');
      expect(backend.match(isTerminate)).toHaveLength(0);
    });

    it('clears the reason after success', async () => {
      await open();
      (await confirm('Lý do cũ')).flush(terminated);
      await settle();
      // The read again finds it still terminable (another tab undid nothing,
      // but the answer is what counts): the reason starts empty.
      await answerReads({ ...active });
      terminateButton()?.click();
      await settle();
      expect(reasonInput()?.value).toBe('');
      dialogButton('.cancel')?.click();
      await settle();
    });
  });

  describe('refusals', () => {
    it.each([
      [
        403,
        'Vehicle.Forbidden',
        'Bạn không có quyền chấm dứt hợp đồng này. Hợp đồng chưa bị chấm dứt.',
      ],
      [
        404,
        'Vehicle.NotFound',
        'Phương tiện không tồn tại hoặc bạn không còn quyền truy cập.',
      ],
      [
        404,
        'Agreement.NotFound',
        'Không tìm thấy hợp đồng khai thác trên phương tiện này.',
      ],
      [
        409,
        'Vehicle.ConcurrentModification',
        'Phương tiện vừa được thay đổi bởi một thao tác khác nên hợp đồng chưa bị chấm dứt. Thông tin đã được tải lại; vui lòng kiểm tra rồi thử lại.',
      ],
      [
        422,
        'Agreement.NotTerminable',
        'Hợp đồng không còn ở trạng thái có thể chấm dứt (chỉ bản nháp, hợp đồng chờ xác minh hoặc đang hiệu lực). Thông tin đã được tải lại.',
      ],
      [
        422,
        'Vehicle.PartyNotActive',
        'Bên mà bạn đại diện hiện không hoạt động nên chưa thể chấm dứt hợp đồng.',
      ],
      [
        422,
        'Vehicle.Decommissioned',
        'Phương tiện đã được thanh lý nên không thể chấm dứt hợp đồng.',
      ],
      [400, undefined, 'Dữ liệu chưa hợp lệ. Vui lòng kiểm tra lại.'],
    ])(
      '%i %s: explains it, sends nothing again, and reads everything again',
      async (status, code, message) => {
        await open();
        refuse(
          await confirm(),
          status,
          code,
          code ? {} : { errors: { request: ['Invalid.'] } },
        );
        await settle();
        expect(dialog()).toBeNull();
        expect(notice()?.dataset['notice']).toBe('refused');
        expect(squash(notice()?.querySelector('p')?.textContent)).toBe(message);
        expect(squash(notice()?.textContent)).toContain('trace-9');
        await answerReads({ ...active, canTerminate: false });
        expect(backend.match(isTerminate)).toHaveLength(0);
        expect(notice()?.dataset['notice']).toBe('refused');
        // The read again decides: here the API no longer offers it.
        expect(terminateButton()).toBeNull();
      },
    );

    it.each<[string, number, string | undefined, object]>([
      [
        'a 400 naming Reason',
        400,
        undefined,
        { errors: { Reason: ['Too long.'] } },
      ],
      ['422 Agreement.ReasonInvalid', 422, 'Agreement.ReasonInvalid', {}],
    ])(
      '%s: back to the dialog on the reason, nothing read again; editing clears it',
      async (_, status, code, extra) => {
        await open();
        refuse(await confirm('Lý do'), status, code, extra);
        await settle();
        expect(dialog()).not.toBeNull();
        expect(dialogButton('.confirm')?.disabled).toBe(false);
        expect(squash(reasonError()?.textContent)).toBe(
          'Lý do chấm dứt tối đa 500 ký tự và không được chứa ký tự điều khiển.',
        );
        expect(reasonInput()?.getAttribute('aria-invalid')).toBe('true');
        expect(reasonInput()?.value).toBe('Lý do');
        expect(notice()).toBeNull();
        expect(backend.match(isDetail())).toHaveLength(0);

        await typeReason('Lý do khác');
        expect(reasonError()).toBeNull();
        // Sending again is the user's explicit choice.
        dialogButton('.confirm')?.click();
        await settle();
        const again = await one(isTerminate, 'The second termination');
        expect(again.request.body).toEqual({ reason: 'Lý do khác' });
        again.flush(terminated);
        await settle();
        await answerReads(terminated);
      },
    );

    it('429: explains it, keeps the reason, reads nothing and sends nothing again', async () => {
      await open();
      refuse(await confirm('Giữ lại'), 429, 'RateLimit.Exceeded');
      await settle();
      expect(dialog()).toBeNull();
      expect(notice()?.dataset['notice']).toBe('refused');
      expect(squash(notice()?.querySelector('p')?.textContent)).toContain(
        'Bạn thao tác quá nhiều lần',
      );
      expect(backend.match(isDetail())).toHaveLength(0);
      expect(backend.match(isTerminate)).toHaveLength(0);
      terminateButton()?.click();
      await settle();
      expect(reasonInput()?.value).toBe('Giữ lại');
      dialogButton('.cancel')?.click();
      await settle();
    });
  });

  describe('the session', () => {
    it('a 401: the session is renewed and the termination sent once more (the API never took it)', async () => {
      await open();
      refuse(await confirm(), 401);
      await respondTo(
        '/api/auth/refresh-token',
        someTokens(aUser({ id: OWNER })),
      );
      const renewed = await one(isTerminate, 'The renewed termination');
      expect(renewed.request.body).toEqual({});
      renewed.flush(terminated);
      await settle();
      expect(notice()?.dataset['notice']).toBe('terminated');
      await answerReads(terminated);
      expect(backend.match(isTerminate)).toHaveLength(0);
    });

    it('a session that cannot be renewed: never reached the API, so nothing is checked; may be sent again', async () => {
      await open();
      refuse(await confirm(), 401);
      await respondTo(
        '/api/auth/refresh-token',
        { status: 503 },
        { status: 503, statusText: 'Service Unavailable' },
      );
      await settle();
      expect(notice()?.dataset['notice']).toBe('refused');
      expect(backend.match(isDetail())).toHaveLength(0);
      expect(backend.match(isTerminate)).toHaveLength(0);
      expect(terminateButton()?.disabled).toBe(false);
    });
  });

  describe('an unknown outcome', () => {
    it('reads the agreement instead of sending again: terminated', async () => {
      await open();
      (await confirm()).error(new ProgressEvent('error'));
      await settle();
      expect(notice()?.dataset['notice']).toBe('checking');
      expect(dialog()).toBeNull();
      expect(terminateButton()?.disabled).toBe(true);
      (await one(isDetail(), 'The check')).flush(terminated);
      await settle();
      expect(backend.match(isTerminate)).toHaveLength(0);
      expect(notice()?.dataset['notice']).toBe('terminated');
      expect(squash(notice()?.textContent)).toContain('đã đọc lại hợp đồng');
      expect(statusTag()).toBe('Đã chấm dứt');
      expect(terminateButton()).toBeNull();
    });

    it.each([500, 503])(
      'reads the agreement after a %i: still active, so the user may terminate it again',
      async (status) => {
        await open();
        refuse(await confirm(), status, 'Server.Error');
        await settle();
        (await one(isDetail(), 'The check')).flush(active);
        await settle();
        expect(backend.match(isTerminate)).toHaveLength(0);
        expect(notice()?.dataset['notice']).toBe('not-terminated');
        expect(squash(notice()?.textContent)).toContain(
          'hợp đồng chưa bị chấm dứt',
        );
        expect(squash(notice()?.textContent)).toContain('trace-9');
        expect(terminateButton()?.disabled).toBe(false);
      },
    );

    it('treats an answer it does not know (418) as unknown: reads, never resends', async () => {
      await open();
      refuse(await confirm(), 418);
      await settle();
      (await one(isDetail(), 'The check')).flush(terminated);
      await settle();
      expect(backend.match(isTerminate)).toHaveLength(0);
      expect(notice()?.dataset['notice']).toBe('terminated');
    });

    it('asks the user to check when even the read fails, hides the action meanwhile, and checks on request', async () => {
      await open();
      (await confirm()).error(new ProgressEvent('error'));
      await settle();
      (await one(isDetail(), 'The check')).error(new ProgressEvent('error'));
      await settle();
      expect(notice()?.dataset['notice']).toBe('unknown');
      expect(notice()?.dataset['action']).toBe('terminate');
      expect(squash(notice()?.textContent)).toContain(
        'Hợp đồng có thể đã bị chấm dứt',
      );
      // Still shown as the last answer said, but not offered again.
      expect(statusTag()).toBe('Đang hiệu lực');
      expect(terminateButton()).toBeNull();

      notice()?.querySelector<HTMLButtonElement>('button')?.click();
      await settle();
      (await one(isDetail(), 'The second check')).flush(terminated);
      await settle();
      expect(backend.match(isTerminate)).toHaveLength(0);
      expect(notice()?.dataset['notice']).toBe('terminated');
      expect(statusTag()).toBe('Đã chấm dứt');
    });
  });

  describe('one action at a time', () => {
    const draft: VehicleAgreement = {
      ...active,
      status: 'DRAFT',
      submittedAt: null,
      verifiedAt: null,
      canTerminate: true,
    };

    it('a termination in flight disables submitting', async () => {
      await open(draft);
      expect(submitButton()).not.toBeNull();
      const request = await confirm();
      expect(submitButton()?.disabled).toBe(true);
      submitButton()?.click();
      await settle();
      expect(backend.match(isSubmit)).toHaveLength(0);
      request.flush({ ...terminated, status: 'TERMINATED' });
      await settle();
      await answerReads({ ...terminated });
      expect(submitButton()).toBeNull();
    });

    it('a submit in flight disables terminating', async () => {
      await open(draft);
      submitButton()?.click();
      await settle();
      dialogButton('.confirm')?.click();
      await settle();
      const submit = await one(isSubmit, 'The submit');
      expect(terminateButton()?.disabled).toBe(true);
      terminateButton()?.click();
      await settle();
      expect(backend.match(isTerminate)).toHaveLength(0);
      submit.flush({ ...draft, status: 'PENDING_VERIFICATION' });
      await settle();
      await answerReads({ ...draft, status: 'PENDING_VERIFICATION' });
      expect(terminateButton()?.disabled).toBe(false);
    });
  });

  describe('moving on while it is sent', () => {
    it('drops a pending termination on sign-out, showing nothing of it', async () => {
      await open();
      const request = await confirm('Bí mật');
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

    it('never shows the previous user’s answer or reason to another user', async () => {
      await open();
      const request = await confirm('Lý do của người trước');
      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await settle();
      expect(request.cancelled).toBe(true);
      expect(notice()).toBeNull();
      await answerReads(active);
      expect(notice()).toBeNull();
      terminateButton()?.click();
      await settle();
      expect(reasonInput()?.value).toBe('');
      dialogButton('.cancel')?.click();
      await settle();
    });

    it('another agreement opened meanwhile: the request is dropped, nothing of it is shown there', async () => {
      await open();
      const request = await confirm('Cho hợp đồng thứ nhất');
      await harness.navigateByUrl(
        `/vehicles/${VEHICLE}/agreements/${OTHER_AGREEMENT}`,
      );
      await settle();
      expect(request.cancelled).toBe(true);
      await answerReads({ ...active, id: OTHER_AGREEMENT });
      expect(notice()).toBeNull();
      expect(statusTag()).toBe('Đang hiệu lực');
      expect(backend.match(isTerminate)).toHaveLength(0);
    });
  });
});

describe('vehicle agreement termination helpers', () => {
  const failure = (status: number, body: object) =>
    describeApiError(
      new HttpErrorResponse({ status, error: { status, ...body }, url: '/x' }),
    );

  it('sends {} for a blank reason and the trimmed one otherwise', () => {
    expect(vehicleAgreementTerminateRequest('')).toEqual({});
    expect(vehicleAgreementTerminateRequest('   ')).toEqual({});
    expect(vehicleAgreementTerminateRequest(' a ')).toEqual({ reason: 'a' });
  });

  it('only takes a refused reason as a reason error', () => {
    expect(
      agreementTerminateReasonError(
        failure(400, { errors: { Reason: ['x'] } }),
      ),
    ).not.toBeNull();
    expect(
      agreementTerminateReasonError(
        failure(400, { errors: { '$.reason': ['x'] } }),
      ),
    ).not.toBeNull();
    expect(
      agreementTerminateReasonError(
        failure(422, { errorCode: 'Agreement.ReasonInvalid' }),
      ),
    ).not.toBeNull();
    expect(
      agreementTerminateReasonError(
        failure(400, { errors: { request: ['x'] } }),
      ),
    ).toBeNull();
    expect(
      agreementTerminateReasonError(
        failure(422, { errorCode: 'Agreement.NotTerminable' }),
      ),
    ).toBeNull();
  });

  it('describes an open-ended agreement without inventing an end', () => {
    expect(
      describeAgreementForTermination(
        aVehicleAgreement({
          agreementType: 'SERVICE_CONTRACT',
          status: 'DRAFT',
          startDate: '2026-12-20',
          endDate: null,
        }),
      ),
    ).toContain('(bản nháp, từ');
  });
});
