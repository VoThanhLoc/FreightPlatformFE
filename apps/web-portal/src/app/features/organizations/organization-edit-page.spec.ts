import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { Component } from '@angular/core';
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
  Organization,
  OrganizationErrorCodes as E,
  UpdateOrganizationRequest,
} from '@freight-platform/models';
import {
  aMembership,
  anOrganization,
  aUser,
  someTokens,
} from '@freight-platform/models/testing';
import { BreadcrumbLabels } from '@freight-platform/ui';
import { OrganizationEditPage } from './organization-edit-page';

const acme = anOrganization({
  id: 'org-acme',
  organizationCode: 'ACME-LOGISTICS',
  organizationName: 'Acme Logistics',
  organizationType: 'TRANSPORT_COMPANY',
  taxCode: '0101234567',
  email: 'ops@acme.vn',
  phoneNumber: '+84901234567',
  membership: aMembership(['OWNER']),
});
const globex = anOrganization({
  id: 'org-globex',
  organizationCode: 'GLOBEX',
  organizationName: 'Globex Freight',
  organizationType: 'SHIPPER',
  taxCode: null,
  email: null,
  phoneNumber: null,
  membership: aMembership(['ADMIN']),
});
const OTHER_USER = '0193a8c0-0000-7000-8000-0000000000a7';

type Field = keyof UpdateOrganizationRequest;

