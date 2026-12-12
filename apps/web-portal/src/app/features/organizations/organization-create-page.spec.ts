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
  respondWithOrganizations,
  signInForTest,
} from '@freight-platform/auth/testing';
import {
  CreateOrganizationRequest,
  OrganizationErrorCodes as E,
  OrganizationTypes,
} from '@freight-platform/models';
import {
  aMembership,
  anOrganization,
  aUser,
  someTokens,
} from '@freight-platform/models/testing';
import { OrganizationCreatePage } from './organization-create-page';

const acme = anOrganization({
  id: 'org-acme',
  organizationName: 'Acme Logistics',
  membership: aMembership(['OWNER']),
});
const globex = anOrganization({
  id: 'org-globex',
  organizationCode: 'GLOBEX',
  organizationName: 'Globex Freight',
  membership: aMembership(['DRIVER']),
});
/** The API's 201 body: normalized values, the caller as OWNER. */
const created = anOrganization({
  id: '0193a8c0-0000-7000-8000-0000000000f1',
  organizationCode: 'NEW-CO',
  organizationName: 'New Co',
  organizationType: 'SHIPPER',
  membership: aMembership(['OWNER']),
});

const isCreate = (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === '/api/organizations';

type Field =
  | 'organizationCode'
  | 'organizationName'
  | 'organizationType'
  | 'taxCode'
  | 'email'
  | 'phoneNumber';

describe('OrganizationCreatePage', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;
  let router: Router;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'login', children: [] },
          { path: 'organizations', children: [] },
          { path: 'organizations/new', component: OrganizationCreatePage },
          { path: 'organizations/:id', children: [] },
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
    document.querySelector('fp-organization-create-page') as HTMLElement;
  const text = (selector: string) =>
    el()?.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
  const input = (field: Field) =>
    el().querySelector<HTMLInputElement & HTMLSelectElement>(
      `#fp-org-${field}`,
    );
  const errorOf = (field: Field) =>
    el()
      .querySelector(`#fp-org-${field}-error`)
      ?.textContent?.replace(/\s+/g, ' ')
      .trim() ?? null;
  const submitButton = () =>
    el().querySelector<HTMLButtonElement>('button.submit');
  const buttonNamed = (name: string) =>
    Array.from(el().querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.trim() === name,
    );

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  }

  async function open() {
    // In the app the header creates it; this page itself never uses it.
    TestBed.inject(OrganizationContext);
    await signInForTest(aUser());
    await harness.navigateByUrl('/organizations/new');
    await respondWithOrganizations([acme, globex]);
    await settle();
  }

  /** Types into a field like a user: input, then leaving the field. */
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

  async function fillRequired(values: Partial<Record<Field, string>> = {}) {
    await fill('organizationCode', values.organizationCode ?? 'new-co');
    await fill('organizationName', values.organizationName ?? 'New Co');
    await fill('organizationType', values.organizationType ?? 'SHIPPER');
  }

  async function submit() {
    submitButton()?.click();
    await settle();
  }

  /** Waits for the create request (sent after the auth interceptor runs). */
  async function createRequest(): Promise<TestRequest> {
    for (let tick = 0; tick < 50; tick++) {
      const [request, ...others] = backend.match(isCreate);
      if (request) {
        expect(others).toHaveLength(0);
        return request;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    throw new Error('No POST /api/organizations was sent.');
  }

  function problem(
    request: TestRequest,
    status: number,
    body: Record<string, unknown> = {},
  ) {
    request.flush(
      { status, title: 'Problem', detail: 'Server text.', ...body },
      { status, statusText: 'Error' },
    );
  }

  describe('the form', () => {
    it('shows labelled fields, the four types and a way back', async () => {
      await open();

      expect(text('h1')).toBe('Tạo tổ chức');
      for (const [field, label] of [
        ['organizationName', 'Tên tổ chức *'],
        ['organizationCode', 'Mã tổ chức *'],
        ['organizationType', 'Loại tổ chức *'],
        ['taxCode', 'Mã số thuế'],
        ['email', 'E-mail'],
        ['phoneNumber', 'Số điện thoại'],
      ] as const) {
        expect(text(`label[for="fp-org-${field}"]`)).toBe(label);
        expect(input(field)).not.toBeNull();
      }
      expect(input('organizationCode')?.required).toBe(true);
      expect(input('taxCode')?.required).toBe(false);
      const options = Array.from(
        input('organizationType')?.querySelectorAll('option') ?? [],
      ).map((option) => [option.value, option.textContent?.trim()]);
      expect(options).toEqual([
        ['', 'Chọn loại tổ chức'],
        ['SHIPPER', 'Chủ hàng'],
        ['TRANSPORT_COMPANY', 'Công ty vận tải'],
        ['WAREHOUSE_OPERATOR', 'Đơn vị kho bãi'],
        ['OTHER', 'Khác'],
      ]);
      expect(el().querySelector('a.cancel')?.getAttribute('href')).toBe(
        '/organizations',
      );
      expect(text('button.submit')).toBe('Tạo tổ chức');
      // Hints are read with their fields.
      expect(input('organizationCode')?.getAttribute('aria-describedby')).toBe(
        'fp-org-organizationCode-hint',
      );
    });

    it('requires code, name and type, focusing the first missing field', async () => {
      await open();
      await submit();

      expect(errorOf('organizationName')).toBe('Vui lòng nhập tên tổ chức.');
      expect(errorOf('organizationCode')).toBe('Vui lòng nhập mã tổ chức.');
      expect(errorOf('organizationType')).toBe('Vui lòng chọn loại tổ chức.');
      expect(errorOf('taxCode')).toBeNull();
      expect(errorOf('email')).toBeNull();
      expect(errorOf('phoneNumber')).toBeNull();
      expect(input('organizationName')?.getAttribute('aria-invalid')).toBe(
        'true',
      );
      expect(input('organizationCode')?.getAttribute('aria-describedby')).toBe(
        'fp-org-organizationCode-hint fp-org-organizationCode-error',
      );
      expect(document.activeElement).toBe(input('organizationName'));
      // createRequest() is not awaited: verify() fails on any request.
    });

    it('treats whitespace-only required values as missing', async () => {
      await open();
      await fillRequired({ organizationCode: '   ', organizationName: '  ' });
      await submit();

      expect(errorOf('organizationCode')).toBe('Vui lòng nhập mã tổ chức.');
      expect(errorOf('organizationName')).toBe('Vui lòng nhập tên tổ chức.');
    });

    it.each<[Field, string, string]>([
      ['organizationCode', 'AB', 'Mã tổ chức phải dài 3–32'],
      ['organizationCode', 'ACME--CO', 'Mã tổ chức phải dài 3–32'],
      ['organizationCode', '-ACME', 'Mã tổ chức phải dài 3–32'],
      ['organizationCode', 'CÔNG-TY', 'Mã tổ chức phải dài 3–32'],
      ['organizationName', 'A', 'Tên tổ chức phải dài từ 2 đến 200 ký tự.'],
      [
        'organizationName',
        'x'.repeat(201),
        'Tên tổ chức phải dài từ 2 đến 200',
      ],
      ['taxCode', '1234', 'Mã số thuế phải dài 5–20'],
      ['taxCode', '0101.234.567', 'Mã số thuế phải dài 5–20'],
      ['email', 'ops@localhost', 'Địa chỉ e-mail không hợp lệ.'],
      ['email', 'ops acme@acme.vn', 'Địa chỉ e-mail không hợp lệ.'],
      ['phoneNumber', '0901234567', 'Số điện thoại phải ở dạng quốc tế'],
      ['phoneNumber', '+0901234567', 'Số điện thoại phải ở dạng quốc tế'],
    ])(
      'flags %s %j on leaving the field and blocks sending',
      async (field, value, message) => {
        await open();
        await fillRequired();
        await fill(field, value);

        expect(errorOf(field)).toContain(message);
        expect(input(field)?.getAttribute('aria-invalid')).toBe('true');
        await submit();
        expect(document.activeElement).toBe(input(field));
      },
    );

    it('does not flag a field before it is left', async () => {
      await open();
      const code = input('organizationCode');
      if (!code) {
        throw new Error('No code field.');
      }
      code.value = 'A';
      code.dispatchEvent(new Event('input'));
      await settle();

      expect(errorOf('organizationCode')).toBeNull();
    });
  });

  describe('sending', () => {
    it.each(OrganizationTypes)(
      'creates an organization of type %s',
      async (type) => {
        await open();
        await fillRequired({ organizationType: type });
        await submit();

        const request = await createRequest();
        expect(
          (request.request.body as CreateOrganizationRequest).organizationType,
        ).toBe(type);
        request.flush(created, { status: 201, statusText: 'Created' });
        await settle();
      },
    );

    it('sends empty optional fields as null', async () => {
      await open();
      await fillRequired();
      await fill('taxCode', '   ');
      await submit();

      const request = await createRequest();
      expect(request.request.body).toEqual({
        organizationCode: 'NEW-CO',
        organizationName: 'New Co',
        organizationType: 'SHIPPER',
        taxCode: null,
        email: null,
        phoneNumber: null,
      });
      expect(request.request.headers.get('Authorization')).toMatch(/^Bearer /);
      request.flush(created, { status: 201, statusText: 'Created' });
      await settle();
    });

    it('sends every value normalized as the API stores it', async () => {
      await open();
      await fillRequired({
        organizationCode: '  new-co ',
        organizationName: '  Công ty   Vận\ttải  ',
      });
      await fill('taxCode', ' 0101 234 567-001 ');
      await fill('email', '  Ops.Team@NewCo.VN ');
      await fill('phoneNumber', '0084 (901) 234-567');
      await submit();

      const request = await createRequest();
      expect(request.request.body).toEqual({
        organizationCode: 'NEW-CO',
        organizationName: 'Công ty Vận tải',
        organizationType: 'SHIPPER',
        taxCode: '0101234567-001',
        email: 'ops.team@newco.vn',
        phoneNumber: '+84901234567',
      });
      request.flush(created, { status: 201, statusText: 'Created' });
      await settle();
    });

    it('opens the created organization from the API’s answer', async () => {
      await open();
      await fillRequired();
      await submit();

      const request = await createRequest();
      request.flush(created, { status: 201, statusText: 'Created' });
      await settle();

      expect(router.url).toBe(`/organizations/${created.id}`);
    });

    it('announces the success while the organization opens', async () => {
      await open();
      await fillRequired();
      await submit();
      const request = await createRequest();
      // Stop the navigation from completing, to see the state in between.
      const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
      request.flush(created, { status: 201, statusText: 'Created' });
      await settle();

      expect(navigate).toHaveBeenCalledWith(['/organizations', created.id]);
      expect(text('[role="status"]')).toBe('Đã tạo tổ chức. Đang mở hồ sơ…');
      expect(submitButton()?.getAttribute('aria-disabled')).toBe('true');
      // No second creation from the same form.
      await submit();
    });

    it('keeps the active organization and does not reload the memberships', async () => {
      await open();
      const context = TestBed.inject(OrganizationContext);
      expect(context.activeOrganization()?.id).toBe('org-acme');
      const storedBefore = { ...localStorage };

      await fillRequired();
      await submit();
      (await createRequest()).flush(created, {
        status: 201,
        statusText: 'Created',
      });
      await settle();

      expect(context.activeOrganization()?.id).toBe('org-acme');
      expect(context.organizations().map((o) => o.id)).toEqual([
        'org-acme',
        'org-globex',
      ]);
      expect({ ...localStorage }).toEqual(storedBefore);
      // verify() in afterEach fails on a memberships request.
    });
  });

  describe('duplicate submission', () => {
    it('sends one request however often the form is submitted', async () => {
      await open();
      await fillRequired();
      const button = submitButton();
      button?.focus();
      button?.click();
      button?.click();
      el()
        .querySelector('form')
        ?.dispatchEvent(new Event('submit', { cancelable: true }));
      await settle();

      const request = await createRequest();
      expect(button?.getAttribute('aria-disabled')).toBe('true');
      expect(text('button.submit')).toBe('Đang tạo…');
      expect(el().querySelector('form')?.getAttribute('aria-busy')).toBe(
        'true',
      );
      expect(input('organizationName')?.readOnly).toBe(true);
      // Focus is not lost while sending.
      expect(document.activeElement).toBe(button);

      request.flush(created, { status: 201, statusText: 'Created' });
      await settle();
    });

    it('accepts a new attempt by hand once the previous one failed', async () => {
      await open();
      await fillRequired();
      await submit();
      problem(await createRequest(), 503);
      await settle();

      expect(submitButton()?.hasAttribute('aria-disabled')).toBe(false);
      expect(input('organizationName')?.readOnly).toBe(false);
      await submit();
      (await createRequest()).flush(created, {
        status: 201,
        statusText: 'Created',
      });
      await settle();
      expect(router.url).toBe(`/organizations/${created.id}`);
    });
  });

  describe('business errors', () => {
    it.each<[string, number, Field, string]>([
      [
        E.CodeAlreadyExists,
        409,
        'organizationCode',
        'Mã tổ chức này đã được sử dụng.',
      ],
      [E.CodeInvalid, 400, 'organizationCode', 'Mã tổ chức phải dài 3–32'],
      [
        E.NameInvalid,
        400,
        'organizationName',
        'Tên tổ chức phải dài từ 2 đến 200 ký tự.',
      ],
      [E.TypeInvalid, 400, 'organizationType', 'Loại tổ chức không hợp lệ.'],
      [E.TaxCodeInvalid, 400, 'taxCode', 'Mã số thuế phải dài 5–20'],
      [E.EmailInvalid, 400, 'email', 'Địa chỉ e-mail không hợp lệ.'],
      [E.PhoneNumberInvalid, 400, 'phoneNumber', 'Số điện thoại không hợp lệ.'],
    ])(
      'shows %s (%i) on the %s field',
      async (errorCode, status, field, message) => {
        await open();
        await fillRequired();
        await fill('taxCode', '0101234567');
        await fill('email', 'ops@newco.vn');
        await fill('phoneNumber', '+84901234567');
        await submit();
        problem(await createRequest(), status, {
          errorCode,
          traceId: 'trace-1',
        });
        await settle();

        expect(errorOf(field)).toContain(message);
        expect(input(field)?.getAttribute('aria-invalid')).toBe('true');
        expect(text('[role="alert"] .alert-message')).toBe(
          'Không tạo được tổ chức. Vui lòng sửa các trường được đánh dấu.',
        );
        expect(buttonNamed('Thử lại')).toBeUndefined();
        expect(document.activeElement).toBe(input(field));
        expect(el().textContent).not.toContain('Server text.');

        // Editing the field clears the API's message.
        await fill(
          field,
          field === 'organizationType' ? 'OTHER' : input(field)?.value + '1',
        );
        expect(errorOf(field)).toBeNull();
      },
    );

    it('maps model-validation errors without an errorCode to their fields', async () => {
      await open();
      await fillRequired();
      await submit();
      problem(await createRequest(), 400, {
        title: 'One or more validation errors occurred.',
        errors: { OrganizationName: ['The field is too long.'] },
      });
      await settle();

      expect(errorOf('organizationName')).toBe('Giá trị này không hợp lệ.');
      expect(document.activeElement).toBe(input('organizationName'));
      expect(el().textContent).not.toContain('too long');
    });

    it('falls back to a general message for a 400 naming no form field', async () => {
      await open();
      await fillRequired();
      await submit();
      problem(await createRequest(), 400, {
        errors: { $: ['The JSON value could not be converted.'] },
        traceId: 'trace-2',
      });
      await settle();

      expect(text('[role="alert"] .alert-message')).toBe(
        'Dữ liệu chưa hợp lệ. Vui lòng kiểm tra lại.',
      );
      expect(text('.trace')).toBe('Mã tham chiếu: trace-2');
      expect(buttonNamed('Thử lại')).toBeUndefined();
      for (const field of ['organizationCode', 'organizationName'] as const) {
        expect(errorOf(field)).toBeNull();
      }
    });
  });

  describe('other failures', () => {
    const UNKNOWN =
      'Không xác nhận được kết quả tạo tổ chức. Tổ chức có thể đã được tạo. Vui lòng kiểm tra danh sách tổ chức trước khi gửi lại.';

    it.each([500, 502, 503, 504])(
      'does not offer to resend after a %i: the organization may exist',
      async (status) => {
        await open();
        await fillRequired();
        await submit();
        problem(await createRequest(), status, { traceId: 'trace-5xx' });
        await settle();

        expect(text('[role="alert"] .alert-message')).toBe(UNKNOWN);
        expect(text('.trace')).toBe('Mã tham chiếu: trace-5xx');
        expect(buttonNamed('Thử lại')).toBeUndefined();
        expect(el().querySelector('a.check-list')?.getAttribute('href')).toBe(
          '/organizations',
        );
        expect(el().textContent).not.toContain('Server text.');
        // Nothing is sent again by itself: verify() fails on a second POST.
        await settle();
      },
    );

    it('does not offer to resend after a lost answer (network failure)', async () => {
      await open();
      await fillRequired();
      await submit();
      (await createRequest()).error(new ProgressEvent('error'));
      await settle();

      expect(text('[role="alert"] .alert-message')).toBe(UNKNOWN);
      expect(buttonNamed('Thử lại')).toBeUndefined();
      expect(el().querySelector('a.check-list')).not.toBeNull();
    });

    it('opens the list to check, from the uncertain outcome', async () => {
      await open();
      await fillRequired();
      await submit();
      problem(await createRequest(), 503);
      await settle();

      el().querySelector<HTMLAnchorElement>('a.check-list')?.click();
      await settle();
      expect(router.url).toBe('/organizations');
    });

    it('explains a taken code as possibly the organization just created', async () => {
      await open();
      await fillRequired({ organizationCode: 'new-co' });
      await submit();
      problem(await createRequest(), 503);
      await settle();

      // The user sends again, by hand; it was in fact created the first time.
      await submit();
      const second = await createRequest();
      expect(
        (second.request.body as CreateOrganizationRequest).organizationCode,
      ).toBe('NEW-CO');
      problem(second, 409, { errorCode: E.CodeAlreadyExists });
      await settle();

      expect(errorOf('organizationCode')).toBe(
        'Mã tổ chức này đã được sử dụng, có thể bởi chính tổ chức bạn vừa tạo ở lần gửi trước. Vui lòng kiểm tra danh sách tổ chức.',
      );
      expect(document.activeElement).toBe(input('organizationCode'));
      expect(el().querySelector('a.check-list')).not.toBeNull();
    });

    it('treats a taken code as plain taken when no attempt with it was uncertain', async () => {
      await open();
      await fillRequired({ organizationCode: 'other-co' });
      await submit();
      problem(await createRequest(), 503);
      await settle();
      await fill('organizationCode', 'new-co');
      await submit();
      problem(await createRequest(), 409, { errorCode: E.CodeAlreadyExists });
      await settle();

      expect(errorOf('organizationCode')).toBe(
        'Mã tổ chức này đã được sử dụng.',
      );
      expect(el().querySelector('a.check-list')).toBeNull();
    });

    it('offers Thử lại when the create was refused before the server ran it (401, renewal unavailable)', async () => {
      await open();
      await fillRequired();
      await submit();
      (await createRequest()).flush(null, {
        status: 401,
        statusText: 'Unauthorized',
      });
      await respondTo(
        '/api/auth/refresh-token',
        { status: 503 },
        { status: 503, statusText: 'Service Unavailable' },
      );
      await settle();

      expect(text('[role="alert"] .alert-message')).not.toBe(UNKNOWN);
      expect(el().querySelector('a.check-list')).toBeNull();
      expect(buttonNamed('Thử lại')).toBeDefined();
    });

    it('explains a rate limit with Retry-After', async () => {
      await open();
      await fillRequired();
      await submit();
      (await createRequest()).flush(
        { status: 429, title: 'Too Many Requests' },
        {
          status: 429,
          statusText: 'Too Many Requests',
          headers: { 'Retry-After': '20' },
        },
      );
      await settle();

      expect(text('[role="alert"] .alert-message')).toContain('20 giây');
      // The API refused it before running it: sending again is safe.
      expect(el().querySelector('a.check-list')).toBeNull();
      buttonNamed('Thử lại')?.click();
      await settle();
      (await createRequest()).flush(created, {
        status: 201,
        statusText: 'Created',
      });
      await settle();
      expect(router.url).toBe(`/organizations/${created.id}`);
    });

    it('retries once with a renewed token after a 401, as the same user', async () => {
      await open();
      await fillRequired();
      await submit();
      (await createRequest()).flush(null, {
        status: 401,
        statusText: 'Unauthorized',
      });
      await respondTo('/api/auth/refresh-token', someTokens(aUser()));

      const retried = await createRequest();
      retried.flush(created, { status: 201, statusText: 'Created' });
      await settle();
      expect(router.url).toBe(`/organizations/${created.id}`);
    });

    it('goes to sign-in and clears the form when the session has ended (401)', async () => {
      await open();
      await fillRequired();
      await submit();
      (await createRequest()).flush(null, {
        status: 401,
        statusText: 'Unauthorized',
      });
      await respondTo(
        '/api/auth/refresh-token',
        { status: 401, errorCode: 'Auth.InvalidRefreshToken' },
        { status: 401, statusText: 'Unauthorized' },
      );
      await settle();

      expect(TestBed.inject(AuthSession).user()).toBeNull();
      expect(router.url).toMatch(/^\/login/);
    });

    it('clears what was typed when another user signs in', async () => {
      await open();
      await fillRequired();
      await fill('email', 'ops@newco.vn');

      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await respondWithOrganizations([globex]);
      await settle();

      expect(input('organizationName')?.value).toBe('');
      expect(input('email')?.value).toBe('');
      expect(errorOf('organizationName')).toBeNull();
    });

    it('drops an answer that arrives after another user signed in', async () => {
      await open();
      await fillRequired();
      await submit();
      const pending = await createRequest();

      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await respondWithOrganizations([globex]);
      pending.flush(created, { status: 201, statusText: 'Created' });
      await settle();

      expect(router.url).toBe('/organizations/new');
      expect(el().querySelector('[role="alert"]')).toBeNull();
      expect(el().querySelector('[role="status"]')).toBeNull();
      expect(submitButton()?.hasAttribute('aria-disabled')).toBe(false);
    });
  });
});
