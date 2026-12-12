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
  respondToLogout,
  respondWithOrganizations,
  signInForTest,
} from '@freight-platform/auth/testing';
import { Organization, OrganizationStatus } from '@freight-platform/models';
import {
  aMembership,
  anOrganization,
  aUser,
} from '@freight-platform/models/testing';
import { BreadcrumbLabels } from '@freight-platform/ui';
import {
  formatProfileDate,
  OrganizationProfilePage,
} from './organization-profile-page';

const acme = anOrganization({
  id: 'org-acme',
  organizationCode: 'ACME-LOGISTICS',
  organizationName: 'Acme Logistics',
  organizationType: 'TRANSPORT_COMPANY',
  taxCode: '0101234567',
  email: 'ops@acme.vn',
  phoneNumber: '+84901234567',
  createdAt: '2026-12-01T08:00:00+00:00',
  updatedAt: '2026-12-05T09:30:00+00:00',
  membership: aMembership(['OWNER']),
});
const globex = anOrganization({
  id: 'org-globex',
  organizationCode: 'GLOBEX',
  organizationName: 'Globex Freight',
  organizationType: 'SHIPPER',
  membership: aMembership(['DRIVER']),
});

const OWNER_CAN = [
  'Xem thông tin tổ chức',
  'Cập nhật thông tin tổ chức',
  'Xem thành viên',
  'Quản lý thành viên',
  'Phân vai trò cho thành viên',
  'Chuyển giao quyền sở hữu',
  'Xem lời mời',
  'Gửi và thu hồi lời mời',
  'Xem tài liệu',
  'Quản lý tài liệu',
  'Xem địa chỉ',
  'Quản lý địa chỉ',
];

