import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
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
import { formatMemberDate } from './organization-labels';
import { OrganizationMemberDetailPage } from './organization-member-detail-page';

const ME = '0193a8c0-0000-7000-8000-0000000000d1';
const OTHER = '0193a8c0-0000-7000-8000-0000000000d2';
const THIRD = '0193a8c0-0000-7000-8000-0000000000d3';
const OTHER_USER = '0193a8c0-0000-7000-8000-0000000000a7';
const LATER = '2026-12-10T08:00:00+00:00';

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
const driver = aMember({
  id: OTHER,
  organizationId: 'org-acme',
  fullName: 'Tran Thi B',
  roles: ['DRIVER'],
  joinedAt: '2026-12-02T08:00:00+00:00',
  updatedAt: '2026-12-02T08:00:00+00:00',
});
const third = aMember({
  id: THIRD,
  organizationId: 'org-acme',
  fullName: 'Le Van C',
  roles: ['MEMBER'],
});
const suspended: OrganizationMember = {
  ...driver,
  status: 'SUSPENDED',
  suspendedAt: '2026-12-05T08:00:00+00:00',
  updatedAt: '2026-12-05T08:00:00+00:00',
};

const memberPath = (memberId = OTHER, organizationId = 'org-acme') =>
  `/api/organizations/${organizationId}/members/${memberId}`;
