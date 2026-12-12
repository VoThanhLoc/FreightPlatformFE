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
  respondToLogout,
  respondWithOrganizations,
  signInForTest,
} from '@freight-platform/auth/testing';
import {
  CreatedInvitation,
  Organization,
  OrganizationErrorCodes as E,
  OrganizationInvitation,
} from '@freight-platform/models';
import {
  aMembership,
  anInvitation,
  anOrganization,
  aPage,
  aUser,
  theDefaultOrganizationRoles,
} from '@freight-platform/models/testing';
import {
  INVITATION_OUTCOME_UNKNOWN_MESSAGE,
  RECIPIENT_MESSAGES,
} from './invitation-create-panel';
import { OrganizationInvitationsPage } from './organization-invitations-page';

const ME = '0193a8c0-0000-7000-8000-0000000000d1';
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
const as = (roles: string[], organization: Organization = acme) => ({
  ...organization,
  membership: aMembership(roles, ME),
});

const FUTURE = '2099-01-01T08:00:00+00:00';
const pending = anInvitation({
  id: 'inv-pending',
  organizationId: 'org-acme',
  recipient: 'pending@example.test',
  roles: ['DRIVER'],
  expiresAt: FUTURE,
});
const managerInvite = anInvitation({
  id: 'inv-manager',
  organizationId: 'org-acme',
  recipient: 'manager@example.test',
  roles: ['MANAGER'],
  expiresAt: FUTURE,
});
const revoked = anInvitation({
  id: 'inv-revoked',
  organizationId: 'org-acme',
  recipientType: 'PHONE',
  recipient: '+84901234567',
  status: 'REVOKED',
  expiresAt: FUTURE,
});
const TOKEN = 'tok_9f2Qx7LmN3pR5sT8vW1yZ4bC6dE0gH2jK4mN6pQ8rS';

const url = (id: string) => `/api/organizations/${id}/invitations`;
const isList = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === url(id);
const isCreate = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === url(id);
const isRevoke = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'POST' &&
  /\/invitations\/[^/]+\/revoke$/.test(request.url) &&
  request.url.startsWith(url(id));
