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
const rolePath = (role: string, memberId = OTHER) =>
  `/api/organizations/org-acme/members/${memberId}/roles/${role}`;
/** Any role assignment or removal. */
const isRoleChange = (request: HttpRequest<unknown>) =>
  (request.method === 'PUT' || request.method === 'DELETE') &&
  /\/members\/[^/]+\/roles\/[^/]+$/.test(request.url);
const isAssign =
  (role: string, memberId = OTHER) =>
  (request: HttpRequest<unknown>) =>
    request.method === 'PUT' && request.url === rolePath(role, memberId);
const isUnassign =
  (role: string, memberId = OTHER) =>
  (request: HttpRequest<unknown>) =>
    request.method === 'DELETE' && request.url === rolePath(role, memberId);

@Component({ template: 'elsewhere' })
class Stub {}

describe('OrganizationMemberDetailPage: member role changes', () => {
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
  /** The member's roles as shown (chips). */
  const chips = () =>
    Array.from(page().querySelectorAll('.roles .role-label'), (chip) =>
      squash(chip.textContent),
    );
  /** The roles offered for assignment. */
  const offered = () =>
    Array.from(page().querySelectorAll('.role-add button'), (button) =>
      squash(button.textContent),
    );
  /** The roles offered for removal (by the label of their × button). */
  const removable = () =>
    Array.from(page().querySelectorAll('.roles .role-remove'), (button) =>
      button.getAttribute('aria-label'),
    );
  const addButton = (label: string) =>
    Array.from(
      page().querySelectorAll<HTMLButtonElement>('.role-add button'),
    ).find((button) => squash(button.textContent) === label);
  const removeButton = (label: string) =>
    page().querySelector<HTMLButtonElement>(
      `.roles .role-remove[aria-label="Gỡ vai trò ${label}"]`,
    );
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
  const roleChange = () => next(isRoleChange, 'A role change');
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

  async function add(label: string) {
    const button = addButton(label);
    if (!button) {
      throw new Error(`${label} is not offered.`);
    }
    button.click();
    await settle();
  }

  async function askRemove(label: string) {
    const button = removeButton(label);
    if (!button) {
      throw new Error(`Removing ${label} is not offered.`);
    }
    button.click();
    await settle();
  }

  async function confirm() {
    dialogButton('.confirm')?.click();
    await settle();
  }

  const manager = { ...driver, roles: ['MANAGER', 'DRIVER'] };

  describe('what is offered', () => {
    it('shows the current roles, in the API’s order', async () => {
      await openAsManager(acme, manager);
      expect(chips()).toEqual(['Quản lý', 'Tài xế']);
      expect(page().querySelector('.roles')?.getAttribute('aria-label')).toBe(
        'Vai trò hiện tại',
      );
    });

    it('offers an OWNER every role below OWNER that the member lacks', async () => {
      await openAsManager();
      expect(offered()).toEqual([
        'Quản trị viên',
        'Quản lý',
        'Kế toán',
        'Điều phối viên',
        'Thành viên',
      ]);
      expect(offered()).not.toContain('Chủ sở hữu');
      expect(page().querySelector('.role-add')?.getAttribute('role')).toBe(
        'group',
      );
    });

    it('offers an ADMIN MANAGER and below on a MANAGER', async () => {
      await openAsManager(
        { ...acme, membership: aMembership(['ADMIN'], ME) },
        manager,
      );
      expect(offered()).toEqual(['Kế toán', 'Điều phối viên', 'Thành viên']);
      expect(removable()).toEqual(['Gỡ vai trò Quản lý', 'Gỡ vai trò Tài xế']);
    });

    it.each([['OWNER'], ['ADMIN']])(
      'offers an ADMIN nothing on a %s',
      async (role) => {
        await openAsManager(
          { ...acme, membership: aMembership(['ADMIN'], ME) },
          { ...driver, roles: [role, 'DRIVER'] },
        );
        expect(offered()).toEqual([]);
        expect(removable()).toEqual([]);
        expect(page().querySelector('.role-hint')).toBeNull();
      },
    );

    it('offers nothing on one’s own membership', async () => {
      await openAsManager(acme, { ...driver, id: ME, roles: ['OWNER'] });
      expect(offered()).toEqual([]);
      expect(removable()).toEqual([]);
    });

    it('never offers the last role for removal, and says why', async () => {
      await openAsManager();
      expect(chips()).toEqual(['Tài xế']);
      expect(removable()).toEqual([]);
      expect(text('.role-hint')).toContain('ít nhất một vai trò');
    });

    it('offers role changes on a suspended member', async () => {
      await openAsManager(acme, { ...suspended, roles: ['MANAGER', 'DRIVER'] });
      expect(removable()).toEqual(['Gỡ vai trò Quản lý', 'Gỡ vai trò Tài xế']);
      expect(offered()).toContain('Thành viên');
    });

    it('offers nothing on a removed member', async () => {
      await openAsManager(acme, {
        ...manager,
        status: 'REMOVED',
        leftAt: LATER,
      });
      expect(chips()).toEqual(['Quản lý', 'Tài xế']); // Still shown.
      expect(offered()).toEqual([]);
      expect(removable()).toEqual([]);
    });

    it('never treats an unknown role as removable or as a rank', async () => {
      await openAsManager(acme, { ...driver, roles: ['DRIVER', 'SUPERVISOR'] });
      expect(chips()).toEqual(['Tài xế', 'SUPERVISOR']);
      expect(removable()).toEqual(['Gỡ vai trò Tài xế']);
    });

    it('asks for no roles and offers nothing without ROLE.ASSIGN or MEMBER.MANAGE', async () => {
      await open(
        { ...acme, membership: aMembership(['MANAGER'], ME) },
        manager,
      );
      expect(backend.match(isRoles())).toHaveLength(0);
      expect(page().querySelector('.role-add, .role-remove')).toBeNull();
      expect(chips()).toEqual(['Quản lý', 'Tài xế']);
    });

    it('asks for the roles with ROLE.ASSIGN (and MEMBER.READ) but no MEMBER.MANAGE', async () => {
      const assignOnly: Organization = {
        ...acme,
        membership: {
          ...acme.membership,
          permissions: [
            'ORGANIZATIONS.ORGANIZATION.READ',
            'ORGANIZATIONS.MEMBER.READ',
            'ORGANIZATIONS.ROLE.ASSIGN',
          ],
        },
      };
      await openAsManager(assignOnly, manager);
      expect(removable()).toEqual(['Gỡ vai trò Quản lý', 'Gỡ vai trò Tài xế']);
      expect(page().querySelector('.member-actions')).toBeNull(); // No MEMBER.MANAGE.
    });

    it('asks for no roles and offers nothing in a suspended organization', async () => {
      await open({ ...acme, status: 'SUSPENDED' }, manager);
      expect(backend.match(isRoles())).toHaveLength(0);
      expect(page().querySelector('.role-add, .role-remove')).toBeNull();
    });
  });

  describe('assignment', () => {
    it.each([
      ['MEMBER', 'Thành viên'],
      ['MANAGER', 'Quản lý'],
    ])(
      'assigns %s straight away and shows the member the API returns',
      async (code, label) => {
        await openAsManager();
        await add(label);

        const request = await next(isAssign(code), `PUT …/roles/${code}`);
        expect(request.request.body).toBeNull();
        expect(dialog()).toBeNull(); // No confirmation for an assignment.
        request.flush({
          ...driver,
          roles:
            code === 'MANAGER' ? ['MANAGER', 'DRIVER'] : ['DRIVER', 'MEMBER'],
          updatedAt: LATER,
        });
        await settle();

        expect(chips()).toContain(label);
        expect(offered()).not.toContain(label);
        expect(text('.notice[role="status"]')).toBe(
          `Đã thêm vai trò ${label}.`,
        );
        expect(text('fp-ui-status-tag')).toBe('Đang hoạt động');
        expect(field('Cập nhật lần cuối')).toContain('10');
        // Two roles now: both may be removed.
        expect(removable()).toHaveLength(2);
      },
    );

    it('reflects an already-held role answered as is (idempotent 200)', async () => {
      await openAsManager();
      await add('Thành viên');
      // Someone assigned it meanwhile: the API answers 200, unchanged.
      (await roleChange()).flush({ ...driver, roles: ['DRIVER', 'MEMBER'] });
      await settle();
      expect(chips()).toEqual(['Tài xế', 'Thành viên']);
      expect(page().querySelector('.notice[role="alert"]')).toBeNull();
    });

    it('assigns to a suspended member, keeping the status', async () => {
      await openAsManager(acme, suspended);
      await add('Thành viên');
      (await next(isAssign('MEMBER'), 'PUT …/roles/MEMBER')).flush({
        ...suspended,
        roles: ['DRIVER', 'MEMBER'],
      });
      await settle();
      expect(text('fp-ui-status-tag')).toBe('Tạm ngưng');
      expect(field('Ngày tạm ngưng')).toBeTruthy();
    });

    it('sends one request however often it is clicked, disabling the other controls', async () => {
      await openAsManager(acme, manager);
      const button = addButton('Thành viên');
      button?.click();
      button?.click();
      await settle();
      addButton('Thành viên')?.click();
      addButton('Kế toán')?.click();
      removeButton('Quản lý')?.click();
      await settle();

      expect(addButton('Kế toán')?.disabled).toBe(true);
      expect(removeButton('Quản lý')?.disabled).toBe(true);
      expect(dialog()).toBeNull();
      const request = await roleChange(); // next() fails on a second request.
      request.flush({ ...manager, roles: ['MANAGER', 'DRIVER', 'MEMBER'] });
      await settle();
      expect(addButton('Kế toán')?.disabled).toBe(false);
      expect(backend.match(isRoleChange)).toHaveLength(0);
    });

    it('never changes the active organization', async () => {
      const context = TestBed.inject(OrganizationContext);
      const selectSpy = vi.spyOn(context, 'select');
      await openAsManager();
      await add('Thành viên');
      (await roleChange()).flush({ ...driver, roles: ['DRIVER', 'MEMBER'] });
      await settle();

      expect(context.activeOrganization()?.id).toBe('org-acme');
      expect(selectSpy).not.toHaveBeenCalled();
    });
  });

  describe('removal', () => {
    it('removes a role after a confirmation', async () => {
      await openAsManager(acme, manager);
      await askRemove('Quản lý');

      expect(text('fp-ui-confirm-dialog .p-dialog-title')).toBe('Gỡ vai trò?');
      expect(text('fp-ui-confirm-dialog .message')).toContain('Quản lý');
      expect(text('fp-ui-confirm-dialog .message')).toContain('Tran Thi B');
      expect(squash(dialogButton('.confirm')?.textContent)).toBe('Gỡ vai trò');
      expect(backend.match(isRoleChange)).toHaveLength(0); // Not before.

      await confirm();
      const request = await next(
        isUnassign('MANAGER'),
        'DELETE …/roles/MANAGER',
      );
      request.flush({ ...manager, roles: ['DRIVER'], updatedAt: LATER });
      await settle();

      expect(dialog()).toBeNull();
      expect(chips()).toEqual(['Tài xế']);
      expect(removable()).toEqual([]); // The last role stays.
      expect(text('.notice[role="status"]')).toBe('Đã gỡ vai trò Quản lý.');
      expect(offered()).toContain('Quản lý');
    });

    it('sends nothing when the removal is cancelled', async () => {
      await openAsManager(acme, manager);
      await askRemove('Quản lý');
      dialogButton('.cancel')?.click();
      await settle();
      expect(dialog()).toBeNull();
      expect(backend.match(isRoleChange)).toHaveLength(0);
    });

    it('removes a role of a suspended member', async () => {
      const both = { ...suspended, roles: ['MANAGER', 'DRIVER'] };
      await openAsManager(acme, both);
      await askRemove('Tài xế');
      await confirm();
      (await next(isUnassign('DRIVER'), 'DELETE …/roles/DRIVER')).flush({
        ...both,
        roles: ['MANAGER'],
      });
      await settle();
      expect(chips()).toEqual(['Quản lý']);
      expect(text('fp-ui-status-tag')).toBe('Tạm ngưng');
    });

    it('reflects an already-absent role answered as is (idempotent 200)', async () => {
      await openAsManager(acme, manager);
      await askRemove('Quản lý');
      await confirm();
      // Removed meanwhile by someone else: 200 with the member as it is.
      (await roleChange()).flush({ ...manager, roles: ['DRIVER'] });
      await settle();
      expect(chips()).toEqual(['Tài xế']);
      expect(page().querySelector('.notice[role="alert"]')).toBeNull();
    });

    it('after 422 RoleRequired, explains and shows the latest member', async () => {
      await openAsManager(acme, manager);
      await askRemove('Quản lý');
      await confirm();
      problem(await roleChange(), 422, { errorCode: E.MemberRoleRequired });
      await settle();

      expect(dialog()).toBeNull();
      expect(text('.notice[role="alert"]')).toContain(
        'Thành viên phải có ít nhất một vai trò.',
      );
      expect(text('.notice[role="alert"]')).not.toContain('Server text.');
      (await memberRead()).flush({ ...manager, roles: ['MANAGER'] });
      await settle();
      expect(chips()).toEqual(['Quản lý']);
      expect(removable()).toEqual([]);
      expect(backend.match(isRoleChange)).toHaveLength(0);
    });
  });

  describe('failed changes', () => {
    it('resends once with a renewed token after a 401', async () => {
      await openAsManager();
      await add('Thành viên');
      (await roleChange()).flush(null, {
        status: 401,
        statusText: 'Unauthorized',
      });
      await respondTo('/api/auth/refresh-token', someTokens(aUser()));

      (await roleChange()).flush({ ...driver, roles: ['DRIVER', 'MEMBER'] });
      await settle();
      expect(chips()).toEqual(['Tài xế', 'Thành viên']);
    });

    it('goes to sign-in when the session has ended (401), sending nothing more', async () => {
      await openAsManager();
      await add('Thành viên');
      (await roleChange()).flush(null, {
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
      expect(backend.match(isRoleChange)).toHaveLength(0);
    });

    it.each([
      [E.Forbidden, 'quyền'],
      [E.RoleNotGrantable, ''],
      [E.MemberNotManageable, ''],
    ])(
      'after 403 %s, explains, reads the permissions and the member again, and does not resend',
      async (errorCode, wording) => {
        await openAsManager(acme, manager);
        await add('Thành viên');
        problem(await roleChange(), 403, { errorCode });
        await settle();

        expect(dialog()).toBeNull();
        expect(text('.notice[role="alert"]')).toContain(wording);
        expect(text('.notice[role="alert"]')).not.toContain('Server text.');
        // Demoted meanwhile: the refreshed profile offers nothing any more.
        (await profileRead()).flush({
          ...acme,
          membership: aMembership(['MANAGER'], ME),
        });
        (await memberRead()).flush(manager);
        await settle();
        expect(page().querySelector('.role-add, .role-remove')).toBeNull();
        expect(backend.match(isRoleChange)).toHaveLength(0);
      },
    );

    it('shows that the member is gone after 404 OrganizationMember.NotFound', async () => {
      await openAsManager(acme, manager);
      await askRemove('Quản lý');
      await confirm();
      problem(await roleChange(), 404, { errorCode: E.MemberNotFound });
      await settle();

      expect(dialog()).toBeNull();
      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy thành viên');
    });

    it('shows the organization as not found after 404 Organization.NotFound', async () => {
      await openAsManager();
      await add('Thành viên');
      problem(await roleChange(), 404, { errorCode: E.NotFound });
      await settle();

      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
    });

    it('after a 409, explains and shows the latest member', async () => {
      await openAsManager();
      await add('Thành viên');
      problem(await roleChange(), 409, {
        errorCode: E.ConcurrentModification,
      });
      await settle();

      expect(text('.notice[role="alert"]')).toContain(
        'Thông tin thành viên đã được tải lại.',
      );
      (await memberRead()).flush({ ...driver, roles: ['DRIVER', 'MEMBER'] });
      await settle();
      expect(chips()).toEqual(['Tài xế', 'Thành viên']);
      expect(backend.match(isRoleChange)).toHaveLength(0);
    });

    it('after 422 Organization.NotActive, reads the organization again and offers nothing', async () => {
      await openAsManager(acme, manager);
      await add('Thành viên');
      problem(await roleChange(), 422, { errorCode: E.NotActive });
      await settle();

      expect(text('.notice[role="alert"]')).toContain(
        'Tổ chức không ở trạng thái hoạt động',
      );
      (await profileRead()).flush({ ...acme, status: 'SUSPENDED' });
      (await memberRead()).flush(manager);
      await settle();
      expect(page().querySelector('.role-add, .role-remove')).toBeNull();
    });

    it('after 400 OrganizationRole.Unknown, reads the roles and the member again', async () => {
      await openAsManager();
      await add('Thành viên');
      problem(await roleChange(), 400, { errorCode: E.RoleUnknown });
      await settle();

      expect(dialog()).toBeNull();
      expect(text('.notice[role="alert"]')).toContain('Vai trò không tồn tại.');
      (await next(isRoles(), 'GET …/roles')).flush(
        theDefaultOrganizationRoles().filter((role) => role.code !== 'MEMBER'),
      );
      (await memberRead()).flush(driver);
      await settle();
      expect(offered()).not.toContain('Thành viên');
      expect(backend.match(isRoleChange)).toHaveLength(0);
    });

    it('after a 400 without a code, explains safely and does not resend', async () => {
      await openAsManager();
      await add('Thành viên');
      problem(await roleChange(), 400, { errors: { roleCode: ['Bad.'] } });
      await settle();

      expect(text('.notice[role="alert"]')).toContain('Dữ liệu chưa hợp lệ');
      expect(text('.notice[role="alert"]')).not.toContain('Server text.');
      (await memberRead()).flush(driver);
      await settle();
      expect(backend.match(isRoleChange)).toHaveLength(0);
    });

    it('after a server error on an assignment, opens a dialog with the trace id, and never resends by itself', async () => {
      await openAsManager();
      await add('Thành viên');
      problem(await roleChange(), 503, { traceId: 'trace-503' });
      await settle();

      expect(text('fp-ui-confirm-dialog .p-dialog-title')).toBe(
        'Thêm vai trò?',
      );
      expect(text('fp-ui-confirm-dialog .dialog-error')).toContain('trace-503');
      expect(text('fp-ui-confirm-dialog .dialog-error')).toContain(
        'Chưa xác nhận được kết quả',
      );
      expect(text('fp-ui-confirm-dialog .dialog-error')).not.toContain(
        'Server text.',
      );
      expect(squash(dialogButton('.confirm')?.textContent)).toBe('Thử lại');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(backend.match(isRoleChange)).toHaveLength(0);

      await confirm(); // The user retries explicitly.
      (await next(isAssign('MEMBER'), 'PUT …/roles/MEMBER')).flush({
        ...driver,
        roles: ['DRIVER', 'MEMBER'],
      });
      await settle();
      expect(dialog()).toBeNull();
      expect(chips()).toEqual(['Tài xế', 'Thành viên']);
    });

    it('after a network error on a removal, keeps the dialog open; Hủy sends nothing more', async () => {
      await openAsManager(acme, manager);
      await askRemove('Quản lý');
      await confirm();
      (await roleChange()).error(new ProgressEvent('error'), {
        status: 0,
        statusText: '',
      });
      await settle();
      expect(dialog()).not.toBeNull();
      expect(squash(dialogButton('.confirm')?.textContent)).toBe('Thử lại');

      dialogButton('.cancel')?.click();
      await settle();
      expect(dialog()).toBeNull();
      expect(backend.match(isRoleChange)).toHaveLength(0);
    });
  });

  describe('navigation and session changes during a change', () => {
    it('ignores the answer when another member was opened meanwhile', async () => {
      await openAsManager();
      await add('Thành viên');
      const pending = await roleChange();

      await harness.navigateByUrl(`/organizations/org-acme/members/${THIRD}`);
      await settle();
      (await memberRead(THIRD)).flush(third);
      await settle();

      pending.flush({ ...driver, roles: ['DRIVER', 'MEMBER'] });
      await settle();
      expect(text('h1')).toBe('Le Van C');
      expect(chips()).toEqual(['Thành viên']);
      expect(page().querySelector('.notice')).toBeNull();
    });

    it('ignores the answer after sign-out', async () => {
      await openAsManager();
      await add('Thành viên');
      const pending = await roleChange();

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();
      pending.flush({ ...driver, roles: ['DRIVER', 'MEMBER'] });
      await settle();

      expect(page().querySelector('.sections, .notice')).toBeNull();
      expect(dialog()).toBeNull();
      await respondToLogout();
      await signedOut;
    });

    it('ignores the answer after a user switch', async () => {
      await openAsManager(acme, manager);
      await askRemove('Quản lý');
      await confirm();
      const pending = await roleChange();

      await signInForTest(aUser({ id: OTHER_USER }));
      await respondWithOrganizations([acme]);
      await settle();
      pending.flush({ ...manager, roles: ['DRIVER'] });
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
      await add('Thành viên');
      const pending = await roleChange();

      await harness.navigateByUrl('/organizations/org-acme/members');
      await settle();

      expect(pending.cancelled).toBe(true);
    });
  });
});