const isGet = (url: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === url;
const isRoles = (organizationId = 'org-acme') =>
  isGet(`/api/organizations/${organizationId}/roles`);
const isChange = (request: HttpRequest<unknown>) =>
  (request.method === 'POST' &&
    /\/members\/[^/]+\/(suspend|reactivate)$/.test(request.url)) ||
  (request.method === 'DELETE' && /\/members\/[^/]+$/.test(request.url));

@Component({ template: 'elsewhere' })
class Stub {}

describe('OrganizationMemberDetailPage: member status changes', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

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
              { path: '', component: Stub },
              {
                path: 'members',
                children: [
                  { path: '', component: Stub },
                  {
                    path: ':memberId',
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
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => backend.verify());

  const page = () => {
    const found = document.querySelector<HTMLElement>(
      'fp-organization-member-detail-page',
    );
    if (!found) {
      throw new Error('The detail page is not shown.');
    }
    return found;
  };
  const squash = (value: string | null | undefined) =>
    value?.replace(/\s+/g, ' ').trim();
  const text = (selector: string) =>
    squash(document.querySelector(selector)?.textContent);
  const actionLabels = () =>
    Array.from(page().querySelectorAll('.member-actions button'), (button) =>
      squash(button.textContent),
    );
  const actionButton = (name: string) =>
    Array.from(
      page().querySelectorAll<HTMLButtonElement>('.member-actions button'),
    ).find((button) => squash(button.textContent) === name);
  /** The confirmation dialog (PrimeNG renders it in place). */
  const dialog = () =>
    document.querySelector<HTMLElement>('fp-ui-confirm-dialog .p-dialog');
  const dialogButton = (selector: '.confirm' | '.cancel') =>
    dialog()?.querySelector<HTMLButtonElement>(`button${selector}`) ?? null;
  const field = (name: string) =>
    squash(
      Array.from(page().querySelectorAll('.field'))
        .find((f) => squash(f.querySelector('dt')?.textContent) === name)
        ?.querySelector('dd')?.textContent,
    );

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
  const change = () => next(isChange, 'A status change');
  const memberRead = (memberId = OTHER) =>
    next(isGet(memberPath(memberId)), `GET ${memberPath(memberId)}`);
  const profileRead = (id = 'org-acme') =>
    next(isGet(`/api/organizations/${id}`), `GET /api/organizations/${id}`);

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

  /** Signs in and opens `member` as a viewer of `organization`. */
  async function open(
    organization: Organization = acme,
    member: OrganizationMember = driver,
    { rolesExpected = false } = {},
  ) {
    TestBed.inject(OrganizationContext); // In the app the header creates it.
    await signInForTest(aUser());
    await respondWithOrganizations([acme, globex]);
    await harness.navigateByUrl(
      `/organizations/${organization.id}/members/${member.id}`,
    );
    await settle();
    (await profileRead(organization.id)).flush(organization);
    await settle();
    (await memberRead(member.id)).flush(member);
    await settle();
    if (!rolesExpected && backend.match(isRoles(organization.id)).length) {
      throw new Error('The roles were asked for.');
    }
  }

  /** `open()`, answering the roles request it must send. */
  async function openAsManager(
    organization: Organization = acme,
    member: OrganizationMember = driver,
  ) {
    await open(organization, member, { rolesExpected: true });
    (await next(isRoles(organization.id), 'GET …/roles')).flush(
      theDefaultOrganizationRoles(),
    );
    await settle();
  }

  async function ask(name: string) {
    const button = actionButton(name);
    if (!button) {
      throw new Error(`No action ${name}.`);
    }
    button.click();
    await settle();
  }

  async function confirm() {
    dialogButton('.confirm')?.click();
    await settle();
  }

  describe('what is offered', () => {
    it('asks for the roles only when status changes are possible', async () => {
      await open({ ...acme, membership: aMembership(['MANAGER'], ME) });
      expect(backend.match(isRoles())).toHaveLength(0);
      expect(page().querySelector('.member-actions')).toBeNull();
    });

    it('asks for no roles and offers nothing in a suspended organization', async () => {
      await open({ ...acme, status: 'SUSPENDED' });
      expect(backend.match(isRoles())).toHaveLength(0);
      expect(page().querySelector('.member-actions')).toBeNull();
      expect(text('h1')).toBe('Tran Thi B'); // Still readable.
    });

    it('offers Suspend and Remove for an active member', async () => {
      await openAsManager();
      expect(actionLabels()).toEqual(['Tạm ngưng', 'Xóa khỏi tổ chức']);
    });

    it('offers Reactivate and Remove for a suspended member', async () => {
      await openAsManager(acme, suspended);
      expect(actionLabels()).toEqual(['Kích hoạt lại', 'Xóa khỏi tổ chức']);
    });

    it('offers nothing for a removed member', async () => {
      await openAsManager(acme, {
        ...driver,
        status: 'REMOVED',
        leftAt: LATER,
      });
      expect(page().querySelector('.member-actions')).toBeNull();
    });

    it('offers nothing on one’s own membership', async () => {
      await openAsManager(acme, { ...driver, id: ME, roles: ['OWNER'] });
      expect(page().querySelector('.member-actions')).toBeNull();
    });

    it.each([['OWNER'], ['ADMIN']])(
      'offers an ADMIN nothing on a %s',
      async (role) => {
        await openAsManager(
          { ...acme, membership: aMembership(['ADMIN'], ME) },
          { ...driver, roles: [role] },
        );
        expect(page().querySelector('.member-actions')).toBeNull();
      },
    );

    it('lets an ADMIN change a MANAGER', async () => {
      await openAsManager(
        { ...acme, membership: aMembership(['ADMIN'], ME) },
        { ...driver, roles: ['MANAGER'] },
      );
      expect(actionLabels()).toEqual(['Tạm ngưng', 'Xóa khỏi tổ chức']);
    });

    it('offers nothing while the roles cannot be read, and recovers on Thử lại', async () => {
      await open(acme, driver, { rolesExpected: true });
      problem(await next(isRoles(), 'roles'), 503);
      await settle();

      expect(page().querySelector('.member-actions')).toBeNull();
      expect(text('.roles-failed')).toContain(
        'Không tải được danh sách vai trò',
      );
      (
        Array.from(
          page().querySelectorAll<HTMLButtonElement>('.roles-failed button'),
        )[0] as HTMLButtonElement
      ).click();
      await settle();
      (await next(isRoles(), 'roles')).flush(theDefaultOrganizationRoles());
      await settle();
      expect(actionLabels()).toEqual(['Tạm ngưng', 'Xóa khỏi tổ chức']);
      expect(page().querySelector('.roles-failed')).toBeNull();
    });
  });

  describe('successful changes', () => {
    it('suspends after a confirmation, and shows the member the API returns', async () => {
      await openAsManager();
      await ask('Tạm ngưng');

      expect(text('fp-ui-confirm-dialog .p-dialog-title')).toBe(
        'Tạm ngưng thành viên?',
      );
      expect(text('fp-ui-confirm-dialog .message')).toContain('Tran Thi B');
      expect(backend.match(isChange)).toHaveLength(0); // Not before confirming.
      await confirm();

      const request = await change();
      expect(request.request.method).toBe('POST');
      expect(request.request.url).toBe(`${memberPath()}/suspend`);
      expect(request.request.body).toBeNull();
      request.flush({
        ...driver,
        status: 'SUSPENDED',
        suspendedAt: LATER,
        updatedAt: LATER,
      });
      await settle();

      expect(dialog()).toBeNull();
      expect(text('fp-ui-status-tag')).toBe('Tạm ngưng');
      expect(field('Ngày tạm ngưng')).toBe(formatMemberDate(LATER));
      expect(field('Cập nhật lần cuối')).toBe(formatMemberDate(LATER));
      expect(text('.notice[role="status"]')).toBe('Đã tạm ngưng thành viên.');
      expect(actionLabels()).toEqual(['Kích hoạt lại', 'Xóa khỏi tổ chức']);
    });

    it('reactivates a suspended member', async () => {
      await openAsManager(acme, suspended);
      await ask('Kích hoạt lại');
      await confirm();

      const request = await change();
      expect([request.request.method, request.request.url]).toEqual([
        'POST',
        `${memberPath()}/reactivate`,
      ]);
      request.flush({
        ...suspended,
        status: 'ACTIVE',
        suspendedAt: null,
        updatedAt: LATER,
      });
      await settle();

      expect(text('fp-ui-status-tag')).toBe('Đang hoạt động');
      expect(field('Ngày tạm ngưng')).toBeUndefined();
      expect(text('.notice[role="status"]')).toBe(
        'Đã kích hoạt lại thành viên.',
      );
      expect(actionLabels()).toEqual(['Tạm ngưng', 'Xóa khỏi tổ chức']);
    });

    it('removes after explaining that the account itself stays', async () => {
      await openAsManager();
      await ask('Xóa khỏi tổ chức');

      expect(text('fp-ui-confirm-dialog .p-dialog-title')).toBe(
        'Xóa thành viên khỏi tổ chức?',
      );
      expect(text('fp-ui-confirm-dialog .message')).toContain(
        'Tài khoản người dùng của họ không bị xóa',
      );
      expect(squash(dialogButton('.confirm')?.textContent)).toBe(
        'Xóa khỏi tổ chức',
      );
      await confirm();

      const request = await change();
      expect([request.request.method, request.request.url]).toEqual([
        'DELETE',
        memberPath(),
      ]);
      request.flush({
        ...driver,
        status: 'REMOVED',
        leftAt: LATER,
        updatedAt: LATER,
      });
      await settle();

      expect(text('fp-ui-status-tag')).toBe('Đã rời tổ chức');
      expect(field('Ngày rời tổ chức')).toBe(formatMemberDate(LATER));
      expect(page().querySelector('.member-actions')).toBeNull();
      expect(text('.notice[role="status"]')).toBe(
        'Đã xóa thành viên khỏi tổ chức.',
      );
    });

    it('sends nothing when the confirmation is cancelled', async () => {
      await openAsManager();
      await ask('Xóa khỏi tổ chức');
      dialogButton('.cancel')?.click();
      await settle();

      expect(dialog()).toBeNull();
      expect(backend.match(isChange)).toHaveLength(0);
    });

    it('sends a change once, however often it is confirmed', async () => {
      await openAsManager();
      await ask('Tạm ngưng');
      const button = dialogButton('.confirm');
      button?.click();
      button?.click();
      await settle();
      dialogButton('.confirm')?.click();
      await settle();

      expect(actionButton('Xóa khỏi tổ chức')?.disabled).toBe(true);
      expect(dialogButton('.cancel')?.disabled).toBe(true);
      const request = await change(); // next() fails on a second request.
      request.flush({ ...driver, status: 'SUSPENDED', suspendedAt: LATER });
      await settle();
      expect(actionButton('Xóa khỏi tổ chức')?.disabled).toBe(false);
    });

    it('never changes the active organization', async () => {
      const context = TestBed.inject(OrganizationContext);
      const selectSpy = vi.spyOn(context, 'select');
      await openAsManager();
      await ask('Tạm ngưng');
      await confirm();
      (await change()).flush({ ...driver, status: 'SUSPENDED' });
      await settle();

      expect(context.activeOrganization()?.id).toBe('org-acme');
      expect(selectSpy).not.toHaveBeenCalled();
    });
  });

  describe('failed changes', () => {
    it('resends once with a renewed token after a 401', async () => {
      await openAsManager();
      await ask('Tạm ngưng');
      await confirm();
      (await change()).flush(null, { status: 401, statusText: 'Unauthorized' });
      await respondTo('/api/auth/refresh-token', someTokens(aUser()));

      (await change()).flush({ ...driver, status: 'SUSPENDED' });
      await settle();
      expect(text('fp-ui-status-tag')).toBe('Tạm ngưng');
    });

    it('goes to sign-in when the session has ended (401), sending nothing more', async () => {
      await openAsManager();
      await ask('Tạm ngưng');
      await confirm();
      (await change()).flush(null, { status: 401, statusText: 'Unauthorized' });
      await respondTo(
        '/api/auth/refresh-token',
        { status: 401, errorCode: 'Auth.InvalidRefreshToken' },
        { status: 401, statusText: 'Unauthorized' },
      );
      await settle();

      expect(TestBed.inject(AuthSession).user()).toBeNull();
      expect(backend.match(isChange)).toHaveLength(0);
    });

    it('after a 403, explains, reads the permissions and the member again, and does not resend', async () => {
      await openAsManager();
      await ask('Tạm ngưng');
      await confirm();
      problem(await change(), 403, { errorCode: E.Forbidden });
      await settle();

      expect(dialog()).toBeNull();
      expect(text('.notice[role="alert"]')).toContain('quyền');
      expect(text('.notice[role="alert"]')).not.toContain('Server text.');
      // Demoted meanwhile: the refreshed profile offers nothing any more.
      (await profileRead()).flush({
        ...acme,
        membership: aMembership(['MANAGER'], ME),
      });
      (await memberRead()).flush(driver);
      await settle();
      expect(page().querySelector('.member-actions')).toBeNull();
      expect(backend.match(isChange)).toHaveLength(0);
    });

    it('after 403 NotManageable, shows the member’s current roles', async () => {
      await openAsManager();
      await ask('Xóa khỏi tổ chức');
      await confirm();
      problem(await change(), 403, { errorCode: E.MemberNotManageable });
      await settle();

      expect(text('.notice[role="alert"]')).toBeTruthy();
      (await profileRead()).flush(acme);
      (await memberRead()).flush({ ...driver, roles: ['OWNER'] });
      await settle();
      expect(page().querySelector('.member-actions')).toBeNull();
    });

    it('shows that the member is gone after 404 OrganizationMember.NotFound', async () => {
      await openAsManager();
      await ask('Tạm ngưng');
      await confirm();
      problem(await change(), 404, { errorCode: E.MemberNotFound });
      await settle();

      expect(dialog()).toBeNull();
      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy thành viên');
    });

    it('shows the organization as not found after 404 Organization.NotFound', async () => {
      await openAsManager();
      await ask('Tạm ngưng');
      await confirm();
      problem(await change(), 404, { errorCode: E.NotFound });
      await settle();

      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
    });

    it('after a 409, explains and shows the latest member', async () => {
      await openAsManager();
      await ask('Tạm ngưng');
      await confirm();
      problem(await change(), 409, { errorCode: E.ConcurrentModification });
      await settle();

      expect(dialog()).toBeNull();
      expect(text('.notice[role="alert"]')).toContain(
        'Thông tin thành viên đã được tải lại.',
      );
      (await memberRead()).flush(suspended);
      await settle();
      expect(text('fp-ui-status-tag')).toBe('Tạm ngưng');
      expect(actionLabels()).toEqual(['Kích hoạt lại', 'Xóa khỏi tổ chức']);
      expect(backend.match(isChange)).toHaveLength(0);
    });

    it.each([
      [E.MemberNotActive, 'Thành viên không ở trạng thái hoạt động.'],
      [E.MemberAlreadyRemoved, 'Thành viên đã bị xóa khỏi tổ chức.'],
      [E.CannotManageSelf, 'chính mình'],
    ])(
      'maps 422 %s to a Vietnamese message and shows the latest member',
      async (errorCode, message) => {
        await openAsManager();
        await ask('Tạm ngưng');
        await confirm();
        problem(await change(), 422, { errorCode });
        await settle();

        expect(text('.notice[role="alert"]')).toContain(message);
        expect(text('.notice[role="alert"]')).not.toContain('Server text.');
        (await memberRead()).flush(driver);
        await settle();
      },
    );

    it('after 422 Organization.NotActive, reads the organization again and offers nothing', async () => {
      await openAsManager();
      await ask('Tạm ngưng');
      await confirm();
      problem(await change(), 422, { errorCode: E.NotActive });
      await settle();

      expect(text('.notice[role="alert"]')).toContain(
        'Tổ chức không ở trạng thái hoạt động',
      );
      (await profileRead()).flush({ ...acme, status: 'SUSPENDED' });
      (await memberRead()).flush(driver);
      await settle();
      expect(page().querySelector('.member-actions')).toBeNull();
    });

    it('keeps the dialog open after a server error, with the trace id, and never resends by itself', async () => {
      await openAsManager();
      await ask('Tạm ngưng');
      await confirm();
      problem(await change(), 503, { traceId: 'trace-503' });
      await settle();

      expect(dialog()).not.toBeNull();
      expect(text('fp-ui-confirm-dialog .dialog-error')).toContain('trace-503');
      expect(text('fp-ui-confirm-dialog .dialog-error')).toContain(
        'Chưa xác nhận được kết quả',
      );
      expect(squash(dialogButton('.confirm')?.textContent)).toBe('Thử lại');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(backend.match(isChange)).toHaveLength(0);

      await confirm(); // The user retries explicitly.
      (await change()).flush({ ...driver, status: 'SUSPENDED' });
      await settle();
      expect(dialog()).toBeNull();
      expect(text('fp-ui-status-tag')).toBe('Tạm ngưng');
    });

    it('after a lost answer, a retry the API refuses as done shows the latest member', async () => {
      await openAsManager();
      await ask('Tạm ngưng');
      await confirm();
      (await change()).error(new ProgressEvent('error'), {
        status: 0,
        statusText: '',
      });
      await settle();
      expect(dialog()).not.toBeNull();

      await confirm();
      problem(await change(), 422, { errorCode: E.MemberNotActive });
      await settle();
      expect(dialog()).toBeNull();
      (await memberRead()).flush(suspended);
      await settle();
      expect(text('fp-ui-status-tag')).toBe('Tạm ngưng');
    });
  });

  describe('navigation and session changes during a change', () => {
    it('ignores the answer when another member was opened meanwhile', async () => {
      await openAsManager();
      await ask('Tạm ngưng');
      await confirm();
      const pending = await change();

      await harness.navigateByUrl(`/organizations/org-acme/members/${THIRD}`);
      await settle();
      expect(dialog()).toBeNull();
      (await memberRead(THIRD)).flush(third);
      await settle();

      pending.flush({ ...driver, status: 'SUSPENDED' });
      await settle();
      expect(text('h1')).toBe('Le Van C');
      expect(text('fp-ui-status-tag')).toBe('Đang hoạt động');
      expect(page().querySelector('.notice')).toBeNull();
    });

    it('ignores the answer after sign-out', async () => {
      await openAsManager();
      await ask('Tạm ngưng');
      await confirm();
      const pending = await change();

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();
      pending.flush({ ...driver, status: 'SUSPENDED' });
      await settle();

      expect(page().querySelector('.sections, .notice')).toBeNull();
      expect(dialog()).toBeNull();
      await respondToLogout();
      await signedOut;
    });

    it('ignores the answer after a user switch', async () => {
      await openAsManager();
      await ask('Tạm ngưng');
      await confirm();
      const pending = await change();

      await signInForTest(aUser({ id: OTHER_USER }));
      await respondWithOrganizations([acme]);
      await settle();
      pending.flush({ ...driver, status: 'SUSPENDED' });
      await settle();

      expect(page().querySelector('.sections, .notice')).toBeNull();
      (await profileRead()).flush({
        ...acme,
        membership: aMembership(['DRIVER'], THIRD),
      });
      await settle();
      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem thành viên này',
      );
    });

    it('cancels the change in flight when the page goes away', async () => {
      await openAsManager();
      await ask('Tạm ngưng');
      await confirm();
      const pending = await change();

      await harness.navigateByUrl('/organizations/org-acme/members');
      await settle();

      expect(pending.cancelled).toBe(true);
    });
  });
});