const isProfile = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/organizations/${id}`;
const isRoles = (request: HttpRequest<unknown>) =>
  request.method === 'GET' &&
  /\/api\/organizations\/[^/]+\/roles$/.test(request.url);

function created(
  overrides: Partial<OrganizationInvitation> = {},
): CreatedInvitation {
  return {
    invitation: anInvitation({
      id: 'inv-new',
      organizationId: 'org-acme',
      recipient: 'new@example.test',
      expiresAt: FUTURE,
      ...overrides,
    }),
    token: TOKEN,
    delivery: 'NOT_SENT',
  };
}

@Component({ template: 'elsewhere' })
class Elsewhere {}

describe('OrganizationInvitationsPage', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;
  /** Roles requests are answered by `settle` unless this is false. */
  let answerRoles = true;

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    answerRoles = true;
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'login', children: [] },
          { path: 'organizations', component: Elsewhere },
          {
            path: 'organizations/:organizationId',
            children: [
              { path: '', component: Elsewhere },
              { path: 'invitations', component: OrganizationInvitationsPage },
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

  const el = () =>
    document.querySelector('fp-organization-invitations-page') as HTMLElement;
  const squash = (value: string | null | undefined) =>
    value?.replace(/\s+/g, ' ').trim();
  const text = (selector: string) =>
    squash(el()?.querySelector(selector)?.textContent);
  const panel = () =>
    el()?.querySelector('fp-invitation-create-panel') as HTMLElement | null;
  const tabs = () =>
    Array.from(el().querySelectorAll('fp-organization-tabs a'), (a) =>
      squash(a.textContent),
    );
  const buttonNamed = (name: string, root: ParentNode = document) =>
    Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => squash(button.textContent) === name,
    );
  const recipients = () =>
    Array.from(el().querySelectorAll('tbody .recipient-value'), (cell) =>
      squash(cell.textContent),
    );
  const revokeButtons = () =>
    Array.from(
      el().querySelectorAll<HTMLButtonElement>('tbody .row-actions button'),
      (button) => button.getAttribute('aria-label'),
    );
  const roleChoices = () =>
    Array.from(
      panel()?.querySelectorAll<HTMLInputElement>(
        '.roles input[type=checkbox]',
      ) ?? [],
      (input) => input.value,
    );

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      if (answerRoles) {
        for (const roles of backend.match(isRoles)) {
          roles.flush(theDefaultOrganizationRoles());
        }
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
  const listRequest = (id = 'org-acme') => next(isList(id), `GET ${url(id)}`);
  const createRequest = (id = 'org-acme') =>
    next(isCreate(id), `POST ${url(id)}`);
  const revokeRequest = (id = 'org-acme') =>
    next(isRevoke(id), `POST ${url(id)}/{id}/revoke`);
  const profileRequest = (id = 'org-acme') =>
    next(isProfile(id), `GET /api/organizations/${id}`);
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

  async function open(
    organization: Organization = acme,
    query = '',
    memberships = [acme, globex],
  ) {
    TestBed.inject(OrganizationContext); // In the app the header creates it.
    await signInForTest(aUser());
    await respondWithOrganizations(memberships);
    await harness.navigateByUrl(
      `/organizations/${organization.id}/invitations${query}`,
    );
    await settle();
    (await profileRequest(organization.id)).flush(organization);
    await settle();
  }

  async function answer(
    items: readonly OrganizationInvitation[],
    page = 1,
    totalCount = items.length,
    id = 'org-acme',
  ) {
    const request = await listRequest(id);
    request.flush(aPage(items, page, 20, totalCount));
    await settle();
    return request;
  }

  /** Opens the page as an OWNER with `items` listed, then the create panel. */
  async function openPanel(items: readonly OrganizationInvitation[] = []) {
    await open();
    await answer(items);
    buttonNamed('Tạo lời mời', el())?.click();
    await settle();
    expect(panel()).not.toBeNull();
  }

  async function type(selector: string, value: string) {
    const input = panel()?.querySelector<HTMLInputElement>(selector);
    if (!input) {
      throw new Error(`No input ${selector}.`);
    }
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    await settle();
  }
  async function chooseType(type: 'EMAIL' | 'PHONE') {
    // The radio accessor keeps its value itself: find it by its label.
    const label = type === 'EMAIL' ? 'E-mail' : 'Số điện thoại';
    Array.from(panel()?.querySelectorAll('.recipient-type label') ?? [])
      .find((choice) => squash(choice.textContent) === label)
      ?.querySelector<HTMLInputElement>('input')
      ?.click();
    await settle();
  }
  async function tick(role: string) {
    Array.from(
      panel()?.querySelectorAll<HTMLInputElement>('.roles input') ?? [],
    )
      .find((input) => input.value === role)
      ?.click();
    await settle();
  }
  async function submit() {
    buttonNamed('Tạo lời mời', panel() ?? el())?.click();
    await settle();
  }
  /** Fills in an e-mail invitation, sends it and answers 201. */
  async function createOne(email = 'New@Example.Test') {
    await type('#fp-invite-recipient', email);
    await submit();
    const request = await createRequest();
    request.flush(created(), { status: 201, statusText: 'Created' });
    await settle();
    return request;
  }
  const tokenShown = () =>
    panel()?.querySelector<HTMLInputElement>('#fp-invite-token')?.value ?? null;
  /** No trace of the token outside the panel's input. */
  function expectTokenNowhereElse() {
    const stores = [localStorage, sessionStorage];
    for (const store of stores) {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i) ?? '';
        expect(key + (store.getItem(key) ?? '')).not.toContain(TOKEN);
      }
    }
    expect(location.href).not.toContain(TOKEN);
    expect(TestBed.inject(Router).url).not.toContain(TOKEN);
    expect(JSON.stringify(history.state ?? null)).not.toContain(TOKEN);
    expect(
      JSON.stringify(
        TestBed.inject(Router).getCurrentNavigation()?.extras ?? null,
      ),
    ).not.toContain(TOKEN);
  }

  describe('who may see what', () => {
    it.each(['OWNER', 'ADMIN', 'MANAGER'])(
      'lists invitations and offers creating them to a %s',
      async (role) => {
        await open(as([role]));
        await answer([pending]);

        expect(tabs()).toEqual(['Hồ sơ', 'Thành viên', 'Lời mời']);
        expect(recipients()).toEqual(['pending@example.test']);
        expect(buttonNamed('Tạo lời mời', el())).toBeDefined();
      },
    );

    it.each(['DISPATCHER', 'ACCOUNTANT', 'DRIVER', 'MEMBER'])(
      'sends no request for a %s (neither permission)',
      async (role) => {
        await open(as([role]));

        expect(text('fp-ui-empty-state h2')).toBe(
          'Bạn không có quyền xem lời mời',
        );
        expect(tabs()).not.toContain('Lời mời');
        expect(backend.match(isList('org-acme'))).toHaveLength(0);
        expect(backend.match(isRoles)).toHaveLength(0);
        expect(buttonNamed('Tạo lời mời', el())).toBeUndefined();
      },
    );

    it('READ alone lists but never offers create or revoke', async () => {
      await open({
        ...acme,
        membership: {
          memberId: ME,
          roles: ['OWNER'], // Role names are ignored.
          permissions: ['ORGANIZATIONS.INVITATION.READ'],
        },
      });
      await answer([pending]);

      expect(recipients()).toEqual(['pending@example.test']);
      expect(buttonNamed('Tạo lời mời', el())).toBeUndefined();
      expect(revokeButtons()).toEqual([]);
      expect(backend.match(isRoles)).toHaveLength(0);
    });

    it('MANAGE alone offers create but never lists', async () => {
      await open({
        ...acme,
        membership: {
          memberId: ME,
          roles: ['MEMBER'],
          permissions: ['ORGANIZATIONS.INVITATION.MANAGE'],
        },
      });

      expect(backend.match(isList('org-acme'))).toHaveLength(0);
      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem danh sách lời mời',
      );
      expect(buttonNamed('Tạo lời mời', el())?.disabled).toBe(false);
    });

    it.each(['SUSPENDED', 'CLOSED'] as const)(
      'lists but never mutates in a %s organization',
      async (status) => {
        await open({ ...acme, status });
        await answer([pending]);

        expect(recipients()).toEqual(['pending@example.test']);
        expect(text('.info')).toContain('không ở trạng thái hoạt động');
        expect(buttonNamed('Tạo lời mời', el())).toBeUndefined();
        expect(revokeButtons()).toEqual([]);
        expect(backend.match(isRoles)).toHaveLength(0);
      },
    );

    it('uses the viewed organization’s membership, not the active one (B1)', async () => {
      const driverHere = as(['DRIVER'], globex);
      await open(driverHere, '', [acme, driverHere]);

      expect(TestBed.inject(OrganizationContext).activeOrganization()?.id).toBe(
        'org-acme',
      );
      expect(backend.match(isList('org-globex'))).toHaveLength(0);
      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem lời mời',
      );
    });

    it('never changes the active organization', async () => {
      const context = TestBed.inject(OrganizationContext);
      const selectSpy = vi.spyOn(context, 'select');
      await open(globex, '', [acme, globex]);
      await answer([], 1, 0, 'org-globex');

      expect(context.activeOrganization()?.id).toBe('org-acme');
      expect(selectSpy).not.toHaveBeenCalled();
    });
  });

  describe('list', () => {
    it('shows recipient, type, roles, status and dates, never a token', async () => {
      await open();
      expect(text('fp-ui-loading-state')).toContain(
        'Đang tải danh sách lời mời',
      );
      const request = await answer([pending, revoked]);

      expect(paramsOf(request)).toEqual({ page: '1', pageSize: '20' });
      expect(recipients()).toEqual(['pending@example.test', '+84901234567']);
      expect(
        Array.from(el().querySelectorAll('tbody .recipient-type'), (cell) =>
          squash(cell.textContent),
        ),
      ).toEqual(['E-mail', 'Số điện thoại']);
      expect(
        Array.from(el().querySelectorAll('tbody [data-status]'), (tag) =>
          tag.getAttribute('data-status'),
        ),
      ).toEqual(['PENDING', 'REVOKED']);
      expect(text('tbody tr:first-child .status')).toBe('Đang chờ');
      expect(text('tbody tr:nth-child(2) .status')).toBe('Đã thu hồi');
      expect(text('.summary')).toBe('2 lời mời');
      expect(el().querySelector('#fp-invite-token')).toBeNull();
      expect(el().textContent).not.toMatch(/mã lời mời/i);
    });

    it('sends the status filter and page from the URL', async () => {
      await open(acme, '?status=pending&page=2');
      const request = await listRequest();
      expect(paramsOf(request)).toEqual({
        status: 'PENDING',
        page: '2',
        pageSize: '20',
      });
      request.flush(aPage([pending], 2, 20, 21));
      await settle();
      expect(text('.page-info')).toBe('Trang 2 / 2');
    });

    it('changing the status goes back to page 1', async () => {
      await open(acme, '?page=2');
      (await listRequest()).flush(aPage([pending], 2, 20, 21));
      await settle();

      const select = el().querySelector<HTMLSelectElement>(
        '#fp-invitation-status',
      );
      if (!select) {
        throw new Error('No status filter.');
      }
      select.value = 'EXPIRED';
      select.dispatchEvent(new Event('change'));
      await settle();

      const filtered = await listRequest();
      expect(paramsOf(filtered)).toEqual({
        status: 'EXPIRED',
        page: '1',
        pageSize: '20',
      });
      expect(TestBed.inject(Router).url).toBe(
        '/organizations/org-acme/invitations?status=EXPIRED',
      );
      filtered.flush(aPage([], 1, 20, 0));
      await settle();
    });

    it('shows the empty states', async () => {
      await open();
      await answer([]);
      expect(text('fp-ui-empty-state h2')).toBe('Chưa có lời mời nào');
    });

    it('offers to clear an empty filter', async () => {
      await open(acme, '?status=ACCEPTED');
      await answer([]);
      expect(text('fp-ui-empty-state h2')).toBe('Không có lời mời phù hợp');
      buttonNamed('Xóa bộ lọc', el())?.click();
      await settle();
      expect(paramsOf(await answer([pending]))).toEqual({
        page: '1',
        pageSize: '20',
      });
    });

    it('shows a 5xx with the trace id, and Retry sends one request', async () => {
      await open();
      problem(await listRequest(), 503, { traceId: 'trace-503' });
      await settle();

      expect(text('fp-ui-error-state h2')).toBe(
        'Không tải được danh sách lời mời',
      );
      expect(text('.trace')).toContain('trace-503');
      expect(el().textContent).not.toContain('Server text.');
      buttonNamed('Thử lại', el())?.click();
      await settle();
      await answer([pending]);
      expect(recipients()).toEqual(['pending@example.test']);
    });

    it('a 400 status filter offers to clear it', async () => {
      await open(acme, '?status=PENDING');
      problem(await listRequest(), 400, {
        errorCode: E.InvitationStatusInvalid,
      });
      await settle();
      expect(buttonNamed('Thử lại', el())).toBeUndefined();
      expect(buttonNamed('Xóa bộ lọc', el())).toBeDefined();
    });

    it('a 403 reads the permissions again and stops asking', async () => {
      await open();
      problem(await listRequest(), 403, { errorCode: E.Forbidden });
      await settle();
      (await profileRequest()).flush(as(['DRIVER']));
      await settle();

      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem lời mời',
      );
      expect(backend.match(isList('org-acme'))).toHaveLength(0);
    });

    it('a 404 leaves the organization', async () => {
      await open();
      problem(await listRequest(), 404, { errorCode: E.NotFound });
      await settle();
      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
      expect(backend.match(isList('org-acme'))).toHaveLength(0);
    });

    it('an older list answer never replaces a newer one', async () => {
      await open();
      const first = await listRequest();
      await harness.navigateByUrl(
        '/organizations/org-acme/invitations?status=REVOKED',
      );
      await settle();
      expect(first.cancelled).toBe(true);
      await answer([revoked]);
      expect(recipients()).toEqual(['+84901234567']);
    });
  });

  describe('create', () => {
    it('offers only roles below the actor’s, never OWNER', async () => {
      await openPanel();
      expect(roleChoices()).toEqual([
        'ADMIN',
        'MANAGER',
        'ACCOUNTANT',
        'DISPATCHER',
        'DRIVER',
        'MEMBER',
      ]);
      expect(text('fp-invitation-create-panel .roles')).toContain(
        'vai trò mặc định Thành viên',
      );
    });

    it('a MANAGER is offered only the roles below MANAGER', async () => {
      await open(as(['MANAGER']));
      await answer([]);
      buttonNamed('Tạo lời mời', el())?.click();
      await settle();
      expect(roleChoices()).toEqual([
        'ACCOUNTANT',
        'DISPATCHER',
        'DRIVER',
        'MEMBER',
      ]);
      expect(roleChoices()).not.toContain('OWNER');
    });

    it('waits for the roles before it can be opened', async () => {
      answerRoles = false;
      await open();
      await answer([]);
      expect(buttonNamed('Tạo lời mời', el())?.disabled).toBe(true);
      backend
        .match(isRoles)
        .forEach((request) => request.flush(theDefaultOrganizationRoles()));
      await settle();
      expect(buttonNamed('Tạo lời mời', el())?.disabled).toBe(false);
    });

    it('sends a normalized e-mail with no roles (the default, MEMBER)', async () => {
      await openPanel();
      const request = await createOne('  New@Example.Test ');

      expect(request.request.body).toEqual({
        email: 'new@example.test',
        phoneNumber: null,
      });
      await answer([]); // The list is read again.
    });

    it('sends a normalized phone number and the chosen roles, highest first', async () => {
      await openPanel();
      await chooseType('PHONE');
      await type('#fp-invite-recipient', '0084 (90) 123-45.67');
      await tick('DRIVER');
      await tick('MANAGER');
      await submit();
      const request = await createRequest();

      expect(request.request.body).toEqual({
        email: null,
        phoneNumber: '+84901234567',
        roles: ['MANAGER', 'DRIVER'],
      });
      request.flush(created({ recipientType: 'PHONE' }), {
        status: 201,
        statusText: 'Created',
      });
      await settle();
      await answer([]);
    });

    it.each([
      ['EMAIL', '', RECIPIENT_MESSAGES.emailRequired],
      ['EMAIL', 'not an email', RECIPIENT_MESSAGES.email],
      ['EMAIL', 'a@localhost', RECIPIENT_MESSAGES.email],
      ['PHONE', '', RECIPIENT_MESSAGES.phoneRequired],
      ['PHONE', '0901234567', RECIPIENT_MESSAGES.phone],
    ] as const)(
      'refuses %s %j before sending',
      async (recipientType, value, message) => {
        await openPanel();
        await chooseType(recipientType);
        await type('#fp-invite-recipient', value);
        await submit();

        expect(text('fp-invitation-create-panel fp-ui-field-error')).toBe(
          message,
        );
        expect(backend.match(isCreate('org-acme'))).toHaveLength(0);
      },
    );

    it('only one contact is ever sent, even after switching type', async () => {
      await openPanel();
      await type('#fp-invite-recipient', 'a@example.test');
      await chooseType('PHONE');
      await submit();
      // The e-mail typed is not a phone number: refused, nothing sent.
      expect(text('fp-invitation-create-panel fp-ui-field-error')).toBe(
        RECIPIENT_MESSAGES.phone,
      );
      expect(backend.match(isCreate('org-acme'))).toHaveLength(0);
    });

    it('requires a role when MEMBER cannot be granted', async () => {
      const customRoles = theDefaultOrganizationRoles().map((role) =>
        role.code === 'MEMBER' ? { ...role, rank: 90 } : role,
      );
      answerRoles = false;
      await open(as(['ADMIN']));
      await answer([]);
      backend.match(isRoles).forEach((request) => request.flush(customRoles));
      await settle();
      buttonNamed('Tạo lời mời', el())?.click();
      await settle();
      expect(roleChoices()).not.toContain('MEMBER');

      await type('#fp-invite-recipient', 'a@example.test');
      await submit();
      expect(
        squash(panel()?.querySelector('.roles fp-ui-field-error')?.textContent),
      ).toBe(RECIPIENT_MESSAGES.roleRequired);
      expect(backend.match(isCreate('org-acme'))).toHaveLength(0);
    });

    it('sends once however often it is submitted', async () => {
      await openPanel();
      await type('#fp-invite-recipient', 'a@example.test');
      buttonNamed('Tạo lời mời', panel() ?? el())?.click();
      buttonNamed('Tạo lời mời', panel() ?? el())?.click();
      await settle();
      await submit();

      const request = await createRequest(); // Fails on a second request.
      request.flush(created(), { status: 201, statusText: 'Created' });
      await settle();
      await answer([]);
    });

    it.each([
      [E.InvitationRecipientEmailInvalid, 400],
      [E.InvitationRecipientRequired, 400],
      [E.InvitationAlreadyPending, 409],
    ])('shows %s on the recipient field', async (errorCode, status) => {
      await openPanel();
      await type('#fp-invite-recipient', 'a@example.test');
      await submit();
      problem(await createRequest(), status, { errorCode });
      await settle();

      expect(
        squash(panel()?.querySelector('.field fp-ui-field-error')?.textContent),
      ).toBeTruthy();
      expect(
        panel()?.querySelector<HTMLInputElement>('#fp-invite-recipient')?.value,
      ).toBe('a@example.test');
      expect(el().textContent).not.toContain('Server text.');
      if (errorCode === E.InvitationAlreadyPending) {
        await answer([pending]); // The list is read again.
      }
    });

    it('403 NotGrantable marks the roles and reads the permissions again', async () => {
      await openPanel();
      await type('#fp-invite-recipient', 'a@example.test');
      await tick('ADMIN');
      await submit();
      problem(await createRequest(), 403, { errorCode: E.RoleNotGrantable });
      await settle();

      expect(
        squash(panel()?.querySelector('.roles fp-ui-field-error')?.textContent),
      ).toBeTruthy();
      (await profileRequest()).flush(acme);
      await settle();
      expect(backend.match(isCreate('org-acme'))).toHaveLength(0);
    });

    it('400 RoleUnknown reads the roles again, keeping the panel open', async () => {
      await openPanel();
      await type('#fp-invite-recipient', 'a@example.test');
      answerRoles = false;
      await submit();
      problem(await createRequest(), 400, { errorCode: E.RoleUnknown });
      await settle();
      const roles = await next(isRoles, 'GET roles');
      roles.flush(theDefaultOrganizationRoles());
      await settle();
      expect(panel()).not.toBeNull();
    });

    it('403 Forbidden closes creating once the permissions are re-read', async () => {
      await openPanel();
      await type('#fp-invite-recipient', 'a@example.test');
      await submit();
      problem(await createRequest(), 403, { errorCode: E.Forbidden });
      await settle();
      expect(text('fp-invitation-create-panel .alert')).toBeTruthy();

      (await profileRequest()).flush(as(['DISPATCHER']));
      await settle();
      expect(panel()).toBeNull();
      expect(text('fp-ui-empty-state h2')).toBe(
        'Bạn không có quyền xem lời mời',
      );
      expect(backend.match(isCreate('org-acme'))).toHaveLength(0);
    });

    it('422 NotActive reads the profile again and stops offering create', async () => {
      await openPanel();
      await type('#fp-invite-recipient', 'a@example.test');
      await submit();
      problem(await createRequest(), 422, { errorCode: E.NotActive });
      await settle();
      (await profileRequest()).flush({ ...acme, status: 'SUSPENDED' });
      await settle();

      expect(panel()).toBeNull();
      expect(text('.info')).toContain('không ở trạng thái hoạt động');
    });

    it('404 leaves the organization', async () => {
      await openPanel();
      await type('#fp-invite-recipient', 'a@example.test');
      await submit();
      problem(await createRequest(), 404, { errorCode: E.NotFound });
      await settle();
      expect(panel()).toBeNull();
      expect(text('fp-ui-empty-state h2')).toBe('Không tìm thấy tổ chức');
    });

    it.each([
      [500, 'internal'],
      [503, 'unavailable'],
      [0, 'network'],
    ])(
      'a %s (%s) is an unknown outcome: no Retry, nothing resent, list re-read',
      async (status) => {
        await openPanel();
        await type('#fp-invite-recipient', 'a@example.test');
        await submit();
        const request = await createRequest();
        if (status === 0) {
          request.error(new ProgressEvent('error'));
        } else {
          problem(request, status, { traceId: 'trace-x' });
        }
        await settle();

        expect(text('fp-invitation-create-panel .alert p')).toBe(
          INVITATION_OUTCOME_UNKNOWN_MESSAGE,
        );
        expect(buttonNamed('Thử lại', panel() ?? el())).toBeUndefined();
        if (status !== 0) {
          expect(text('fp-invitation-create-panel .trace')).toContain(
            'trace-x',
          );
        }
        await answer([pending]); // The list is read again, once.
        expect(backend.match(isCreate('org-acme'))).toHaveLength(0);
      },
    );
  });

  describe('the one-time token', () => {
    it('is shown once with the NOT_SENT notice, and appears in the list without it', async () => {
      await openPanel();
      await createOne();

      expect(tokenShown()).toBe(TOKEN);
      expect(text('fp-invitation-create-panel [role=status]')).toContain(
        'new@example.test',
      );
      const delivery = panel()?.querySelector('.delivery');
      expect(delivery?.getAttribute('data-delivery')).toBe('NOT_SENT');
      expect(squash(delivery?.textContent)).toContain('chưa được gửi');
      expect(el().textContent).not.toMatch(/đã gửi/i);
      expect(text('fp-invitation-create-panel .warning')).toContain(
        'chỉ hiển thị một lần',
      );

      // The list is read again; it never carries a token.
      await answer([created().invitation, pending]);
      expect(recipients()).toEqual([
        'new@example.test',
        'pending@example.test',
      ]);
      expect(el().querySelector('table')?.textContent).not.toContain(TOKEN);
    });

    it('is never stored, put in the URL or router state, or logged', async () => {
      const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
        (method) => vi.spyOn(console, method),
      );
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      await openPanel();
      await createOne();
      await answer([]);

      expect(tokenShown()).toBe(TOKEN);
      expectTokenNowhereElse();
      for (const call of setItem.mock.calls) {
        expect(JSON.stringify(call)).not.toContain(TOKEN);
      }
      for (const spy of spies) {
        for (const call of spy.mock.calls) {
          expect(JSON.stringify(call)).not.toContain(TOKEN);
        }
      }
    });

    it('is copied at the user’s request', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      });
      await openPanel();
      await createOne();
      await answer([]);

      buttonNamed('Sao chép mã', panel() ?? el())?.click();
      await settle();
      expect(writeText).toHaveBeenCalledExactlyOnceWith(TOKEN);
      expect(text('fp-invitation-create-panel .copy-status')).toBe(
        'Đã sao chép mã lời mời.',
      );
    });

    it('says so when copying fails', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
        configurable: true,
      });
      await openPanel();
      await createOne();
      await answer([]);

      buttonNamed('Sao chép mã', panel() ?? el())?.click();
      await settle();
      expect(text('fp-invitation-create-panel .copy-status')).toContain(
        'Không sao chép được',
      );
      expect(tokenShown()).toBe(TOKEN);
    });

    it('is dropped by "Tạo lời mời khác"', async () => {
      await openPanel();
      await createOne();
      await answer([]);

      buttonNamed('Tạo lời mời khác', panel() ?? el())?.click();
      await settle();
      expect(tokenShown()).toBeNull();
      expect(el().textContent).not.toContain(TOKEN);
      expect(
        panel()?.querySelector<HTMLInputElement>('#fp-invite-recipient')?.value,
      ).toBe('');
    });

    it('is dropped by "Đóng"', async () => {
      await openPanel();
      await createOne();
      await answer([]);

      buttonNamed('Đóng', panel() ?? el())?.click();
      await settle();
      expect(panel()).toBeNull();
      expect(document.body.textContent).not.toContain(TOKEN);
      // Opening again starts afresh.
      buttonNamed('Tạo lời mời', el())?.click();
      await settle();
      expect(tokenShown()).toBeNull();
    });

    it('is dropped on leaving the page', async () => {
      await openPanel();
      await createOne();
      await answer([]);

      await harness.navigateByUrl('/organizations/org-acme');
      await settle();
      expect(document.body.textContent).not.toContain(TOKEN);
      expect(document.querySelector('#fp-invite-token')).toBeNull();
    });

    it('is dropped on switching organization', async () => {
      await openPanel();
      await createOne();
      await answer([]);

      await harness.navigateByUrl('/organizations/org-globex/invitations');
      await settle();
      expect(document.body.textContent).not.toContain(TOKEN);
      (await profileRequest('org-globex')).flush(globex);
      await settle();
      await answer([], 1, 0, 'org-globex');
      expect(panel()).toBeNull();
      expect(document.body.textContent).not.toContain(TOKEN);
    });

    it('is dropped at once on sign-out', async () => {
      await openPanel();
      await createOne();
      await answer([]);

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();
      expect(document.body.textContent).not.toContain(TOKEN);
      expect(panel()).toBeNull();
      await respondToLogout();
      await signedOut;
    });

    it('is dropped when another user signs in', async () => {
      await openPanel();
      await createOne();
      await answer([]);

      await signInForTest(aUser({ id: OTHER_USER }));
      await respondWithOrganizations([acme]);
      await settle();
      expect(document.body.textContent).not.toContain(TOKEN);
      (await profileRequest()).flush(acme);
      await settle();
      await answer([]);
      expect(panel()).toBeNull();
    });

    it('a create answered after sign-out shows nothing', async () => {
      await openPanel();
      await type('#fp-invite-recipient', 'a@example.test');
      await submit();
      const request = await createRequest();

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();
      expect(request.cancelled).toBe(true);
      expect(panel()).toBeNull();
      await respondToLogout();
      await signedOut;
    });
  });

  describe('revoke', () => {
    async function askToRevoke(row = 'pending@example.test') {
      el()
        .querySelector<HTMLButtonElement>(
          `button[aria-label="Thu hồi lời mời gửi tới ${row}"]`,
        )
        ?.click();
      await settle();
    }
    const dialog = () =>
      document.querySelector('fp-ui-confirm-dialog') as HTMLElement | null;
    const confirm = async (label = 'Thu hồi lời mời') => {
      const button = Array.from(
        document.querySelectorAll<HTMLButtonElement>('button'),
      ).find((candidate) => squash(candidate.textContent) === label);
      button?.click();
      await settle();
    };

    it('is offered only on pending invitations whose roles the actor could grant', async () => {
      await open(as(['MANAGER']));
      const expired = anInvitation({
        id: 'inv-expired',
        recipient: 'late@example.test',
        expiresAt: '2020-01-01T00:00:00+00:00',
      });
      await answer([pending, managerInvite, revoked, expired]);

      expect(revokeButtons()).toEqual([
        'Thu hồi lời mời gửi tới pending@example.test',
      ]);
    });

    it('asks first, then sends once and reads the list again', async () => {
      await open();
      await answer([pending, revoked]);
      await askToRevoke();

      expect(squash(dialog()?.textContent)).toContain('không thể khôi phục');
      expect(backend.match(isRevoke('org-acme'))).toHaveLength(0);
      await confirm();
      await confirm(); // Busy: ignored.
      const request = await revokeRequest();
      expect(request.request.url).toBe(
        '/api/organizations/org-acme/invitations/inv-pending/revoke',
      );
      request.flush({ ...pending, status: 'REVOKED' });
      await settle();

      expect(dialog()).toBeNull();
      expect(text('.notice')).toBe(
        'Đã thu hồi lời mời gửi tới pending@example.test.',
      );
      await answer([{ ...pending, status: 'REVOKED' }, revoked]);
      expect(revokeButtons()).toEqual([]);
    });

    it('cancelling sends nothing', async () => {
      await open();
      await answer([pending]);
      await askToRevoke();
      await confirm('Hủy');
      expect(dialog()).toBeNull();
      expect(backend.match(isRevoke('org-acme'))).toHaveLength(0);
    });

    it.each([
      E.InvitationExpired,
      E.InvitationAlreadyAccepted,
      E.InvitationAlreadyRejected,
      E.InvitationRevoked,
    ])('422 %s explains and reads the list again', async (errorCode) => {
      await open();
      await answer([pending]);
      await askToRevoke();
      await confirm();
      problem(await revokeRequest(), 422, { errorCode });
      await settle();

      expect(dialog()).toBeNull();
      expect(text('.notice')).toContain('Danh sách lời mời đã được tải lại.');
      expect(el().textContent).not.toContain('Server text.');
      await answer([{ ...pending, status: 'EXPIRED' }]);
      expect(backend.match(isRevoke('org-acme'))).toHaveLength(0);
    });

    it('403 reads the permissions and the list again, without resending', async () => {
      await open();
      await answer([pending]);
      await askToRevoke();
      await confirm();
      problem(await revokeRequest(), 403, { errorCode: E.RoleNotGrantable });
      await settle();

      expect(dialog()).toBeNull();
      expect(text('.notice')).toBeTruthy();
      (await profileRequest()).flush(acme);
      await answer([pending]);
      expect(backend.match(isRevoke('org-acme'))).toHaveLength(0);
    });

    it('404 Invitation.NotFound reads the list again', async () => {
      await open();
      await answer([pending]);
      await askToRevoke();
      await confirm();
      problem(await revokeRequest(), 404, {
        errorCode: E.InvitationNotFound,
      });
      await settle();
      expect(text('.notice')).toContain('Danh sách lời mời đã được tải lại.');
      await answer([]);
    });

    it('a 5xx keeps the dialog open with the trace id; Retry is the user’s choice', async () => {
      await open();
      await answer([pending]);
      await askToRevoke();
      await confirm();
      problem(await revokeRequest(), 503, { traceId: 'trace-rv' });
      await settle();

      expect(dialog()).not.toBeNull();
      expect(text('.dialog-error')).toBeTruthy();
      expect(squash(dialog()?.textContent)).toContain('trace-rv');
      expect(backend.match(isRevoke('org-acme'))).toHaveLength(0);

      await confirm('Thử lại');
      (await revokeRequest()).flush({ ...pending, status: 'REVOKED' });
      await settle();
      expect(dialog()).toBeNull();
      await answer([]);
    });

    it('a revocation answered after another user signed in is ignored', async () => {
      await open();
      await answer([pending]);
      await askToRevoke();
      await confirm();
      const request = await revokeRequest();

      await signInForTest(aUser({ id: OTHER_USER }));
      await respondWithOrganizations([acme]);
      await settle();
      expect(dialog()).toBeNull();
      expect(el().querySelector('table')).toBeNull();
      if (!request.cancelled) {
        request.flush({ ...pending, status: 'REVOKED' });
      }
      (await profileRequest()).flush(as(['MANAGER']));
      await settle();
      await answer([]);
      expect(el().querySelector('.notice')).toBeNull();
    });
  });
});
