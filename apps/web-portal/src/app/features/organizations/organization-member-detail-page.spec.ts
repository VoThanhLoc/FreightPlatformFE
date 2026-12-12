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
  OrganizationMember,
} from '@freight-platform/models';
import {
  aMember,
  aMembership,
  anOrganization,
  aUser,
  someTokens,
  theDefaultOrganizationRoles,
} from '@freight-platform/models/testing';
import { BreadcrumbLabels } from '@freight-platform/ui';
import { formatMemberDate } from './organization-labels';
import {
  NO_INFO,
  OrganizationMemberDetailPage,
} from './organization-member-detail-page';

const ME = '0193a8c0-0000-7000-8000-0000000000d1';
const OTHER = '0193a8c0-0000-7000-8000-0000000000d2';
const THIRD = '0193a8c0-0000-7000-8000-0000000000d3';
const OTHER_USER = '0193a8c0-0000-7000-8000-0000000000a7';

const acme = anOrganization({
  id: 'org-acme',
  organizationName: 'Acme Logistics',
  membership: aMembership(['OWNER'], ME),
});
const globex = anOrganization({
  id: 'org-globex',
  organizationName: 'Globex Freight',
  membership: aMembership(['ADMIN']),
});
/** Acme as a DRIVER: no MEMBER.READ, but one's own membership is readable. */
const acmeAsDriver = { ...acme, membership: aMembership(['DRIVER'], ME) };

const me = aMember({
  id: ME,
  organizationId: 'org-acme',
  userId: '0193a8c0-0000-7000-8000-0000000000a1',
  fullName: 'Nguyen Van A',
  roles: ['DRIVER'],
  joinedAt: '2026-12-01T08:00:00+00:00',
  updatedAt: '2026-12-03T08:00:00+00:00',
});
const other = aMember({
  id: OTHER,
  organizationId: 'org-acme',
  userId: '0193a8c0-0000-7000-8000-0000000000a2',
  fullName: 'Tran Thi B',
  roles: ['DISPATCHER', 'DRIVER'],
  joinedAt: '2026-12-02T08:00:00+00:00',
  updatedAt: '2026-12-04T08:00:00+00:00',
});
const third = aMember({
  id: THIRD,
  organizationId: 'org-acme',
  fullName: 'Le Van C',
  roles: ['ACCOUNTANT'],
});

const isMember =
  (organizationId: string, memberId: string) =>
  (request: HttpRequest<unknown>) =>
    request.method === 'GET' &&
    request.url === `/api/organizations/${organizationId}/members/${memberId}`;
const isAnyMember = (request: HttpRequest<unknown>) =>
  request.method === 'GET' && /\/members\/[^/]+$/.test(request.url);
const isRoles = (request: HttpRequest<unknown>) =>
  request.method === 'GET' &&
  /\/api\/organizations\/[^/]+\/roles$/.test(request.url);
