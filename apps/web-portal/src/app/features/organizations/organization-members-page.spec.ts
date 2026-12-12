import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { convertToParamMap, provideRouter, Router } from '@angular/router';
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
  aPage,
  aUser,
  someTokens,
} from '@freight-platform/models/testing';
import { BreadcrumbLabels } from '@freight-platform/ui';
import {
  formatJoinedDate,
  OrganizationMembersPage,
  parseMemberFilter,
} from './organization-members-page';

const ME = '0193a8c0-0000-7000-8000-0000000000d1';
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
const OTHER_USER = '0193a8c0-0000-7000-8000-0000000000a7';

const owner = aMember({
  id: ME,
  organizationId: 'org-acme',
  fullName: 'Nguyen Van A',
  roles: ['OWNER'],
  joinedAt: '2026-12-01T08:00:00+00:00',
});
const driver = aMember({
  id: 'm-driver',
  organizationId: 'org-acme',
  fullName: 'Tran Thi B',
  roles: ['DISPATCHER', 'DRIVER'],
  status: 'SUSPENDED',
  suspendedAt: '2026-12-05T08:00:00+00:00',
  joinedAt: '2026-12-02T08:00:00+00:00',
});

const isMembers = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' &&
  request.url === `/api/organizations/${id}/members`;