const isGet = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/organizations/${id}`;
const isPut = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'PUT' && request.url === `/api/organizations/${id}`;

@Component({ template: 'profile' })
class ProfileStub {}

describe('OrganizationEditPage', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;
  let router: Router;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        // Nested as in the app: the profile is the parent's '' child.
        provideRouter([
          { path: 'login', children: [] },
          { path: 'organizations', children: [] },
          {
            path: 'organizations/:organizationId',
            children: [
              { path: '', component: ProfileStub },
              { path: 'edit', component: OrganizationEditPage },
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
    document.querySelector('fp-organization-edit-page') as HTMLElement;
  const squash = (value: string | null | undefined) =>
    value?.replace(/\s+/g, ' ').trim();
  const text = (selector: string) =>
    squash(el()?.querySelector(selector)?.textContent);
  const input = (field: Field) =>
    el().querySelector<HTMLInputElement & HTMLSelectElement>(
      `#fp-org-edit-${field}`,
    );
  const values = () =>
    Object.fromEntries(
      (
        [
          'organizationName',
          'organizationType',
          'taxCode',
          'email',
          'phoneNumber',
        ] as const
      ).map((field) => [field, input(field)?.value]),
    );
  const errorOf = (field: Field) =>
    squash(el().querySelector(`#fp-org-edit-${field}-error`)?.textContent) ??
    null;
  const saveButton = () =>
    el().querySelector<HTMLButtonElement>('button.submit');
  const saveBlocked = () =>
    saveButton()?.getAttribute('aria-disabled') === 'true';
  const buttonNamed = (name: string) =>
    Array.from(el().querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.trim() === name,
    );
  const label = (url: string) =>
    TestBed.inject(BreadcrumbLabels).labels().get(url);

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  }

  /** Waits for one request (the auth interceptor sends it asynchronously). */
  async function next(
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
    throw new Error(`${what} was not sent.`);
  }
  const getRequest = (id = 'org-acme') =>
    next(isGet(id), `GET /api/organizations/${id}`);
  const putRequest = (id = 'org-acme') =>
    next(isPut(id), `PUT /api/organizations/${id}`);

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

  /** Signs in (active organization: the first membership) and opens the edit page. */
  async function open(
    organization: Organization = acme,
    memberships = [acme, globex],
  ) {
    TestBed.inject(OrganizationContext); // In the app the header creates it.
    await signInForTest(aUser());
    await respondWithOrganizations(memberships);
    await harness.navigateByUrl(`/organizations/${organization.id}/edit`);
    await settle();
    (await getRequest(organization.id)).flush(organization);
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

  async function save() {
    saveButton()?.click();
    await settle();
  }

  async function saveChangedName(name = 'Acme Freight') {
    await fill('organizationName', name);
    await save();
    return putRequest();
  }

  describe('loading and prefill', () => {
    it('loads the latest profile before showing the form', async () => {
      TestBed.inject(OrganizationContext);
      await signInForTest(aUser());
      await respondWithOrganizations([acme]);
      await harness.navigateByUrl('/organizations/org-acme/edit');
      await settle();

      expect(text('fp-ui-loading-state')).toContain('Đang tải hồ sơ tổ chức');
      expect(el().querySelector('form')).toBeNull();
      (await getRequest()).flush(acme);
      await settle();
      expect(el().querySelector('form')).not.toBeNull();
    });

    it('prefills the five editable fields and shows code and status read-only', async () => {
      await open();

      expect(text('h1')).toBe('Chỉnh sửa hồ sơ tổ chức');
      expect(values()).toEqual({
        organizationName: 'Acme Logistics',
        organizationType: 'TRANSPORT_COMPANY',
        taxCode: '0101234567',
        email: 'ops@acme.vn',
        phoneNumber: '+84901234567',
      });
      expect(text('.fixed')).toContain('ACME-LOGISTICS');
      expect(text('.fixed fp-ui-status-tag')).toBe('Đang hoạt động');
      // The code is shown, never editable: five inputs only.
      expect(el().querySelectorAll('input, select')).toHaveLength(5);
    });

    it('marks required and optional fields', async () => {
      await open();

      const required = (field: Field) =>
        !!el()
          .querySelector(`label[for="fp-org-edit-${field}"] .required`)
          ?.textContent?.includes('*');
      expect(required('organizationName')).toBe(true);
      expect(required('organizationType')).toBe(true);
      expect(required('taxCode')).toBe(false);
      expect(text('fieldset:nth-of-type(2) legend')).toContain(
        '(không bắt buộc)',
      );
    });

    it('prefills empty optional fields as blank', async () => {
      await open(globex);

      expect(values()).toMatchObject({
        taxCode: '',
        email: '',
        phoneNumber: '',
      });
    });

    it('shows the organization name in the profile’s breadcrumb item', async () => {
      await open();
      expect(label('/organizations/org-acme')).toBe('Acme Logistics');
    });

    it('offers a retry when the profile cannot be loaded', async () => {
      TestBed.inject(OrganizationContext);
      await signInForTest(aUser());
      await respondWithOrganizations([acme]);
      await harness.navigateByUrl('/organizations/org-acme/edit');
      await settle();
      problem(await getRequest(), 503, { traceId: 'trace-load' });
      await settle();

      expect(text('fp-ui-error-state')).toContain('trace-load');
      buttonNamed('Thử lại')?.click();
      await settle();
      (await getRequest()).flush(acme);
      await settle();
      expect(input('organizationName')?.value).toBe('Acme Logistics');
    });

    it('shows one message for a 404', async () => {
      TestBed.inject(OrganizationContext);
      await signInForTest(aUser());
      await respondWithOrganizations([acme]);
      await harness.navigateByUrl('/organizations/org-x/edit');
      await settle();
      problem(await getRequest('org-x'), 404, { errorCode: E.NotFound });
      await settle();

      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
      expect(el().querySelector('form')).toBeNull();
    });
  });

  describe('who may edit', () => {
    it.each(['OWNER', 'ADMIN'])('lets an %s edit', async (role) => {
      await open({ ...acme, membership: aMembership([role]) });
      expect(el().querySelector('form')).not.toBeNull();
    });

    it.each(['MANAGER', 'ACCOUNTANT', 'DISPATCHER', 'DRIVER', 'MEMBER'])(
      'refuses a %s (no ORGANIZATION.UPDATE), without a request',
      async (role) => {
        await open({ ...acme, membership: aMembership([role]) });

        expect(el().querySelector('form')).toBeNull();
        expect(text('fp-ui-empty-state h2')).toBe(
          'Bạn không có quyền chỉnh sửa tổ chức này',
        );
        expect(
          el().querySelector('fp-ui-empty-state a')?.getAttribute('href'),
        ).toBe('/organizations/org-acme');
        // verify() in afterEach: no PUT.
      },
    );

    it('decides from the permissions sent, not from role names', async () => {
      await open({
        ...acme,
        membership: {
          memberId: 'm1',
          roles: ['OWNER'],
          permissions: ['ORGANIZATIONS.ORGANIZATION.READ'],
        },
      });
      expect(el().querySelector('form')).toBeNull();
    });

    it.each(['SUSPENDED', 'CLOSED'] as const)(
      'refuses a %s organization even for its OWNER',
      async (status) => {
        await open({ ...acme, status });

        expect(el().querySelector('form')).toBeNull();
        expect(text('fp-ui-empty-state h2')).toBe(
          'Không thể chỉnh sửa tổ chức này',
        );
      },
    );

    it('uses the viewed organization’s membership, not the active one (B1)', async () => {
      const driverHere = { ...globex, membership: aMembership(['DRIVER']) };
      // Active organization: acme (OWNER); viewed: globex as a DRIVER.
      await open(driverHere, [acme, driverHere]);
      expect(TestBed.inject(OrganizationContext).activeOrganization()?.id).toBe(
        'org-acme',
      );
      expect(el().querySelector('form')).toBeNull();
    });

    it('lets an OWNER here edit while the active organization grants nothing', async () => {
      const driverThere = { ...globex, membership: aMembership(['DRIVER']) };
      await open(acme, [driverThere, acme]);
      expect(TestBed.inject(OrganizationContext).activeOrganization()?.id).toBe(
        'org-globex',
      );
      expect(el().querySelector('form')).not.toBeNull();
    });
  });

  describe('validation', () => {
    it('requires a name, without sending anything', async () => {
      await open();
      await fill('organizationName', '   ');
      await save();

      expect(errorOf('organizationName')).toBe('Vui lòng nhập tên tổ chức.');
      expect(document.activeElement).toBe(input('organizationName'));
    });

    it('requires a type', async () => {
      await open();
      await fill('organizationType', '');
      await save();

      expect(errorOf('organizationType')).toBe('Vui lòng chọn loại tổ chức.');
    });

    it.each([
      ['organizationName', 'A', 'Tên tổ chức phải dài từ 2 đến 200 ký tự.'],
      [
        'organizationName',
        'x'.repeat(201),
        'Tên tổ chức phải dài từ 2 đến 200 ký tự.',
      ],
      [
        'taxCode',
        '12 3',
        'Mã số thuế phải dài 5–20 ký tự gồm chữ, số hoặc dấu gạch ngang.',
      ],
      [
        'taxCode',
        '0101_234',
        'Mã số thuế phải dài 5–20 ký tự gồm chữ, số hoặc dấu gạch ngang.',
      ],
      ['email', 'ops@acme', 'Địa chỉ e-mail không hợp lệ.'],
      ['email', 'ops @acme.vn', 'Địa chỉ e-mail không hợp lệ.'],
      [
        'phoneNumber',
        '0901234567',
        'Số điện thoại phải ở dạng quốc tế, ví dụ +84901234567 hoặc 0084 901 234 567.',
      ],
      [
        'phoneNumber',
        '+0901234567',
        'Số điện thoại phải ở dạng quốc tế, ví dụ +84901234567 hoặc 0084 901 234 567.',
      ],
    ] as const)('refuses %s "%s"', async (field, value, message) => {
      await open();
      await fill(field, value);
      await save();

      expect(errorOf(field)).toBe(message);
      expect(input(field)?.getAttribute('aria-invalid')).toBe('true');
    });
  });

  describe('saving', () => {
    it('sends all five fields, normalized as the API does', async () => {
      await open();
      await fill('organizationName', '  Acme   Freight ');
      await fill('organizationType', 'SHIPPER');
      await fill('taxCode', ' 0101 234 567-abc ');
      await fill('email', ' Ops@Acme.VN ');
      await fill('phoneNumber', '0084 (90) 123.45-67');
      await save();

      const request = await putRequest();
      expect(request.request.body).toEqual({
        organizationName: 'Acme Freight',
        organizationType: 'SHIPPER',
        taxCode: '0101234567-ABC',
        email: 'ops@acme.vn',
        phoneNumber: '+84901234567',
      });
      expect(request.request.headers.get('Authorization')).toMatch(/^Bearer /);
      request.flush({ ...acme, organizationName: 'Acme Freight' });
      await settle();
    });

    it('sends every field even when only one changed', async () => {
      await open();
      const request = await saveChangedName();

      expect(request.request.body).toEqual({
        organizationName: 'Acme Freight',
        organizationType: 'TRANSPORT_COMPANY',
        taxCode: '0101234567',
        email: 'ops@acme.vn',
        phoneNumber: '+84901234567',
      });
      request.flush({ ...acme, organizationName: 'Acme Freight' });
      await settle();
    });

    it('sends cleared optional fields as null', async () => {
      await open();
      await fill('taxCode', '');
      await fill('email', '   ');
      await fill('phoneNumber', '');
      await save();

      const request = await putRequest();
      expect(request.request.body).toEqual({
        organizationName: 'Acme Logistics',
        organizationType: 'TRANSPORT_COMPANY',
        taxCode: null,
        email: null,
        phoneNumber: null,
      });
      request.flush({ ...acme, taxCode: null, email: null, phoneNumber: null });
      await settle();
      expect(values()).toMatchObject({
        taxCode: '',
        email: '',
        phoneNumber: '',
      });
    });

    it('offers no save while nothing differs from the profile', async () => {
      await open();

      expect(saveBlocked()).toBe(true);
      expect(text('.no-changes')).toBe('Chưa có thay đổi nào để lưu.');
      expect(saveButton()?.getAttribute('aria-describedby')).toBe(
        'fp-org-edit-no-changes',
      );
      await save();
      // Spacing and case the API would normalize away are no change either.
      await fill('organizationName', '  Acme   Logistics ');
      await fill('email', 'OPS@acme.vn');
      expect(saveBlocked()).toBe(true);
      await save();
      // verify() in afterEach: no PUT.

      await fill('organizationName', 'Acme Freight');
      expect(saveBlocked()).toBe(false);
      await fill('organizationName', 'Acme Logistics');
      expect(saveBlocked()).toBe(true);
    });

    it('sends one request however often Save is pressed', async () => {
      await open();
      await fill('organizationName', 'Acme Freight');
      saveButton()?.click();
      saveButton()?.click();
      await settle();
      saveButton()?.click();
      await settle();

      const request = await putRequest();
      expect(saveBlocked()).toBe(true);
      expect(el().querySelector('form')?.getAttribute('aria-busy')).toBe(
        'true',
      );
      expect(text('button.submit')).toBe('Đang lưu…');
      request.flush({ ...acme, organizationName: 'Acme Freight' });
      await settle();
    });

    it('takes the API’s answer as the new profile', async () => {
      await open();
      const request = await saveChangedName('acme freight');
      // The API's normalized values (the page sends what it typed).
      request.flush({
        ...acme,
        organizationName: 'Acme Freight (stored)',
        updatedAt: '2026-12-12T09:00:00+00:00',
      });
      await settle();

      expect(text('[role="status"]')).toBe('Đã lưu thay đổi.');
      expect(input('organizationName')?.value).toBe('Acme Freight (stored)');
      expect(saveBlocked()).toBe(true);
      expect(label('/organizations/org-acme')).toBe('Acme Freight (stored)');
      expect(text('.cancel')).toBe('Về hồ sơ');
      // Editing again clears the saved notice.
      await fill('organizationName', 'Acme 2');
      expect(el().querySelector('[role="status"]')).toBeNull();
      expect(text('.cancel')).toBe('Hủy');
    });

    it('never changes the active organization', async () => {
      await open(globex, [acme, globex]);
      const context = TestBed.inject(OrganizationContext);
      const select = vi.spyOn(context, 'select');
      const stored = { ...localStorage };

      await fill('organizationName', 'Globex 2');
      await save();
      (await putRequest('org-globex')).flush({
        ...globex,
        organizationName: 'Globex 2',
      });
      await settle();

      expect(context.activeOrganization()?.id).toBe('org-acme');
      expect(select).not.toHaveBeenCalled();
      expect({ ...localStorage }).toEqual(stored);
      // verify(): no memberships reload either.
    });

    it('returns to the profile on Cancel, without sending anything', async () => {
      await open();
      await fill('organizationName', 'Acme Freight');

      const cancel = el().querySelector<HTMLAnchorElement>('a.cancel');
      expect(cancel?.getAttribute('href')).toBe('/organizations/org-acme');
      expect(text('.cancel')).toBe('Hủy');
      cancel?.click();
      await settle();

      expect(router.url).toBe('/organizations/org-acme');
      expect(el()).toBeNull();
    });
  });

  describe('API errors', () => {
    it.each([
      [
        E.NameInvalid,
        'organizationName',
        'Tên tổ chức phải dài từ 2 đến 200 ký tự.',
      ],
      [E.TypeInvalid, 'organizationType', 'Loại tổ chức không hợp lệ.'],
      [
        E.TaxCodeInvalid,
        'taxCode',
        'Mã số thuế phải dài 5–20 ký tự gồm chữ, số hoặc dấu gạch ngang.',
      ],
      [E.EmailInvalid, 'email', 'Địa chỉ e-mail không hợp lệ.'],
      [E.PhoneNumberInvalid, 'phoneNumber', 'Số điện thoại không hợp lệ.'],
    ] as const)(
      'shows %s on its field and keeps what was typed',
      async (errorCode, field, message) => {
        await open();
        const request = await saveChangedName();
        problem(request, 400, { errorCode });
        await settle();

        expect(errorOf(field)).toContain(message.slice(0, 10));
        expect(text('[role="alert"] .alert-message')).toBe(
          'Không lưu được thay đổi. Vui lòng sửa các trường được đánh dấu.',
        );
        expect(input('organizationName')?.value).toBe('Acme Freight');
        expect(document.activeElement).toBe(input(field));
        // The field's API error goes once it is edited.
        await fill(
          field,
          field === 'organizationType' ? 'SHIPPER' : input(field)?.value + ' ',
        );
        expect(errorOf(field)).toBeNull();
      },
    );

    it('shows a general message for a 400 without a known field', async () => {
      await open();
      const request = await saveChangedName();
      problem(request, 400, {
        title: 'One or more validation errors occurred.',
      });
      await settle();

      expect(text('[role="alert"] .alert-message')).toBe(
        'Dữ liệu chưa hợp lệ. Vui lòng kiểm tra lại.',
      );
      expect(text('[role="alert"]')).not.toContain('Server text');
      expect(input('organizationName')?.value).toBe('Acme Freight');
      expect(buttonNamed('Thử lại')).toBeUndefined();
    });

    it('stops editing after a 403, without retrying', async () => {
      await open();
      const request = await saveChangedName();
      problem(request, 403, { errorCode: E.Forbidden });
      await settle();

      expect(el().querySelector('form')).toBeNull();
      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền chỉnh sửa tổ chức này',
      );
      expect(text('fp-ui-empty-state')).toContain('Thay đổi chưa được lưu');
      expect(buttonNamed('Thử lại')).toBeUndefined();
    });

    it('shows the not-found state after a 404', async () => {
      await open();
      const request = await saveChangedName();
      problem(request, 404, { errorCode: E.NotFound });
      await settle();

      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
      expect(label('/organizations/org-acme')).toBeUndefined();
    });

    it('asks for a reload after a 409 before saving again', async () => {
      await open();
      const request = await saveChangedName();
      problem(request, 409, {
        errorCode: E.ConcurrentModification,
        traceId: 'trace-409',
      });
      await settle();

      expect(text('[role="alert"] .alert-message')).toBe(
        'Tổ chức đã bị thay đổi trong lúc lưu. Vui lòng tải lại hồ sơ mới nhất trước khi chỉnh sửa tiếp.',
      );
      expect(text('[role="alert"]')).toContain('trace-409');
      expect(input('organizationName')?.value).toBe('Acme Freight');
      expect(saveBlocked()).toBe(true);
      expect(buttonNamed('Thử lại')).toBeUndefined();
      await save(); // verify(): no second PUT.

      buttonNamed('Tải lại hồ sơ')?.click();
      await settle();
      (await getRequest()).flush({ ...acme, organizationName: 'Acme (newer)' });
      await settle();
      // The newer profile replaces what was typed.
      expect(input('organizationName')?.value).toBe('Acme (newer)');
      expect(el().querySelector('[role="alert"]')).toBeNull();
      await fill('organizationName', 'Acme Freight');
      expect(saveBlocked()).toBe(false);
    });

    it('returns to read-only after 422 Organization.NotActive', async () => {
      await open();
      const request = await saveChangedName();
      problem(request, 422, { errorCode: E.NotActive });
      await settle();

      expect(el().querySelector('form')).toBeNull();
      expect(text('fp-ui-empty-state h2')).toBe(
        'Không thể chỉnh sửa tổ chức này',
      );
      expect(
        el().querySelector('fp-ui-empty-state a')?.getAttribute('href'),
      ).toBe('/organizations/org-acme');
    });

    it.each([
      ['a 5xx', 503],
      ['a network failure', 0],
    ])(
      'never resends after %s: the update may have been applied',
      async (_, status) => {
        await open();
        const request = await saveChangedName();
        if (status === 0) {
          request.error(new ProgressEvent('error'));
        } else {
          problem(request, status, { traceId: 'trace-5xx' });
        }
        await settle();

        expect(text('[role="alert"] .alert-message')).toBe(
          'Không xác nhận được kết quả lưu. Thay đổi có thể đã được lưu. Vui lòng tải lại hồ sơ để kiểm tra trước khi lưu lại.',
        );
        if (status) {
          expect(text('[role="alert"]')).toContain('trace-5xx');
        }
        expect(buttonNamed('Thử lại')).toBeUndefined();
        expect(saveBlocked()).toBe(true);
        await save();
        expect(backend.match(isPut('org-acme'))).toHaveLength(0);

        buttonNamed('Tải lại hồ sơ')?.click();
        await settle();
        (await getRequest()).flush({
          ...acme,
          organizationName: 'Acme Freight',
        });
        await settle();
        expect(input('organizationName')?.value).toBe('Acme Freight');
        expect(saveBlocked()).toBe(true);
      },
    );

    it('retries once with a renewed token after a 401, as the same user', async () => {
      await open();
      const request = await saveChangedName();
      request.flush(null, { status: 401, statusText: 'Unauthorized' });
      await respondTo('/api/auth/refresh-token', someTokens(aUser()));

      const retried = await putRequest();
      expect(retried.request.body).toEqual(request.request.body);
      retried.flush({ ...acme, organizationName: 'Acme Freight' });
      await settle();
      expect(text('[role="status"]')).toBe('Đã lưu thay đổi.');
    });

    it('goes to sign-in when the session has ended (401)', async () => {
      await open();
      const request = await saveChangedName();
      request.flush(null, { status: 401, statusText: 'Unauthorized' });
      await respondTo(
        '/api/auth/refresh-token',
        { status: 401, errorCode: 'Auth.InvalidRefreshToken' },
        { status: 401, statusText: 'Unauthorized' },
      );
      await settle();

      expect(TestBed.inject(AuthSession).user()).toBeNull();
      expect(router.url).toMatch(/^\/login/);
    });

    it('offers Thử lại when the update was refused before it ran (401, renewal unavailable)', async () => {
      await open();
      const request = await saveChangedName();
      request.flush(null, { status: 401, statusText: 'Unauthorized' });
      await respondTo(
        '/api/auth/refresh-token',
        { status: 503 },
        { status: 503, statusText: 'Service Unavailable' },
      );
      await settle();

      expect(text('[role="alert"] .alert-message')).not.toContain(
        'Không xác nhận được',
      );
      expect(buttonNamed('Tải lại hồ sơ')).toBeUndefined();
      expect(buttonNamed('Thử lại')).toBeDefined();
    });
  });

  describe('navigation and change of user', () => {
    it('never shows the previous organization while the next one loads', async () => {
      await open();
      await harness.navigateByUrl('/organizations/org-globex/edit');
      await settle();

      expect(el().querySelector('form')).toBeNull();
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      expect(label('/organizations/org-acme')).toBeUndefined();
      (await getRequest('org-globex')).flush(globex);
      await settle();
      expect(input('organizationName')?.value).toBe('Globex Freight');
    });

    it('cancels the previous load, so its late answer cannot show', async () => {
      TestBed.inject(OrganizationContext);
      await signInForTest(aUser());
      await respondWithOrganizations([acme, globex]);
      await harness.navigateByUrl('/organizations/org-acme/edit');
      await settle();
      const first = await getRequest();

      await harness.navigateByUrl('/organizations/org-globex/edit');
      await settle();
      expect(first.cancelled).toBe(true);
      (await getRequest('org-globex')).flush(globex);
      await settle();
      expect(input('organizationName')?.value).toBe('Globex Freight');
    });

    it('ignores the answer of a save sent for the previous organization', async () => {
      await open();
      const pending = await saveChangedName();

      await harness.navigateByUrl('/organizations/org-globex/edit');
      await settle();
      (await getRequest('org-globex')).flush(globex);
      await settle();
      // Not aborted (the API may apply it), but its answer is dropped.
      expect(pending.cancelled).toBe(false);
      pending.flush({ ...acme, organizationName: 'Acme Freight' });
      await settle();

      expect(input('organizationName')?.value).toBe('Globex Freight');
      expect(el().querySelector('[role="status"]')).toBeNull();
      expect(saveBlocked()).toBe(true);
    });

    it('clears the form at once on sign-out', async () => {
      await open();
      await fill('email', 'typed@acme.vn');

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      expect(el().querySelector('form')).toBeNull();
      expect(el().textContent).not.toContain('ACME-LOGISTICS');
      expect(label('/organizations/org-acme')).toBeUndefined();
      await respondToLogout();
      await signedOut;
    });

    it('drops a save’s answer after another user signed in and reloads for them', async () => {
      await open();
      const pending = await saveChangedName();

      await signInForTest(aUser({ id: OTHER_USER }));
      await respondWithOrganizations([globex]);
      await settle();
      // Sent as the previous user: its answer never reaches the page.
      pending.flush({ ...acme, organizationName: 'Acme Freight' });
      await settle();

      expect(el().querySelector('form')).toBeNull();
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      problem(await getRequest(), 404, { errorCode: E.NotFound });
      await settle();
      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
      expect(el().textContent).not.toContain('Acme');
    });
  });
});