const isProfile = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/organizations/${id}`;

@Component({ template: 'profile' })
class ProfileStub {}
@Component({ template: 'members' })
class MembersStub {}

describe('OrganizationMemberDetailPage', () => {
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
          {
            path: 'organizations/:organizationId',
            data: { breadcrumb: 'Hồ sơ tổ chức' },
            children: [
              { path: '', component: ProfileStub },
              {
                path: 'members',
                data: { breadcrumb: 'Thành viên' },
                children: [
                  { path: '', component: MembersStub },
                  {
                    path: ':memberId',
                    data: { breadcrumb: 'Chi tiết thành viên' },
                    component: OrganizationMemberDetailPage,
                  },
                ],
              },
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
    document.querySelector(
      'fp-organization-member-detail-page',
    ) as HTMLElement | null;
  const page = () => {
    const found = el();
    if (!found) {
      throw new Error('The detail page is not shown.');
    }
    return found;
  };
  const squash = (value: string | null | undefined) =>
    value?.replace(/\s+/g, ' ').trim();
  const text = (selector: string) =>
    squash(page().querySelector(selector)?.textContent);
  /** The `<dl>` fields of the page: label → value. */
  const fields = () =>
    Object.fromEntries(
      Array.from(page().querySelectorAll('.field'), (field) => [
        squash(field.querySelector('dt')?.textContent),
        squash(field.querySelector('dd')?.textContent),
      ]),
    );
  const chips = () =>
    Array.from(page().querySelectorAll('.role'), (chip) =>
      squash(chip.textContent),
    );
  const tabs = () =>
    Array.from(page().querySelectorAll('fp-organization-tabs a'), (a) =>
      squash(a.textContent),
    );
  const backLink = () => page().querySelector<HTMLAnchorElement>('.back a');
  const buttonNamed = (name: string) =>
    Array.from(page().querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.trim() === name,
    );
  const label = (url: string) =>
    TestBed.inject(BreadcrumbLabels).labels().get(url);
  const memberUrl = (id = OTHER, organizationId = 'org-acme') =>
    `/organizations/${organizationId}/members/${id}`;

  // Members with MEMBER.MANAGE also ask for the roles (their ranks decide the
  // status changes offered; see the actions spec): answered here.
  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      for (const roles of backend.match(isRoles)) {
        roles.flush(theDefaultOrganizationRoles());
      }
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  }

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
  const memberRequest = (id = OTHER, organizationId = 'org-acme') =>
    next(
      isMember(organizationId, id),
      `GET /api/organizations/${organizationId}/members/${id}`,
    );
  const profileRequest = (id = 'org-acme') =>
    next(isProfile(id), `GET /api/organizations/${id}`);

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

  /** Signs in, opens a member's page and answers the profile request. */
  async function open(
    organization: Organization = acme,
    memberId = OTHER,
    memberships: readonly Organization[] = [acme, globex],
  ) {
    TestBed.inject(OrganizationContext); // In the app the header creates it.
    await signInForTest(aUser());
    await respondWithOrganizations(memberships);
    await harness.navigateByUrl(memberUrl(memberId, organization.id));
    await settle();
    (await profileRequest(organization.id)).flush(organization);
    await settle();
  }

  async function answer(member: OrganizationMember) {
    const request = await memberRequest(member.id, member.organizationId);
    request.flush(member);
    await settle();
    return request;
  }

  describe('who may read which member', () => {
    it('reads another member with MEMBER.READ', async () => {
      await open();
      await answer(other);

      expect(text('h1')).toBe('Tran Thi B');
      expect(tabs()).toEqual(['Hồ sơ', 'Thành viên', 'Lời mời']); // An OWNER.
      expect(backLink()?.getAttribute('href')).toBe(
        '/organizations/org-acme/members',
      );
    });

    it('reads one’s own membership without MEMBER.READ', async () => {
      await open(acmeAsDriver, ME);
      await answer(me);

      expect(text('h1')).toBe('Nguyen Van A');
      expect(text('.me-marker')).toBe('Bạn');
      // No members list to go back to: back to the profile instead.
      expect(tabs()).toEqual(['Hồ sơ']);
      expect(squash(backLink()?.textContent)).toBe('Về hồ sơ tổ chức');
      expect(backLink()?.getAttribute('href')).toBe('/organizations/org-acme');
    });

    it('matches one’s own member id whatever its case', async () => {
      await open(acmeAsDriver, ME.toUpperCase());
      (await memberRequest(ME.toUpperCase())).flush(me);
      await settle();
      expect(text('h1')).toBe('Nguyen Van A');
    });

    it.each(['ACCOUNTANT', 'DRIVER', 'MEMBER'])(
      'never asks for someone else as a %s (no MEMBER.READ)',
      async (role) => {
        await open({ ...acme, membership: aMembership([role], ME) });

        expect(text('fp-ui-empty-state h2')).toBe(
          'Bạn không có quyền xem thành viên này',
        );
        expect(page().querySelector('.sections, fp-ui-loading-state')).toBe(
          null,
        );
        expect(backend.match(isAnyMember)).toHaveLength(0);
        expect(label(memberUrl())).toBeUndefined();
      },
    );

    it.each(['OWNER', 'ADMIN', 'MANAGER', 'DISPATCHER'])(
      'reads someone else as a %s (MEMBER.READ)',
      async (role) => {
        await open({ ...acme, membership: aMembership([role], ME) });
        await answer(other);
        expect(text('h1')).toBe('Tran Thi B');
      },
    );

    it('decides from the permissions sent, not from role names', async () => {
      await open({
        ...acme,
        membership: {
          memberId: ME,
          roles: ['OWNER'],
          permissions: ['ORGANIZATIONS.ORGANIZATION.READ'],
        },
      });
      expect(backend.match(isAnyMember)).toHaveLength(0);
      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem thành viên này',
      );
    });

    it('grants nothing for an unknown role code', async () => {
      await open({
        ...acme,
        membership: { memberId: ME, roles: ['SUPERUSER'], permissions: [] },
      });
      expect(backend.match(isAnyMember)).toHaveLength(0);
    });

    it('uses the viewed organization’s membership, not the active one (B1)', async () => {
      const driverHere = {
        ...globex,
        membership: aMembership(['DRIVER'], ME),
      };
      // Active: acme (OWNER, MEMBER.READ). Viewed: globex as a DRIVER.
      await open(driverHere, OTHER, [acme, driverHere]);

      expect(TestBed.inject(OrganizationContext).activeOrganization()?.id).toBe(
        'org-acme',
      );
      expect(backend.match(isAnyMember)).toHaveLength(0);
      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem thành viên này',
      );
    });

    it('never changes the active organization', async () => {
      const context = TestBed.inject(OrganizationContext);
      const selectSpy = vi.spyOn(context, 'select');
      await open(globex, OTHER, [acme, globex]);
      await answer({ ...other, organizationId: 'org-globex' });

      expect(context.activeOrganization()?.id).toBe('org-acme');
      expect(selectSpy).not.toHaveBeenCalled();
    });

    it('stays readable in a suspended or closed organization', async () => {
      await open({ ...acme, status: 'SUSPENDED' });
      await answer(other);
      expect(text('h1')).toBe('Tran Thi B');

      await harness.navigateByUrl(memberUrl(OTHER, 'org-globex'));
      await settle();
      (await profileRequest('org-globex')).flush({
        ...globex,
        status: 'CLOSED',
      });
      await settle();
      await answer({ ...other, organizationId: 'org-globex' });
      expect(text('h1')).toBe('Tran Thi B');
    });
  });

  describe('member', () => {
    it('shows every field the API sends', async () => {
      await open();
      expect(text('fp-ui-loading-state')).toContain(
        'Đang tải thông tin thành viên',
      );
      await answer(other);

      expect(fields()).toEqual({
        'Họ tên': 'Tran Thi B',
        'Mã thành viên': OTHER,
        'Mã người dùng': '0193a8c0-0000-7000-8000-0000000000a2',
        'Cập nhật lần cuối': formatMemberDate('2026-12-04T08:00:00+00:00'),
        'Trạng thái': 'Đang hoạt động',
        'Ngày tham gia': formatMemberDate('2026-12-02T08:00:00+00:00'),
      });
      expect(
        page()
          .querySelector('fp-ui-status-tag [data-status]')
          ?.getAttribute('data-status'),
      ).toBe('ACTIVE');
      expect(
        page().querySelector('.lifecycle time')?.getAttribute('datetime'),
      ).toBe('2026-12-02T08:00:00+00:00');
      expect(page().querySelector('.me-marker')).toBeNull();
      // An OWNER viewing an active, lower-ranked member: the status changes
      // of Step 5.3 (covered in organization-member-detail-page.actions.spec).
      expect(
        Array.from(page().querySelectorAll('.member-actions button'), (b) =>
          squash(b.textContent),
        ),
      ).toEqual(['Tạm ngưng', 'Xóa khỏi tổ chức']);
      // …and the role changes of Step 5.4 (organization-member-detail-page.
      // roles.spec): every grantable role it does not hold, and removing
      // either of its two roles. No other button.
      expect(
        Array.from(page().querySelectorAll('.role-add button'), (b) =>
          squash(b.textContent),
        ),
      ).toEqual(['Quản trị viên', 'Quản lý', 'Kế toán', 'Thành viên']);
      expect(
        Array.from(page().querySelectorAll('.role-remove'), (b) =>
          b.getAttribute('aria-label'),
        ),
      ).toEqual(['Gỡ vai trò Điều phối viên', 'Gỡ vai trò Tài xế']);
      expect(page().querySelectorAll('button')).toHaveLength(8);
    });

    it('shows each role as a chip, in the API’s order', async () => {
      await open();
      await answer({ ...other, roles: ['MANAGER', 'DISPATCHER', 'DRIVER'] });
      expect(chips()).toEqual(['Quản lý', 'Điều phối viên', 'Tài xế']);
      expect(page().querySelectorAll('ul.roles > li')).toHaveLength(3);
    });

    it('shows an unknown role code as it is', async () => {
      await open();
      await answer({ ...other, roles: ['FERRY_CAPTAIN', 'DRIVER'] });
      expect(chips()).toEqual(['FERRY_CAPTAIN', 'Tài xế']);
    });

    it('says when the member has no role', async () => {
      await open();
      await answer({ ...other, roles: [] });
      expect(chips()).toEqual([]);
      expect(text('.roles-card .empty')).toBe('Không có vai trò');
    });

    it.each([null, '', '   '])(
      'falls back to "Người dùng không xác định" for a full name of %j',
      async (fullName) => {
        await open();
        await answer({ ...other, fullName });

        expect(text('h1')).toBe('Người dùng không xác định');
        expect(fields()['Họ tên']).toBe('Người dùng không xác định');
        expect(page().querySelector('.member-name')?.classList).toContain(
          'empty',
        );
        expect(label(memberUrl())).toBe('Người dùng không xác định');
      },
    );

    it('shows the suspension date of a suspended member', async () => {
      await open();
      await answer({
        ...other,
        status: 'SUSPENDED',
        suspendedAt: '2026-12-05T08:00:00+00:00',
      });
      expect(fields()['Trạng thái']).toBe('Tạm ngưng');
      expect(fields()['Ngày tạm ngưng']).toBe(
        formatMemberDate('2026-12-05T08:00:00+00:00'),
      );
      expect(fields()['Ngày rời tổ chức']).toBeUndefined();
    });

    it('shows the leaving date of a removed member', async () => {
      await open();
      await answer({
        ...other,
        status: 'REMOVED',
        leftAt: '2026-12-06T08:00:00+00:00',
      });
      expect(fields()['Trạng thái']).toBe('Đã rời tổ chức');
      expect(fields()['Ngày rời tổ chức']).toBe(
        formatMemberDate('2026-12-06T08:00:00+00:00'),
      );
      expect(fields()['Ngày tạm ngưng']).toBeUndefined();
    });

    it.each([
      ['SUSPENDED', 'Ngày tạm ngưng'],
      ['REMOVED', 'Ngày rời tổ chức'],
    ] as const)(
      'never invents a date: %s without one says "Chưa có thông tin"',
      async (status, field) => {
        await open();
        await answer({ ...other, status, suspendedAt: null, leftAt: null });
        expect(fields()[field]).toBe(NO_INFO);
        expect(page().querySelectorAll('.lifecycle time')).toHaveLength(1);
      },
    );

    it('shows only the joined date for an active member', async () => {
      await open();
      await answer(other);
      expect(Object.keys(fields())).not.toContain('Ngày tạm ngưng');
      expect(Object.keys(fields())).not.toContain('Ngày rời tổ chức');
    });

    it('names the organization and the member in the breadcrumb', async () => {
      await open();
      expect(label('/organizations/org-acme')).toBe('Acme Logistics');
      expect(label(memberUrl())).toBeUndefined(); // Static text while loading.
      await answer(other);
      expect(label(memberUrl())).toBe('Tran Thi B');
    });
  });

  describe('errors', () => {
    it('resends once with a renewed token after a 401, as the same user', async () => {
      await open();
      (await memberRequest()).flush(null, {
        status: 401,
        statusText: 'Unauthorized',
      });
      await respondTo('/api/auth/refresh-token', someTokens(aUser()));
      await answer(other);
      expect(text('h1')).toBe('Tran Thi B');
    });

    it('goes to sign-in when the session has ended (401)', async () => {
      await open();
      (await memberRequest()).flush(null, {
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

    it('after a 403, shows no permission and reads the profile again, without asking again', async () => {
      await open();
      problem(await memberRequest(), 403, { errorCode: E.Forbidden });
      await settle();
      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem thành viên này',
      );

      (await profileRequest()).flush(acmeAsDriver);
      await settle();
      expect(tabs()).toEqual(['Hồ sơ']);
      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem thành viên này',
      );
      expect(backend.match(isAnyMember)).toHaveLength(0);
    });

    it('does not loop when the refreshed profile still grants MEMBER.READ', async () => {
      await open();
      problem(await memberRequest(), 403, { errorCode: E.Forbidden });
      await settle();
      (await profileRequest()).flush(acme);
      await settle();
      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem thành viên này',
      );
      expect(backend.match(isAnyMember)).toHaveLength(0);
    });

    it('says the member is not in this organization (404 OrganizationMember.NotFound)', async () => {
      await open();
      problem(await memberRequest(), 404, { errorCode: E.MemberNotFound });
      await settle();

      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy thành viên');
      expect(text('fp-ui-empty-state')).toContain('trong tổ chức này');
      expect(tabs()).toEqual(['Hồ sơ', 'Thành viên', 'Lời mời']); // An OWNER.
      expect(label(memberUrl())).toBeUndefined();
      expect(buttonNamed('Thử lại')).toBeUndefined();
    });

    it('treats a bare 404 (e.g. an id that is not a GUID) as no such member', async () => {
      await open(acme, 'not-a-guid');
      (await memberRequest('not-a-guid')).flush(null, {
        status: 404,
        statusText: 'Not Found',
      });
      await settle();
      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy thành viên');
    });

    it('shows the organization as not found after 404 Organization.NotFound, and asks nothing more', async () => {
      await open();
      problem(await memberRequest(), 404, { errorCode: E.NotFound });
      await settle();

      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
      expect(page().querySelector('fp-organization-tabs')).toBeNull();
      expect(label('/organizations/org-acme')).toBeUndefined();
      await harness.navigateByUrl(memberUrl(THIRD));
      await settle();
      expect(backend.match(isAnyMember)).toHaveLength(0);
    });

    it('shows a 400 problem without offering a retry', async () => {
      await open();
      problem(await memberRequest(), 400, {
        errors: { memberId: ['The value is not valid.'] },
      });
      await settle();

      expect(text('fp-ui-error-state')).toContain(
        'Không tải được thông tin thành viên',
      );
      expect(text('fp-ui-error-state')).not.toContain('Server text.');
      expect(text('fp-ui-error-state')).not.toContain('not valid');
      expect(buttonNamed('Thử lại')).toBeUndefined();
    });

    it('offers one retry with the trace id after a server error', async () => {
      await open();
      problem(await memberRequest(), 503, { traceId: 'trace-503' });
      await settle();

      expect(text('fp-ui-error-state')).toContain('trace-503');
      expect(label(memberUrl())).toBeUndefined();
      const retry = buttonNamed('Thử lại');
      retry?.click();
      retry?.click(); // A second click while loading sends nothing more.
      await settle();
      await answer(other); // Exactly one request (next() checks).
      expect(text('h1')).toBe('Tran Thi B');
    });

    it('offers a retry after a network failure, without retrying by itself', async () => {
      await open();
      (await memberRequest()).error(new ProgressEvent('error'), {
        status: 0,
        statusText: '',
      });
      await settle();

      expect(buttonNamed('Thử lại')).toBeDefined();
      expect(backend.match(isAnyMember)).toHaveLength(0);
      buttonNamed('Thử lại')?.click();
      await settle();
      await answer(other);
    });

    it('asks for no member when the organization is not found', async () => {
      TestBed.inject(OrganizationContext);
      await signInForTest(aUser());
      await respondWithOrganizations([acme]);
      await harness.navigateByUrl(memberUrl(OTHER, 'org-x'));
      await settle();
      problem(await profileRequest('org-x'), 404, { errorCode: E.NotFound });
      await settle();

      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
      expect(backend.match(isAnyMember)).toHaveLength(0);
    });

    it('offers a retry when the profile cannot be loaded', async () => {
      TestBed.inject(OrganizationContext);
      await signInForTest(aUser());
      await respondWithOrganizations([acme]);
      await harness.navigateByUrl(memberUrl());
      await settle();
      problem(await profileRequest(), 500, { traceId: 'trace-500' });
      await settle();

      expect(text('fp-ui-error-state')).toContain('trace-500');
      expect(backend.match(isAnyMember)).toHaveLength(0);
      buttonNamed('Thử lại')?.click();
      await settle();
      (await profileRequest()).flush(acme);
      await settle();
      await answer(other);
    });
  });

  describe('stale requests, member, organization and user changes', () => {
    it('cancels the previous member’s request and never shows its answer', async () => {
      await open();
      const pending = await memberRequest();

      await harness.navigateByUrl(memberUrl(THIRD));
      await settle();

      expect(pending.cancelled).toBe(true);
      expect(backend.match(isProfile('org-acme'))).toHaveLength(0); // Same organization.
      await answer(third);
      expect(text('h1')).toBe('Le Van C');
    });

    it('clears the previous member at once when another is opened', async () => {
      await open();
      await answer(other);

      await harness.navigateByUrl(memberUrl(THIRD));
      await settle();

      expect(page().querySelector('.sections')).toBeNull();
      expect(text('h1')).toBe('Chi tiết thành viên');
      expect(page().textContent).not.toContain('Tran Thi B');
      expect(label(memberUrl())).toBeUndefined();
      expect(label(memberUrl(THIRD))).toBeUndefined();
      await answer(third);
      expect(label(memberUrl(THIRD))).toBe('Le Van C');
    });

    it('cancels the member request when the organization changes', async () => {
      await open();
      const pending = await memberRequest();

      await harness.navigateByUrl(memberUrl(OTHER, 'org-globex'));
      await settle();

      expect(pending.cancelled).toBe(true);
      expect(backend.match(isAnyMember)).toHaveLength(0); // Not before the profile.
      (await profileRequest('org-globex')).flush(globex);
      await settle();
      await answer({ ...other, organizationId: 'org-globex' });
    });

    it('cancels the previous organization’s profile request, so it cannot replace the new one', async () => {
      TestBed.inject(OrganizationContext);
      await signInForTest(aUser());
      await respondWithOrganizations([acme, globex]);
      await harness.navigateByUrl(memberUrl());
      await settle();
      const acmeProfile = await profileRequest();

      await harness.navigateByUrl(memberUrl(OTHER, 'org-globex'));
      await settle();

      expect(acmeProfile.cancelled).toBe(true);
      (await profileRequest('org-globex')).flush(globex);
      await settle();
      await answer({ ...other, organizationId: 'org-globex' });
      expect(label('/organizations/org-globex')).toBe('Globex Freight');
    });

    it('clears the member at once when the organization changes', async () => {
      await open();
      await answer(other);

      await harness.navigateByUrl(memberUrl(OTHER, 'org-globex'));
      await settle();

      expect(page().querySelector('.sections, fp-organization-tabs')).toBe(
        null,
      );
      expect(page().textContent).not.toContain('Tran Thi B');
      expect(label('/organizations/org-acme')).toBeUndefined();
      (await profileRequest('org-globex')).flush(globex);
      await settle();
      expect(page().querySelector('.sections')).toBeNull();
      await answer({
        ...other,
        organizationId: 'org-globex',
        fullName: 'Globex person',
      });
      expect(text('h1')).toBe('Globex person');
    });

    it('clears the member at once on sign-out and cancels its request', async () => {
      await open();
      await answer(other);
      await harness.navigateByUrl(memberUrl(THIRD));
      await settle();
      const pending = await memberRequest(THIRD);

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      expect(pending.cancelled).toBe(true);
      expect(page().querySelector('.sections, fp-ui-loading-state')).toBe(null);
      expect(page().textContent).not.toContain('Acme');
      expect(label('/organizations/org-acme')).toBeUndefined();
      expect(label(memberUrl(THIRD))).toBeUndefined();
      await respondToLogout();
      await signedOut;
      expect(backend.match(isAnyMember)).toHaveLength(0);
    });

    it('drops the previous user’s request and loads again for the new user', async () => {
      await open();
      const pending = await memberRequest();

      await signInForTest(aUser({ id: OTHER_USER }));
      await respondWithOrganizations([acme]);
      await settle();

      expect(pending.cancelled).toBe(true);
      expect(page().querySelector('.sections')).toBeNull();
      // The new user is a DRIVER here: someone else's membership is refused.
      (await profileRequest()).flush({
        ...acme,
        membership: aMembership(['DRIVER'], THIRD),
      });
      await settle();
      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem thành viên này',
      );
      expect(backend.match(isAnyMember)).toHaveLength(0);
    });

    it('never shows the previous user’s member while the new user’s load', async () => {
      await open();
      await answer(other);

      await signInForTest(aUser({ id: OTHER_USER }));
      await respondWithOrganizations([acme]);
      await settle();
      expect(page().querySelector('.sections')).toBeNull();
      expect(label(memberUrl())).toBeUndefined();

      (await profileRequest()).flush({
        ...acme,
        membership: aMembership(['MANAGER'], THIRD),
      });
      await settle();
      expect(page().querySelector('.sections')).toBeNull();
      await answer({ ...other, fullName: 'Seen by the new user' });
      expect(text('h1')).toBe('Seen by the new user');
    });

    it('cancels its requests and removes its breadcrumb labels when the page goes away', async () => {
      await open();
      await answer(other);
      await harness.navigateByUrl(memberUrl(THIRD));
      await settle();
      const pending = await memberRequest(THIRD);

      await harness.navigateByUrl('/organizations/org-acme/members');
      await settle();

      expect(el()).toBeNull();
      expect(pending.cancelled).toBe(true);
      expect(label('/organizations/org-acme')).toBeUndefined();
      expect(label(memberUrl())).toBeUndefined();
    });

    it('cancels the post-403 profile refresh when the page goes away', async () => {
      await open();
      problem(await memberRequest(), 403, { errorCode: E.Forbidden });
      await settle();
      const refresh = await profileRequest();

      await harness.navigateByUrl('/organizations/org-acme');
      await settle();

      expect(el()).toBeNull();
      expect(refresh.cancelled).toBe(true);
    });

    it('ignores a 403 refresh that answers after the organization changed', async () => {
      await open();
      problem(await memberRequest(), 403, { errorCode: E.Forbidden });
      await settle();
      const refresh = await profileRequest();
      await harness.navigateByUrl(memberUrl(OTHER, 'org-globex'));
      await settle();
      (await profileRequest('org-globex')).flush(globex);
      await settle();
      await answer({ ...other, organizationId: 'org-globex' });

      refresh.flush(acmeAsDriver);
      await settle();
      expect(text('h1')).toBe('Tran Thi B');
      expect(label('/organizations/org-globex')).toBe('Globex Freight');
    });
  });
});