const isProfile = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/organizations/${id}`;

@Component({ template: 'profile' })
class ProfileStub {}

describe('OrganizationMembersPage', () => {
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
            children: [
              { path: '', component: ProfileStub },
              { path: 'members', component: OrganizationMembersPage },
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
    document.querySelector('fp-organization-members-page') as HTMLElement;
  const squash = (value: string | null | undefined) =>
    value?.replace(/\s+/g, ' ').trim();
  const text = (selector: string) =>
    squash(el()?.querySelector(selector)?.textContent);
  /** Cell texts; a cell of chips gives its chips, comma-separated. */
  const cells = () =>
    Array.from(el().querySelectorAll('tbody tr'), (row) =>
      Array.from(row.querySelectorAll('td'), (cell) => {
        const chips = Array.from(cell.querySelectorAll('.role'), (chip) =>
          squash(chip.textContent),
        );
        return chips.length ? chips.join(', ') : squash(cell.textContent);
      }),
    );
  const select = (id: string) =>
    el().querySelector<HTMLSelectElement>(`#${id}`);
  const tabs = () =>
    Array.from(el().querySelectorAll('fp-organization-tabs a'), (a) =>
      squash(a.textContent),
    );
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
  const membersRequest = (id = 'org-acme') =>
    next(isMembers(id), `GET /api/organizations/${id}/members`);
  const profileRequest = (id = 'org-acme') =>
    next(isProfile(id), `GET /api/organizations/${id}`);
  /** The query sent, as a plain object. */
  const paramsOf = (request: TestRequest) =>
    Object.fromEntries(
      request.request.params
        .keys()
        .map((key) => [key, request.request.params.get(key)]),
    );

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

  /** Signs in, opens the members page and answers the profile request. */
  async function open(
    organization: Organization = acme,
    query = '',
    memberships = [acme, globex],
  ) {
    TestBed.inject(OrganizationContext); // In the app the header creates it.
    await signInForTest(aUser());
    await respondWithOrganizations(memberships);
    await harness.navigateByUrl(
      `/organizations/${organization.id}/members${query}`,
    );
    await settle();
    (await profileRequest(organization.id)).flush(organization);
    await settle();
  }

  async function answer(
    members: readonly OrganizationMember[],
    page = 1,
    totalCount = members.length,
    id = 'org-acme',
  ) {
    const request = await membersRequest(id);
    request.flush(aPage(members, page, 20, totalCount));
    await settle();
    return request;
  }

  async function choose(id: string, value: string) {
    const control = select(id);
    if (!control) {
      throw new Error(`No select ${id}.`);
    }
    control.value = value;
    control.dispatchEvent(new Event('change'));
    await settle();
  }

  describe('who may see the members', () => {
    it.each(['OWNER', 'ADMIN', 'MANAGER', 'DISPATCHER'])(
      'lists them for a %s (MEMBER.READ)',
      async (role) => {
        await open({ ...acme, membership: aMembership([role]) });
        await answer([owner]);

        // Step 5.5: the invitations tab for those holding its permissions.
        expect(tabs()).toEqual(
          role === 'DISPATCHER'
            ? ['Hồ sơ', 'Thành viên']
            : ['Hồ sơ', 'Thành viên', 'Lời mời'],
        );
        expect(el().querySelector('table')).not.toBeNull();
      },
    );

    it.each(['ACCOUNTANT', 'DRIVER', 'MEMBER'])(
      'never asks the API for a %s (no MEMBER.READ)',
      async (role) => {
        await open({ ...acme, membership: aMembership([role]) });

        expect(tabs()).toEqual(['Hồ sơ']);
        expect(text('fp-ui-empty-state h2')).toBe(
          'Bạn không có quyền xem thành viên',
        );
        expect(el().querySelector('table, .toolbar')).toBeNull();
        expect(backend.match(isMembers('org-acme'))).toHaveLength(0);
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
      expect(backend.match(isMembers('org-acme'))).toHaveLength(0);
      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem thành viên',
      );
    });

    it('uses the viewed organization’s membership, not the active one (B1)', async () => {
      const driverHere = { ...globex, membership: aMembership(['DRIVER']) };
      // Active: acme (OWNER). Viewed: globex as a DRIVER.
      await open(driverHere, '', [acme, driverHere]);
      expect(TestBed.inject(OrganizationContext).activeOrganization()?.id).toBe(
        'org-acme',
      );
      expect(backend.match(isMembers('org-globex'))).toHaveLength(0);
    });

    it('never changes the active organization', async () => {
      const context = TestBed.inject(OrganizationContext);
      const selectSpy = vi.spyOn(context, 'select');
      await open(globex, '', [acme, globex]);
      await answer([owner], 1, 1, 'org-globex');

      expect(context.activeOrganization()?.id).toBe('org-acme');
      expect(selectSpy).not.toHaveBeenCalled();
    });
  });

  describe('list', () => {
    it('shows name, role chips, status and joined date, in the API’s order', async () => {
      await open();
      expect(text('fp-ui-loading-state')).toContain(
        'Đang tải danh sách thành viên',
      );
      await answer([owner, driver]);

      expect(text('h1')).toBe('Acme Logistics');
      expect(cells()).toEqual([
        [
          'Nguyen Van A Bạn',
          'Chủ sở hữu',
          'Đang hoạt động',
          formatJoinedDate('2026-12-01T08:00:00+00:00'),
        ],
        [
          'Tran Thi B',
          'Điều phối viên, Tài xế',
          'Tạm ngưng',
          formatJoinedDate('2026-12-02T08:00:00+00:00'),
        ],
      ]);
      const chips = Array.from(
        el().querySelectorAll('tbody tr:nth-child(2) .role'),
        (chip) => squash(chip.textContent),
      );
      expect(chips).toEqual(['Điều phối viên', 'Tài xế']);
      expect(
        el()
          .querySelector('tbody tr:nth-child(2) fp-ui-status-tag [data-status]')
          ?.getAttribute('data-status'),
      ).toBe('SUSPENDED');
      expect(text('.summary')).toBe('2 thành viên');
      expect(label('/organizations/org-acme')).toBe('Acme Logistics');
    });

    it.each([null, '', '   '])(
      'shows "Người dùng không xác định" for a full name of %j',
      async (fullName) => {
        await open();
        await answer([{ ...driver, fullName }]);
        expect(text('tbody .member-name')).toBe('Người dùng không xác định');
        expect(el().querySelector('tbody .member-name')?.classList).toContain(
          'unknown',
        );
      },
    );

    it('links each member to their page in this organization', async () => {
      await open();
      await answer([owner, driver]);
      const links = Array.from(
        el().querySelectorAll<HTMLAnchorElement>('tbody a.member-link'),
        (a) => [squash(a.textContent), a.getAttribute('href')],
      );
      expect(links).toEqual([
        ['Nguyen Van A', `/organizations/org-acme/members/${ME}`],
        ['Tran Thi B', '/organizations/org-acme/members/m-driver'],
      ]);
    });

    it('shows roles and statuses the app has no label for as they are', async () => {
      await open();
      await answer([
        { ...driver, roles: ['FERRY_CAPTAIN'], status: 'ARCHIVED' as never },
      ]);
      expect(cells()[0][1]).toBe('FERRY_CAPTAIN');
      expect(cells()[0][2]).toBe('ARCHIVED');
    });

    it('formats the joined date in Vietnamese and keeps an unreadable one', () => {
      expect(formatJoinedDate('2026-12-01T08:00:00+00:00')).toBe(
        new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium' }).format(
          new Date('2026-12-01T08:00:00Z'),
        ),
      );
      expect(formatJoinedDate('soon')).toBe('soon');
    });

    it('explains an empty list of current members', async () => {
      await open();
      await answer([]);
      expect(text('fp-ui-empty-state h2')).toBe('Chưa có thành viên nào');
    });
  });

  describe('filters', () => {
    it('asks for current members by default: no status or role sent', async () => {
      await open();
      const request = await answer([owner]);

      expect(paramsOf(request)).toEqual({ page: '1', pageSize: '20' });
      expect(select('fp-member-status')?.value).toBe('');
      expect(squash(select('fp-member-status')?.selectedOptions[0].text)).toBe(
        'Hiện tại',
      );
      expect(squash(select('fp-member-role')?.selectedOptions[0].text)).toBe(
        'Tất cả vai trò',
      );
    });

    it.each(['ACTIVE', 'SUSPENDED', 'REMOVED'])(
      'sends status=%s and keeps it in the URL',
      async (status) => {
        await open();
        await answer([owner]);
        await choose('fp-member-status', status);

        const request = await membersRequest();
        expect(paramsOf(request)).toEqual({
          status,
          page: '1',
          pageSize: '20',
        });
        request.flush(aPage([], 1, 20, 0));
        await settle();
        expect(router.url).toBe(
          `/organizations/org-acme/members?status=${status}`,
        );
      },
    );

    it('sends the role filter', async () => {
      await open();
      await answer([owner]);
      await choose('fp-member-role', 'DRIVER');

      const request = await membersRequest();
      expect(paramsOf(request)).toEqual({
        role: 'DRIVER',
        page: '1',
        pageSize: '20',
      });
      request.flush(aPage([driver], 1, 20, 1));
      await settle();
    });

    it('offers every default role, highest rank first', async () => {
      await open();
      await answer([owner]);
      expect(
        Array.from(select('fp-member-role')?.options ?? [], (o) => o.value),
      ).toEqual([
        '',
        'OWNER',
        'ADMIN',
        'MANAGER',
        'DISPATCHER',
        'ACCOUNTANT',
        'DRIVER',
        'MEMBER',
      ]);
    });

    it('goes back to page 1 when a filter changes', async () => {
      await open(acme, '?page=3');
      const first = await membersRequest();
      expect(paramsOf(first)['page']).toBe('3');
      first.flush(aPage([owner], 3, 20, 60));
      await settle();

      await choose('fp-member-status', 'SUSPENDED');
      const request = await membersRequest();
      expect(paramsOf(request)).toEqual({
        status: 'SUSPENDED',
        page: '1',
        pageSize: '20',
      });
      request.flush(aPage([driver], 1, 20, 1));
      await settle();
      expect(router.url).toBe(
        '/organizations/org-acme/members?status=SUSPENDED',
      );
    });

    it('reads the filters from the URL leniently', () => {
      const parse = (query: Record<string, string>) =>
        parseMemberFilter(convertToParamMap(query));
      expect(parse({ status: ' removed ', role: 'driver', page: '2' })).toEqual(
        {
          status: 'REMOVED',
          role: 'DRIVER',
          page: 2,
        },
      );
      expect(parse({ status: 'GONE', role: 'PILOT', page: '0' })).toEqual({
        status: null,
        role: null,
        page: 1,
      });
      expect(parse({ page: '100001' }).page).toBe(1);
      expect(parse({ page: '1.5' }).page).toBe(1);
    });

    it('never sends a filter value from the URL the API would refuse', async () => {
      await open(acme, '?status=GONE&role=PILOT');
      const request = await answer([owner]);
      expect(paramsOf(request)).toEqual({ page: '1', pageSize: '20' });
    });

    it('offers to clear filters that match nobody', async () => {
      await open(acme, '?role=MEMBER');
      await answer([]);

      expect(text('fp-ui-empty-state h2')).toBe('Không có thành viên phù hợp');
      buttonNamed('Xóa bộ lọc')?.click();
      await settle();
      const request = await membersRequest();
      expect(paramsOf(request)).toEqual({ page: '1', pageSize: '20' });
      request.flush(aPage([owner], 1, 20, 1));
      await settle();
      expect(router.url).toBe('/organizations/org-acme/members');
    });
  });

  describe('pagination', () => {
    it('pages on the server with the API’s totals, keeping the filters', async () => {
      await open(acme, '?role=DRIVER');
      await answer([driver], 1, 45);

      expect(text('.page-info')).toBe('Trang 1 / 3');
      expect(buttonNamed('Trang trước')?.getAttribute('aria-disabled')).toBe(
        'true',
      );
      buttonNamed('Trang sau')?.click();
      await settle();

      const request = await membersRequest();
      expect(paramsOf(request)).toEqual({
        role: 'DRIVER',
        page: '2',
        pageSize: '20',
      });
      // The previous page stays on screen, marked busy, while loading.
      expect(el().querySelector('.results')?.getAttribute('aria-busy')).toBe(
        'true',
      );
      expect(el().querySelector('table')).not.toBeNull();
      buttonNamed('Trang sau')?.click(); // Ignored while busy.
      request.flush(aPage([driver], 2, 20, 45));
      await settle();
      expect(text('.page-info')).toBe('Trang 2 / 3');
      expect(router.url).toBe(
        '/organizations/org-acme/members?role=DRIVER&page=2',
      );
    });

    it('shows no pager for a single page', async () => {
      await open();
      await answer([owner]);
      expect(el().querySelector('.pager')).toBeNull();
    });

    it('offers the first page when the page asked for is past the last', async () => {
      await open(acme, '?page=9');
      await answer([], 9, 3);

      expect(text('fp-ui-empty-state h2')).toBe(
        'Trang này không có thành viên nào',
      );
      buttonNamed('Về trang đầu')?.click();
      await settle();
      (await membersRequest()).flush(aPage([owner], 1, 20, 3));
      await settle();
      expect(router.url).toBe('/organizations/org-acme/members');
    });
  });

  describe('errors', () => {
    it('offers a retry with the trace id after a server error', async () => {
      await open();
      problem(await membersRequest(), 503, { traceId: 'trace-503' });
      await settle();

      expect(text('fp-ui-error-state')).toContain('trace-503');
      expect(text('fp-ui-error-state')).not.toContain('Server text');
      buttonNamed('Thử lại')?.click();
      await settle();
      await answer([owner]);
      expect(el().querySelector('table')).not.toBeNull();
    });

    it('offers a retry after a network failure, without retrying by itself', async () => {
      await open();
      (await membersRequest()).error(new ProgressEvent('error'));
      await settle();

      expect(buttonNamed('Thử lại')).toBeDefined();
      expect(backend.match(isMembers('org-acme'))).toHaveLength(0);
    });

    it.each([
      [E.MemberStatusInvalid, 'Bộ lọc trạng thái thành viên không hợp lệ.'],
      [E.RoleUnknown, 'Vai trò không tồn tại.'],
      [E.PagingInvalid, 'Tham số phân trang không hợp lệ.'],
    ])(
      'shows the message of a 400 %s, without a retry',
      async (errorCode, message) => {
        await open(acme, '?role=DRIVER');
        problem(await membersRequest(), 400, { errorCode });
        await settle();

        expect(text('fp-ui-error-state')).toContain(message);
        expect(buttonNamed('Thử lại')).toBeUndefined();
        expect(buttonNamed('Xóa bộ lọc')).toBeDefined();
      },
    );

    it('after a 403, reads the profile again and shows no permission, without asking again', async () => {
      await open();
      problem(await membersRequest(), 403, { errorCode: E.Forbidden });
      await settle();

      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem thành viên',
      );
      // The membership changed: the refreshed profile hides the tab.
      (await profileRequest()).flush({
        ...acme,
        membership: aMembership(['DRIVER'], ME),
      });
      await settle();
      expect(tabs()).toEqual(['Hồ sơ']);
      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem thành viên',
      );
      // verify() in afterEach: no further members request.
    });

    it('does not loop when the refreshed profile still grants MEMBER.READ', async () => {
      await open();
      problem(await membersRequest(), 403, { errorCode: E.Forbidden });
      await settle();
      (await profileRequest()).flush(acme);
      await settle();

      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem thành viên',
      );
      expect(backend.match(isMembers('org-acme'))).toHaveLength(0);
    });

    it('shows the not-found state after a 404 and asks for nothing more', async () => {
      await open();
      await answer([owner]);
      await choose('fp-member-status', 'REMOVED');
      problem(await membersRequest(), 404, { errorCode: E.NotFound });
      await settle();

      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
      expect(el().querySelector('table, fp-organization-tabs')).toBeNull();
      expect(label('/organizations/org-acme')).toBeUndefined();
      // Even a URL change (e.g. Back) sends nothing for it now.
      await harness.navigateByUrl('/organizations/org-acme/members');
      await settle();
      expect(backend.match(isMembers('org-acme'))).toHaveLength(0);
    });

    it('shows one message when the profile is not found, without a members request', async () => {
      TestBed.inject(OrganizationContext);
      await signInForTest(aUser());
      await respondWithOrganizations([acme]);
      await harness.navigateByUrl('/organizations/org-x/members');
      await settle();
      problem(await profileRequest('org-x'), 404, { errorCode: E.NotFound });
      await settle();

      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
      expect(backend.match(isMembers('org-x'))).toHaveLength(0);
    });

    it('offers a retry when the profile cannot be loaded', async () => {
      TestBed.inject(OrganizationContext);
      await signInForTest(aUser());
      await respondWithOrganizations([acme]);
      await harness.navigateByUrl('/organizations/org-acme/members');
      await settle();
      problem(await profileRequest(), 500, { traceId: 'trace-500' });
      await settle();

      expect(text('fp-ui-error-state')).toContain('trace-500');
      buttonNamed('Thử lại')?.click();
      await settle();
      (await profileRequest()).flush(acme);
      await settle();
      await answer([owner]);
      expect(el().querySelector('table')).not.toBeNull();
    });

    it('resends once with a renewed token after a 401, as the same user', async () => {
      await open();
      (await membersRequest()).flush(null, {
        status: 401,
        statusText: 'Unauthorized',
      });
      await respondTo('/api/auth/refresh-token', someTokens(aUser()));
      await answer([owner]);
      expect(el().querySelector('table')).not.toBeNull();
    });

    it('goes to sign-in when the session has ended (401)', async () => {
      await open();
      (await membersRequest()).flush(null, {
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
  });

  describe('stale requests, organization and user changes', () => {
    it('cancels the previous request when a filter changes', async () => {
      await open();
      const first = await membersRequest();
      await choose('fp-member-role', 'DRIVER');

      expect(first.cancelled).toBe(true);
      await answer([driver]);
      expect(cells().map((row) => row[0])).toEqual(['Tran Thi B']);
    });

    it('clears the list at once and cancels requests when the organization changes', async () => {
      await open();
      await answer([owner, driver]);
      await harness.navigateByUrl('/organizations/org-globex/members');
      await settle();

      expect(el().querySelector('table')).toBeNull();
      expect(text('h1')).toBe('Thành viên tổ chức');
      (await profileRequest('org-globex')).flush(globex);
      await settle();
      // No previous organization's rows while the new list loads.
      expect(el().querySelector('table')).toBeNull();
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      await answer([], 1, 0, 'org-globex');
      expect(el().textContent).not.toContain('Nguyen Van A');
    });

    it('cancels a members request still in flight when the organization changes', async () => {
      await open();
      const pending = await membersRequest();
      await harness.navigateByUrl('/organizations/org-globex/members');
      await settle();

      expect(pending.cancelled).toBe(true);
      (await profileRequest('org-globex')).flush(globex);
      await settle();
      await answer([], 1, 0, 'org-globex');
    });

    it('cancels the previous organization’s profile request, so it cannot replace the new one', async () => {
      TestBed.inject(OrganizationContext);
      await signInForTest(aUser());
      await respondWithOrganizations([acme, globex]);
      await harness.navigateByUrl('/organizations/org-acme/members');
      await settle();
      const acmeProfile = await profileRequest();

      await harness.navigateByUrl('/organizations/org-globex/members');
      await settle();

      expect(acmeProfile.cancelled).toBe(true);
      expect(backend.match(isMembers('org-acme'))).toHaveLength(0);
      (await profileRequest('org-globex')).flush(globex);
      await settle();
      await answer([driver], 1, 1, 'org-globex');
      expect(text('h1')).toBe('Globex Freight');
      expect(cells().map((row) => row[0])).toEqual(['Tran Thi B']);
    });

    it('never shows an organization’s old rows when coming back to it', async () => {
      await open();
      await answer([owner, driver]);
      await harness.navigateByUrl('/organizations/org-globex/members');
      await settle();
      (await profileRequest('org-globex')).flush(globex);
      await settle();
      const globexMembers = await membersRequest('org-globex');

      await harness.navigateByUrl('/organizations/org-acme/members');
      await settle();
      expect(globexMembers.cancelled).toBe(true);
      (await profileRequest()).flush(acme);
      await settle();

      // Acme's earlier result is not reused while its list loads again.
      expect(el().querySelector('table')).toBeNull();
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      await answer([driver]);
      expect(cells().map((row) => row[0])).toEqual(['Tran Thi B']);
    });

    it('cancels the post-403 profile refresh when the page goes away', async () => {
      await open();
      problem(await membersRequest(), 403, { errorCode: E.Forbidden });
      await settle();
      const refresh = await profileRequest();

      await harness.navigateByUrl('/organizations/org-acme');
      await settle();

      expect(el()).toBeNull();
      expect(refresh.cancelled).toBe(true);
    });

    it('ignores a 403 refresh that answers after the organization changed', async () => {
      await open();
      problem(await membersRequest(), 403, { errorCode: E.Forbidden });
      await settle();
      const refresh = await profileRequest();
      await harness.navigateByUrl('/organizations/org-globex/members');
      await settle();
      (await profileRequest('org-globex')).flush(globex);
      await settle();
      await answer([owner], 1, 1, 'org-globex');

      refresh.flush({ ...acme, membership: aMembership(['DRIVER']) });
      await settle();
      expect(text('h1')).toBe('Globex Freight');
      expect(el().querySelector('table')).not.toBeNull();
    });

    it('clears the members at once on sign-out', async () => {
      await open();
      await answer([owner, driver]);

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      expect(el().querySelector('table')).toBeNull();
      expect(el().textContent).not.toContain('Nguyen Van A');
      expect(label('/organizations/org-acme')).toBeUndefined();
      await respondToLogout();
      await signedOut;
    });

    it('cancels a members request still in flight on sign-out', async () => {
      await open();
      const pending = await membersRequest();

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      expect(pending.cancelled).toBe(true);
      expect(el().querySelector('table, fp-ui-loading-state')).toBeNull();
      expect(el().textContent).not.toContain('Acme');
      await respondToLogout();
      await signedOut;
      expect(backend.match(isMembers('org-acme'))).toHaveLength(0);
    });

    it('drops the previous user’s request and reloads for the new user', async () => {
      await open();
      const pending = await membersRequest();

      await signInForTest(aUser({ id: OTHER_USER }));
      await respondWithOrganizations([globex]);
      await settle();

      expect(pending.cancelled).toBe(true);
      expect(el().querySelector('table')).toBeNull();
      problem(await profileRequest(), 404, { errorCode: E.NotFound });
      await settle();
      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
    });

    it('never shows the previous user’s members while the new user’s load', async () => {
      await open();
      await answer([owner, driver]);

      await signInForTest(aUser({ id: OTHER_USER }));
      await respondWithOrganizations([acme]);
      await settle();
      expect(el().querySelector('table')).toBeNull();

      (await profileRequest()).flush({
        ...acme,
        membership: aMembership(['MANAGER']),
      });
      await settle();
      expect(el().querySelector('table')).toBeNull();
      await answer([driver]);
      expect(cells().map((row) => row[0])).toEqual(['Tran Thi B']);
    });
  });
});