const isProfileRequest = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/organizations/${id}`;

describe('OrganizationProfilePage', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;
  let router: Router;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'organizations', children: [] },
          {
            path: 'organizations/:organizationId',
            component: OrganizationProfilePage,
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

  const el = () => harness.routeNativeElement as HTMLElement;
  const squash = (value: string | null | undefined) =>
    value?.replace(/\s+/g, ' ').trim();
  const text = (selector: string) =>
    squash(el().querySelector(selector)?.textContent);
  /** `dt` → `dd` text of every field in a section. */
  const fields = (section: string) =>
    Object.fromEntries(
      Array.from(
        el().querySelectorAll(`section[aria-labelledby="${section}"] .field`),
        (field) => [
          squash(field.querySelector('dt')?.textContent),
          squash(field.querySelector('dd')?.textContent),
        ],
      ),
    );
  const permissions = () =>
    Array.from(el().querySelectorAll('.permissions li'), (li) =>
      squash(li.textContent),
    );
  const roles = () =>
    Array.from(el().querySelectorAll('.roles .role'), (role) =>
      squash(role.textContent),
    );
  const label = (url: string) =>
    TestBed.inject(BreadcrumbLabels).labels().get(url);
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

  /** Waits for the profile request (the auth interceptor sends it asynchronously). */
  async function profileRequest(id = 'org-acme'): Promise<TestRequest> {
    for (let tick = 0; tick < 50; tick++) {
      const [request, ...others] = backend.match(isProfileRequest(id));
      if (request) {
        expect(others).toHaveLength(0);
        return request;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    throw new Error(`GET /api/organizations/${id} was not sent.`);
  }

  async function answer(organization: Organization) {
    const request = await profileRequest(organization.id);
    request.flush(organization);
    await settle();
    return request;
  }

  async function fail(
    status: number,
    body: Record<string, unknown> = {},
    id = 'org-acme',
  ) {
    const request = await profileRequest(id);
    request.flush(
      { status, title: 'Problem', detail: 'Server text.', ...body },
      { status, statusText: 'Error' },
    );
    await settle();
  }

  /** Signs in (active organization: the first membership) and opens a profile. */
  async function open(id = 'org-acme', memberships = [acme, globex]) {
    // In the app the header creates it.
    TestBed.inject(OrganizationContext);
    await signInForTest(aUser());
    await respondWithOrganizations(memberships);
    await harness.navigateByUrl(`/organizations/${id}`);
    await settle();
  }

  describe('profile', () => {
    it('loads the organization and shows every field it returns', async () => {
      await open();
      expect(text('fp-ui-loading-state')).toContain('Đang tải hồ sơ tổ chức');
      expect(text('h1')).toBe('Hồ sơ tổ chức');

      const request = await answer(acme);

      expect(request.request.headers.get('Authorization')).toMatch(/^Bearer /);
      expect(text('h1')).toBe('Acme Logistics');
      expect(fields('fp-profile-general')).toEqual({
        'Mã tổ chức': 'ACME-LOGISTICS',
        'Loại tổ chức': 'Công ty vận tải',
        'Mã số thuế': '0101234567',
        'Ngày tạo': formatProfileDate('2026-12-01T08:00:00+00:00'),
        'Cập nhật lần cuối': formatProfileDate('2026-12-05T09:30:00+00:00'),
      });
      expect(fields('fp-profile-contact')).toEqual({
        'E-mail': 'ops@acme.vn',
        'Số điện thoại': '+84901234567',
      });
      const links = Array.from(
        el().querySelectorAll<HTMLAnchorElement>(
          'section[aria-labelledby="fp-profile-contact"] a',
        ),
        (a) => a.getAttribute('href'),
      );
      expect(links).toEqual(['mailto:ops@acme.vn', 'tel:+84901234567']);
      expect(
        el()
          .querySelector('fp-ui-status-tag [data-status]')
          ?.getAttribute('data-status'),
      ).toBe('ACTIVE');
      expect(text('fp-ui-status-tag')).toBe('Đang hoạt động');
      expect(el().querySelector('.notice')).toBeNull();
      expect(el().querySelector('fp-ui-loading-state')).toBeNull();
      // Not provided by this API.
      expect(el().textContent).not.toMatch(
        /Địa chỉ đăng ký|Tài liệu|Số thành viên/,
      );
    });

    it('formats dates in Vietnamese and keeps an unreadable one as sent', () => {
      expect(formatProfileDate('2026-12-01T08:00:00+00:00')).toBe(
        new Intl.DateTimeFormat('vi-VN', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date('2026-12-01T08:00:00Z')),
      );
      expect(formatProfileDate('not a date')).toBe('not a date');
    });

    it('marks missing optional fields', async () => {
      await open();
      await answer({ ...acme, taxCode: null, email: null, phoneNumber: null });

      expect(fields('fp-profile-general')['Mã số thuế']).toBe('Chưa cập nhật');
      expect(fields('fp-profile-contact')).toEqual({
        'E-mail': 'Chưa cập nhật',
        'Số điện thoại': 'Chưa cập nhật',
      });
      expect(
        el().querySelector('section[aria-labelledby="fp-profile-contact"] a'),
      ).toBeNull();
    });

    it('shows codes the app has no label for as they are', async () => {
      await open();
      await answer({
        ...acme,
        organizationType: 'FERRY' as never,
        status: 'ARCHIVED' as never,
      });

      expect(fields('fp-profile-general')['Loại tổ chức']).toBe('FERRY');
      expect(text('fp-ui-status-tag')).toBe('ARCHIVED');
    });
  });

  describe('membership', () => {
    it('shows the roles and everything an OWNER may do', async () => {
      await open();
      await answer(acme);

      expect(fields('fp-profile-membership')['Vai trò']).toBe('Chủ sở hữu');
      expect(permissions()).toEqual(OWNER_CAN);
    });

    it('decides from this response, not the active organization (B1)', async () => {
      // Active: Acme, where the user is OWNER; viewing Globex as DRIVER.
      await open('org-globex');
      await answer(globex);

      expect(fields('fp-profile-membership')['Vai trò']).toBe('Tài xế');
      expect(permissions()).toEqual(['Xem thông tin tổ chức', 'Xem địa chỉ']);
    });

    it('lists several roles in the API’s order', async () => {
      await open();
      await answer({
        ...acme,
        membership: aMembership(['MANAGER', 'ACCOUNTANT']),
      });

      expect(roles()).toEqual(['Quản lý', 'Kế toán']);
      expect(permissions()).toContain('Gửi và thu hồi lời mời');
      expect(permissions()).toContain('Xem tài liệu');
      expect(permissions()).not.toContain('Cập nhật thông tin tổ chức');
    });

    it('grants nothing for unknown roles or permission codes', async () => {
      await open();
      await answer({
        ...acme,
        membership: {
          memberId: 'member-x',
          roles: ['AUDITOR'],
          permissions: ['ORGANIZATIONS.AUDIT.READ'],
        },
      });

      expect(fields('fp-profile-membership')['Vai trò']).toBe('AUDITOR');
      expect(permissions()).toEqual([]);
      expect(fields('fp-profile-membership')['Bạn có thể']).toBe(
        'Không có quyền nào trong tổ chức này',
      );
    });
  });

  describe('status', () => {
    it.each<[OrganizationStatus, string, string]>([
      ['SUSPENDED', 'Tạm ngưng', 'Tổ chức đang bị tạm ngưng.'],
      ['CLOSED', 'Đã đóng', 'Tổ chức đã đóng.'],
    ])(
      'shows a %s organization with its status and a notice',
      async (status, tag, notice) => {
        await open();
        await answer({ ...acme, status });

        expect(text('h1')).toBe('Acme Logistics');
        expect(text('fp-ui-status-tag')).toBe(tag);
        expect(text('.notice')).toContain(notice);
        expect(text('.notice')).toContain('không thể thay đổi');
        expect(fields('fp-profile-general')['Mã tổ chức']).toBe(
          'ACME-LOGISTICS',
        );
        expect(permissions()).toEqual(OWNER_CAN);
      },
    );
  });

  describe('not found or no access', () => {
    it('shows one message for a 404, with no retry', async () => {
      await open('org-unknown');
      await fail(404, { errorCode: 'Organization.NotFound' }, 'org-unknown');

      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
      expect(text('fp-ui-empty-state')).toContain(
        'Tổ chức không tồn tại hoặc bạn không có quyền truy cập.',
      );
      expect(
        el().querySelector('fp-ui-empty-state a')?.getAttribute('href'),
      ).toBe('/organizations');
      expect(buttonNamed('Thử lại')).toBeUndefined();
      expect(text('h1')).toBe('Hồ sơ tổ chức');
      expect(label('/organizations/org-unknown')).toBeUndefined();
    });

    it('treats a 404 without an errorCode (malformed id) the same way', async () => {
      await open('not-a-guid');
      await fail(404, {}, 'not-a-guid');

      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
    });
  });

  describe('errors', () => {
    it('offers a retry with the trace id after a server error', async () => {
      await open();
      await fail(503, { traceId: 'trace-9' });

      expect(text('fp-ui-error-state h2')).toBe('Không tải được hồ sơ tổ chức');
      expect(text('.trace')).toBe('Mã tham chiếu: trace-9');
      expect(el().textContent).not.toContain('Server text.');

      buttonNamed('Thử lại')?.click();
      await settle();
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      await answer(acme);
      expect(text('h1')).toBe('Acme Logistics');
      expect(el().querySelector('fp-ui-error-state')).toBeNull();
    });

    it('offers a retry after a network failure', async () => {
      await open();
      (await profileRequest()).error(new ProgressEvent('error'));
      await settle();

      expect(text('fp-ui-error-state')).toContain('Không thể kết nối');
      buttonNamed('Thử lại')?.click();
      await settle();
      await answer(acme);
      expect(text('h1')).toBe('Acme Logistics');
    });

    it('offers no retry for a 403', async () => {
      await open();
      await fail(403, { errorCode: 'Organization.Forbidden' });

      expect(text('fp-ui-error-state')).toContain(
        'Bạn không có quyền thực hiện thao tác này trong tổ chức.',
      );
      expect(buttonNamed('Thử lại')).toBeUndefined();
    });
  });

  describe('changing organization', () => {
    it('never shows the previous organization while the next one loads', async () => {
      await open();
      await answer(acme);
      expect(text('h1')).toBe('Acme Logistics');

      await harness.navigateByUrl('/organizations/org-globex');
      await settle();

      expect(text('h1')).toBe('Hồ sơ tổ chức');
      expect(el().textContent).not.toContain('ACME-LOGISTICS');
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      await answer(globex);
      expect(text('h1')).toBe('Globex Freight');
    });

    it('cancels the previous request, so its late answer cannot show', async () => {
      await open();
      const first = await profileRequest('org-acme');

      await harness.navigateByUrl('/organizations/org-globex');
      await settle();

      expect(first.cancelled).toBe(true);
      await answer(globex);
      expect(text('h1')).toBe('Globex Freight');
      expect(fields('fp-profile-general')['Mã tổ chức']).toBe('GLOBEX');
    });

    it('moves the breadcrumb label with the organization', async () => {
      await open();
      await answer(acme);
      expect(label('/organizations/org-acme')).toBe('Acme Logistics');

      await harness.navigateByUrl('/organizations/org-globex');
      await settle();
      expect(label('/organizations/org-acme')).toBeUndefined();
      expect(label('/organizations/org-globex')).toBeUndefined();

      await answer(globex);
      expect(label('/organizations/org-globex')).toBe('Globex Freight');
    });

    it('drops the breadcrumb label when leaving the page', async () => {
      await open();
      await answer(acme);

      await harness.navigateByUrl('/organizations');
      await settle();
      expect(TestBed.inject(BreadcrumbLabels).labels().size).toBe(0);
    });
  });

  describe('active organization', () => {
    it('marks the active organization and never changes it', async () => {
      await open('org-globex');
      const context = TestBed.inject(OrganizationContext);
      const select = vi.spyOn(context, 'select');
      const storedBefore = { ...localStorage };

      await answer(globex);
      expect(el().querySelector('.active-marker')).toBeNull();
      expect(context.activeOrganization()?.id).toBe('org-acme');

      await harness.navigateByUrl('/organizations/org-acme');
      await settle();
      await answer(acme);
      expect(text('.active-marker')).toBe('Đang làm việc');

      expect(context.activeOrganization()?.id).toBe('org-acme');
      expect(select).not.toHaveBeenCalled();
      expect({ ...localStorage }).toEqual(storedBefore);
      // verify() in afterEach fails on a memberships reload.
    });
  });

  describe('own membership', () => {
    it.each(['OWNER', 'DRIVER', 'MEMBER'])(
      'links a %s to their own membership, readable without MEMBER.READ',
      async (role) => {
        await open();
        await answer({
          ...acme,
          membership: aMembership([role], 'm-me'),
        });
        const link = el().querySelector<HTMLAnchorElement>('.own-member a');
        expect(squash(link?.textContent)).toBe(
          'Xem chi tiết tư cách thành viên',
        );
        expect(link?.getAttribute('href')).toBe(
          '/organizations/org-acme/members/m-me',
        );
      },
    );
  });

  describe('tabs', () => {
    const tabs = () =>
      Array.from(el().querySelectorAll('fp-organization-tabs a'), (a) => [
        squash(a.textContent),
        a.getAttribute('href'),
        a.getAttribute('aria-current'),
      ]);

    it.each(['OWNER', 'ADMIN', 'MANAGER', 'DISPATCHER'])(
      'links the members of the organization for a %s (MEMBER.READ)',
      async (role) => {
        await open();
        await answer({ ...acme, membership: aMembership([role]) });
        expect(tabs()).toEqual([
          ['Hồ sơ', '/organizations/org-acme', 'page'],
          ['Thành viên', '/organizations/org-acme/members', null],
          // Step 5.5: OWNER, ADMIN and MANAGER also hold the invitation
          // permissions; a DISPATCHER does not.
          ...(role === 'DISPATCHER'
            ? []
            : [['Lời mời', '/organizations/org-acme/invitations', null]]),
        ]);
      },
    );

    it.each(['ACCOUNTANT', 'DRIVER', 'MEMBER'])(
      'offers no members tab to a %s',
      async (role) => {
        await open();
        await answer({ ...acme, membership: aMembership([role]) });
        expect(tabs()).toEqual([['Hồ sơ', '/organizations/org-acme', 'page']]);
      },
    );

    it('decides the members tab from this organization, not the active one (B1)', async () => {
      // Active: acme (OWNER). Viewed: globex as a DRIVER.
      await open('org-globex');
      await answer(globex);
      expect(tabs().map(([name]) => name)).toEqual(['Hồ sơ']);
    });

    it('shows no tabs while loading or after a failure', async () => {
      await open();
      expect(el().querySelector('fp-organization-tabs')).toBeNull();
      await fail(503);
      expect(el().querySelector('fp-organization-tabs')).toBeNull();
    });
  });

  describe('edit action', () => {
    const editLink = () => el().querySelector<HTMLAnchorElement>('a.edit');

    it.each(['OWNER', 'ADMIN'])(
      'offers Chỉnh sửa to an %s of an active organization',
      async (role) => {
        await open();
        await answer({ ...acme, membership: aMembership([role]) });

        expect(squash(editLink()?.textContent)).toBe('Chỉnh sửa');
        expect(editLink()?.getAttribute('href')).toBe(
          '/organizations/org-acme/edit',
        );
      },
    );

    it.each(['MANAGER', 'ACCOUNTANT', 'DISPATCHER', 'DRIVER', 'MEMBER'])(
      'offers no edit to a %s',
      async (role) => {
        await open();
        await answer({ ...acme, membership: aMembership([role]) });
        expect(editLink()).toBeNull();
      },
    );

    it('decides from the permissions sent, not from role names', async () => {
      await open();
      await answer({
        ...acme,
        membership: {
          memberId: 'm1',
          roles: ['OWNER'],
          permissions: ['ORGANIZATIONS.ORGANIZATION.READ'],
        },
      });
      expect(editLink()).toBeNull();
    });

    it.each(['SUSPENDED', 'CLOSED'] as OrganizationStatus[])(
      'offers no edit for a %s organization, even to its OWNER',
      async (status) => {
        await open();
        await answer({ ...acme, status });
        expect(editLink()).toBeNull();
      },
    );

    it('uses the viewed organization’s membership, not the active one (B1)', async () => {
      // Active: acme (OWNER). Viewed: globex as a DRIVER.
      await open('org-globex');
      await answer(globex);
      expect(TestBed.inject(OrganizationContext).activeOrganization()?.id).toBe(
        'org-acme',
      );
      expect(editLink()).toBeNull();
    });

    it('offers no edit while loading or after a failure', async () => {
      await open();
      expect(editLink()).toBeNull();
      await fail(503);
      expect(editLink()).toBeNull();
    });
  });

  describe('change of signed-in user', () => {
    it('clears the profile at once on sign-out, before the logout request returns', async () => {
      await open();
      await answer(acme);

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      expect(el().querySelector('section')).toBeNull();
      expect(el().textContent).not.toContain('ACME-LOGISTICS');
      expect(text('h1')).toBe('Hồ sơ tổ chức');
      expect(label('/organizations/org-acme')).toBeUndefined();
      await respondToLogout();
      await signedOut;
    });

    it('cancels the request in flight on sign-out', async () => {
      await open();
      const pending = await profileRequest();

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      expect(pending.cancelled).toBe(true);
      expect(el().querySelector('fp-ui-loading-state')).toBeNull();
      await respondToLogout();
      await signedOut;
    });

    it('reloads for the new user, dropping the previous user’s request', async () => {
      await open();
      const pending = await profileRequest();

      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await respondWithOrganizations([globex]);
      await settle();

      expect(pending.cancelled).toBe(true);
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      // The new user is not a member: one generic answer.
      await fail(404, { errorCode: 'Organization.NotFound' });
      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
      expect(el().textContent).not.toContain('ACME-LOGISTICS');
    });

    it('never shows the previous user’s profile while the new one loads', async () => {
      await open();
      await answer(acme);

      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await respondWithOrganizations([acme]);
      await settle();

      expect(el().querySelector('section')).toBeNull();
      expect(text('h1')).toBe('Hồ sơ tổ chức');
      await answer({ ...acme, membership: aMembership(['MEMBER']) });
      expect(fields('fp-profile-membership')['Vai trò']).toBe('Thành viên');
      expect(router.url).toBe('/organizations/org-acme');
    });
  });
});
