import type { Page, Route } from '@playwright/test';
import {
  OrganizationMemberStatuses,
  OrganizationRoles,
  OrganizationTypes,
  type Organization,
  type OrganizationMember,
  type UserAccount,
} from '@freight-platform/models';
import {
  aMembership,
  aPage,
  someTokens,
  theDefaultOrganizationRoles,
} from '@freight-platform/models/testing';

/** The Development cookie of FreightPlatformBE (`appsettings.Development.json`). */
export const REFRESH_COOKIE = 'FreightPlatform.Refresh';

/**
 * `OrganizationRolePolicy.Ranks`, written here on its own (not taken from the
 * roles the app reads), so the fake's rank checks cannot agree with the app's
 * by construction. Unknown codes rank 0.
 */
const RANKS: Readonly<Record<string, number>> = {
  OWNER: 100,
  ADMIN: 80,
  MANAGER: 60,
  DISPATCHER: 40,
  ACCOUNTANT: 40,
  DRIVER: 20,
  MEMBER: 20,
};
const rankOf = (roles: readonly string[]) =>
  Math.max(0, ...roles.map((role) => RANKS[role] ?? 0));
/** `Organization.RoleCodesOf`: highest rank first, then by code. */
const byRank = (roles: readonly string[]) =>
  [...roles].sort(
    (a, b) => (RANKS[b] ?? 0) - (RANKS[a] ?? 0) || (a < b ? -1 : a > b ? 1 : 0),
  );

/** The API's `:guid` route constraint. */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Network-level stand-in for the FreightPlatform Web API in **browser mode**,
 * answering the `/api/auth` and `/api/organizations` endpoints the web clients
 * use with bodies shaped like the real DTOs. Like the API it:
 * - refuses auth requests without `X-FP-Client: browser`, without a JSON body,
 *   or with a refresh token in the body;
 * - keeps the refresh token only in an HttpOnly cookie (`Path=/api/auth`) in
 *   the browser context's cookie jar, shared by every tab, and rotates it on
 *   each refresh; responses never contain it;
 * - signs in the account of the login `identifier` (the constructor's `user`
 *   unless `accounts` names another), replacing the browser's session;
 * - answers `GET /api/organizations` for the user the access token was
 *   issued to (`organizationsByUser`, else `organizations`), applying the
 *   `type` filter and `page`/`pageSize` paging like the API;
 * - answers `GET /api/organizations/{id}` with the organization and the
 *   caller's membership, or 404 `Organization.NotFound` for a non-member;
 * - creates organizations (`POST /api/organizations`) with the API's code,
 *   name and type checks and its unique code (409
 *   `Organization.CodeAlreadyExists`); the creator becomes OWNER and the new
 *   organization is listed for them afterwards.
 * - updates a profile (`PUT /api/organizations/{id}`) with the API's order of
 *   checks: 401 without a known token, 404 for a non-member, 403 without
 *   ORGANIZATION.UPDATE, 422 `Organization.NotActive`, then the first invalid
 *   field (type, name, tax code, e-mail, phone; name, tax code and phone
 *   are normalized as the API does, the e-mail check is simpler). Only a request that passes them all meets an `updateFailures`
 *   entry. A successful update replaces all five fields, and the updated
 *   organization is what every member who can access it then reads.
 * - lists members (`GET /api/organizations/{id}/members`) like
 *   ListMembersHandler: 401, 404 for a non-member, 403 without MEMBER.READ,
 *   400 for an unknown status (`OrganizationMember.StatusInvalid`) or role
 *   (`OrganizationRole.Unknown`) or bad paging (`Paging.Invalid`); then
 *   current members (not REMOVED) unless a status is given, the role filter,
 *   joined date then id order, and the page. Members come from
 *   `membersByOrganization`.
 * - reads one member (`GET /api/organizations/{id}/members/{memberId}`) like
 *   GetMemberHandler: 401, 404 `Organization.NotFound` for a non-member, 403
 *   for someone else's membership without MEMBER.READ (one's own is always
 *   readable), then 404 `OrganizationMember.NotFound` for a member id not in
 *   this organization; an organization or member id that is not a GUID gets
 *   a bare 404 (the route's `:guid` constraints).
 * - lists the roles (`GET /api/organizations/{id}/roles`) like
 *   ListOrganizationRolesHandler: 401, 404 for a non-member, then the default
 *   roles, highest rank first.
 * - suspends, reactivates and removes members (`POST …/members/{id}/suspend`,
 *   `POST …/reactivate`, `DELETE …/members/{id}`) like
 *   ChangeMemberStatusHandler: 401, 404 `Organization.NotFound` for a
 *   non-member, 403 without MEMBER.MANAGE, 422 `Organization.NotActive`, 404
 *   `OrganizationMember.NotFound` (also for a REMOVED member: `FindMember`
 *   skips them), 422 `OrganizationMember.CannotManageSelf`,
 *   403 `OrganizationMember.NotManageable` unless the caller's highest rank is
 *   strictly above the member's, then the member's status (422
 *   `OrganizationMember.NotActive`, `.NotSuspended`).
 *   Only a request that passes them all meets a `memberStatusFailures` entry.
 *   A change sets the status and its timestamps as the domain does, and is
 *   what the members list and detail then return.
 * - assigns and removes roles (`PUT` / `DELETE …/members/{id}/roles/{code}`)
 *   like MemberRolesHandler: 401, 404 `Organization.NotFound` for a
 *   non-member, 403 without ROLE.ASSIGN, 422 `Organization.NotActive`, 400
 *   `OrganizationRole.Unknown` (the code trimmed and upper-cased), 404
 *   `OrganizationMember.NotFound` (REMOVED members too), 422
 *   `OrganizationMember.CannotManageSelf`, 403
 *   `OrganizationMember.NotManageable` unless the caller outranks the member,
 *   403 `OrganizationRole.NotGrantable` for OWNER or a role not ranked below
 *   the caller; then the domain: assigning a held role or removing an absent
 *   one answers 200 with the member unchanged (no `updatedAt` change), and
 *   removing the last role 422 `OrganizationMember.RoleRequired`. Suspended
 *   members' roles may change. Only a request that passes them all meets a
 *   `roleChangeFailures` entry. Roles come back highest rank first.
 *
 * Its own checks are written independently of the app's, so they cannot
 * agree with it by construction.
 * It records what the application sent and the tokens it issued.
 */
export class FakeApi {
  readonly loginBodies: unknown[] = [];
  readonly refreshBodies: unknown[] = [];
  readonly logoutBodies: unknown[] = [];
  readonly organizationAuthHeaders: (string | undefined)[] = [];
  /** Every access and refresh token issued, to check they never leak. */
  readonly issuedTokens: string[] = [];
  /** User id of each access token issued. */
  private readonly tokenOwners = new Map<string, string>();
  /** Answer refresh-token with 401 and the memberships request with 401 (session revoked server-side). */
  revokeSession = false;
  /** Answer refresh-token with this status (e.g. 503) instead of handling it. */
  refreshFailure: number | null = null;
  /**
   * Statuses to answer the next organization list page requests with, one
   * each. The header's memberships request (`pageSize=100`, sent by
   * `OrganizationContext`) is never failed by this, so tests do not depend on
   * which of the two is sent first.
   */
  readonly listFailures: number[] = [];
  /** Statuses to answer the next `POST /api/organizations` requests with, one each. */
  readonly createFailures: number[] = [];
  /**
   * Statuses to answer the next successful creations with, one each: the
   * organization IS created, but the answer is that status (a lost response
   * or a failure after the commit).
   */
  readonly createdButFailed: number[] = [];
  /** Statuses to answer the next `GET /api/organizations/{id}` requests with, one each. */
  readonly profileFailures: number[] = [];
  /** Id of each `GET /api/organizations/{id}` received, in order. */
  readonly profileRequests: string[] = [];
  /**
   * Answers for the next `PUT /api/organizations/{id}` requests that pass
   * every check (401, 404, 403, 422, 400 come first, as in the API), one each
   * (e.g. 409 `Organization.ConcurrentModification`). Without `applied` the
   * organization is left unchanged; with `applied` the update IS made first
   * (a lost or failed answer after the commit).
   */
  readonly updateFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Body of each `PUT /api/organizations/{id}` received, in order. */
  readonly updateBodies: Record<string, unknown>[] = [];
  /** The members of each organization, by organization id (any order). */
  readonly membersByOrganization: Record<
    string,
    readonly OrganizationMember[]
  > = {};
  /**
   * Answers for the next members requests that pass every check (401, 404,
   * 403, 400 come first, as in the API), one each, instead of the list.
   */
  readonly memberFailures: { status: number; errorCode?: string }[] = [];
  /** Query string of each members request received, in order. */
  readonly memberListQueries: string[] = [];
  /**
   * Answers for the next member detail requests that pass every check (401,
   * 404, 403 come first, as in the API), one each, instead of the member.
   */
  readonly memberDetailFailures: { status: number; errorCode?: string }[] = [];
  /** Path of each member detail request received, in order. */
  readonly memberDetailRequests: string[] = [];
  /**
   * Answers for the next status changes that pass every check, one each.
   * Without `applied` the member is left unchanged; with it the change IS
   * made first (a lost or failed answer after the commit).
   */
  readonly memberStatusFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Method and path of each status change received, in order. */
  readonly memberStatusRequests: string[] = [];
  /** Path of each roles request received, in order. */
  readonly roleRequests: string[] = [];
  /**
   * Answers for the next role changes that pass every check, one each, like
   * `memberStatusFailures` (`applied`: the change IS made first).
   */
  readonly roleChangeFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Method and path of each role change received, in order. */
  readonly roleChangeRequests: string[] = [];
  /** Profile changes made through the API, by organization id. */
  private readonly edits = new Map<string, Partial<Organization>>();
  /** Body of each `POST /api/organizations` received, in order. */
  readonly createBodies: Record<string, unknown>[] = [];
  /** Organizations created through the API, with their creator. */
  private readonly created: { owner: string; organization: Organization }[] =
    [];
  /** Query string of each `GET /api/organizations` answered, in order. */
  readonly organizationListQueries: string[] = [];
  private currentRefreshToken: string | null = null;
  private issued = 0;
  /** The account of the browser's session (the cookie). */
  private sessionUser: UserAccount;

  constructor(
    private readonly user: UserAccount,
    private readonly organizations: readonly Organization[] = [],
    private readonly accounts: Readonly<Record<string, UserAccount>> = {},
    private readonly organizationsByUser: Readonly<
      Record<string, readonly Organization[]>
    > = {},
  ) {
    this.sessionUser = user;
  }

  async install(page: Page): Promise<void> {
    await page.route('**/api/**', (route) => this.handle(page, route));
  }

  private async handle(page: Page, route: Route): Promise<void> {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (path.startsWith('/api/auth/')) {
      const headers = await request.allHeaders();
      const body = request.postDataJSON() as Record<string, unknown> | null;
      if (headers['x-fp-client'] !== 'browser') {
        return problem(route, 400, 'Auth.ClientModeInvalid');
      }
      if (!headers['content-type']?.startsWith('application/json')) {
        return problem(route, 415, 'Auth.BrowserContentTypeInvalid');
      }
      if (body && 'refreshToken' in body) {
        return problem(route, 400, 'Auth.RefreshTokenNotAllowedInBody');
      }
      const cookie = readCookie(headers['cookie'], REFRESH_COOKIE);

      if (path === '/api/auth/login') {
        this.loginBodies.push(body);
        const identifier = String(body?.['identifier'] ?? '');
        this.sessionUser = this.accounts[identifier] ?? this.user;
        return this.issueTokens(page, route);
      }
      if (path === '/api/auth/refresh-token') {
        this.refreshBodies.push(body);
        if (this.refreshFailure !== null) {
          return problem(route, this.refreshFailure);
        }
        if (
          this.revokeSession ||
          !cookie ||
          cookie !== this.currentRefreshToken
        ) {
          await this.deleteCookie(page);
          return problem(route, 401, 'Auth.InvalidRefreshToken');
        }
        return this.issueTokens(page, route);
      }
      if (path === '/api/auth/logout') {
        this.logoutBodies.push(body);
        this.currentRefreshToken = null;
        await this.deleteCookie(page);
        return route.fulfill({ status: 204 });
      }
    }
    if (path === '/api/organizations') {
      this.organizationAuthHeaders.push(request.headers()['authorization']);
      if (this.revokeSession) {
        return route.fulfill({ status: 401 });
      }
      if (request.method() === 'POST') {
        return this.createOrganization(route);
      }
      const url = new URL(request.url());
      const isMemberships = url.searchParams.get('pageSize') === '100';
      const failure = isMemberships ? undefined : this.listFailures.shift();
      if (failure) {
        return problem(route, failure);
      }
      const owner = this.ownerOf(request.headers()['authorization']);
      const all = owner ? this.organizationsOf(owner) : this.organizations;
      // Like ListMyOrganizationsHandler: an optional type filter (trimmed,
      // case-insensitive, 400 Organization.TypeInvalid when unknown), then
      // PageRequest (page 1..100000, page size 1..100, default 20), sorted by
      // name then id (OrganizationReadStore).
      const type = url.searchParams.get('type')?.trim().toUpperCase() || null;
      if (type && !(OrganizationTypes as readonly string[]).includes(type)) {
        return problem(route, 400, 'Organization.TypeInvalid');
      }
      const page = Number(url.searchParams.get('page') ?? 1);
      const pageSize = Number(url.searchParams.get('pageSize') ?? 20);
      if (
        !(Number.isInteger(page) && page >= 1 && page <= 100_000) ||
        !(Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 100)
      ) {
        return problem(route, 400, 'Paging.Invalid');
      }
      const matching = (
        type ? all.filter((o) => o.organizationType === type) : all
      )
        .slice()
        .sort(
          (a, b) =>
            a.organizationName.localeCompare(b.organizationName, undefined, {
              sensitivity: 'base',
            }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        );
      this.organizationListQueries.push(url.search);
      return route.fulfill({
        json: aPage(
          matching.slice((page - 1) * pageSize, page * pageSize),
          page,
          pageSize,
          matching.length,
        ),
      });
    }
    const roles = /^\/api\/organizations\/([^/]+)\/roles$/.exec(path);
    if (roles && request.method() === 'GET') {
      this.roleRequests.push(path);
      return this.listRoles(route, decodeURIComponent(roles[1]));
    }
    const roleChange =
      /^\/api\/organizations\/([^/]+)\/members\/([^/]+)\/roles\/([^/]+)$/.exec(
        path,
      );
    if (
      roleChange &&
      (request.method() === 'PUT' || request.method() === 'DELETE')
    ) {
      this.roleChangeRequests.push(`${request.method()} ${path}`);
      if (!GUID.test(roleChange[1]) || !GUID.test(roleChange[2])) {
        return route.fulfill({ status: 404 }); // No route matches (`:guid`).
      }
      return this.changeMemberRole(
        route,
        decodeURIComponent(roleChange[1]),
        decodeURIComponent(roleChange[2]),
        decodeURIComponent(roleChange[3]),
        request.method() === 'PUT',
      );
    }
    const statusChange =
      /^\/api\/organizations\/([^/]+)\/members\/([^/]+)(\/suspend|\/reactivate)?$/.exec(
        path,
      );
    const change =
      statusChange && request.method() === 'POST' && statusChange[3]
        ? statusChange[3] === '/suspend'
          ? 'suspend'
          : 'reactivate'
        : statusChange && request.method() === 'DELETE' && !statusChange[3]
          ? 'remove'
          : null;
    if (statusChange && change) {
      this.memberStatusRequests.push(`${request.method()} ${path}`);
      if (!GUID.test(statusChange[1]) || !GUID.test(statusChange[2])) {
        return route.fulfill({ status: 404 }); // No route matches (`:guid`).
      }
      return this.changeMemberStatus(
        route,
        decodeURIComponent(statusChange[1]),
        decodeURIComponent(statusChange[2]),
        change,
      );
    }
    const member = /^\/api\/organizations\/([^/]+)\/members\/([^/]+)$/.exec(
      path,
    );
    if (member && request.method() === 'GET') {
      this.memberDetailRequests.push(path);
      if (!GUID.test(member[1]) || !GUID.test(member[2])) {
        return route.fulfill({ status: 404 }); // No route matches (`:guid`).
      }
      return this.getMember(
        route,
        decodeURIComponent(member[1]),
        decodeURIComponent(member[2]),
      );
    }
    const members = /^\/api\/organizations\/([^/]+)\/members$/.exec(path);
    if (members && request.method() === 'GET') {
      return this.listMembers(route, decodeURIComponent(members[1]));
    }
    const profile = /^\/api\/organizations\/([^/]+)$/.exec(path);
    if (profile && request.method() === 'GET') {
      return this.getOrganization(route, decodeURIComponent(profile[1]));
    }
    if (profile && request.method() === 'PUT') {
      return this.updateOrganization(route, decodeURIComponent(profile[1]));
    }
    return problem(route, 404);
  }

  /**
   * Like GetOrganizationHandler: the profile with the caller's membership, or
   * 404 `Organization.NotFound` for anyone who is not an active member.
   */
  private getOrganization(route: Route, organizationId: string) {
    const request = route.request();
    this.profileRequests.push(organizationId);
    const failure = this.profileFailures.shift();
    if (failure) {
      return problem(route, failure);
    }
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const organization = this.organizationsOf(owner).find(
      (o) => o.id === organizationId,
    );
    return organization
      ? route.fulfill({ json: organization })
      : problem(route, 404, 'Organization.NotFound');
  }

  /** The organizations `owner` is an active member of, with their latest profile. */
  private organizationsOf(owner: string): readonly Organization[] {
    return [
      ...(this.organizationsByUser[owner] ?? this.organizations),
      ...this.created
        .filter((entry) => entry.owner === owner)
        .map((entry) => entry.organization),
    ].map((o) => ({ ...o, ...this.edits.get(o.id) }));
  }

  /** Like GetMemberHandler (see the class comment). */
  private getMember(route: Route, organizationId: string, memberId: string) {
    const owner = this.ownerOf(route.request().headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const organization = this.organizationsOf(owner).find(
      (o) => o.id === organizationId,
    );
    if (!organization) {
      return problem(route, 404, 'Organization.NotFound');
    }
    const own =
      organization.membership.memberId.toLowerCase() === memberId.toLowerCase();
    if (
      !own &&
      !organization.membership.permissions.includes('ORGANIZATIONS.MEMBER.READ')
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    const found = (this.membersByOrganization[organizationId] ?? []).find(
      (m) => m.id.toLowerCase() === memberId.toLowerCase(),
    );
    if (!found) {
      return problem(route, 404, 'OrganizationMember.NotFound');
    }
    const failure = this.memberDetailFailures.shift();
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ json: found });
  }

  /** Like ListOrganizationRolesHandler (see the class comment). */
  private listRoles(route: Route, organizationId: string) {
    const owner = this.ownerOf(route.request().headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    if (!this.organizationsOf(owner).some((o) => o.id === organizationId)) {
      return problem(route, 404, 'Organization.NotFound');
    }
    return route.fulfill({ json: theDefaultOrganizationRoles() });
  }

  /** Like ChangeMemberStatusHandler (see the class comment). */
  private changeMemberStatus(
    route: Route,
    organizationId: string,
    memberId: string,
    change: 'suspend' | 'reactivate' | 'remove',
  ) {
    const owner = this.ownerOf(route.request().headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const organization = this.organizationsOf(owner).find(
      (o) => o.id === organizationId,
    );
    if (!organization) {
      return problem(route, 404, 'Organization.NotFound');
    }
    if (
      !organization.membership.permissions.includes(
        'ORGANIZATIONS.MEMBER.MANAGE',
      )
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    if (organization.status !== 'ACTIVE') {
      return problem(route, 422, 'Organization.NotActive');
    }
    const members = this.membersByOrganization[organizationId] ?? [];
    // `FindMember`: current (ACTIVE or SUSPENDED) members only.
    const target = members.find(
      (m) =>
        m.id.toLowerCase() === memberId.toLowerCase() && m.status !== 'REMOVED',
    );
    if (!target) {
      return problem(route, 404, 'OrganizationMember.NotFound');
    }
    if (
      target.id.toLowerCase() === organization.membership.memberId.toLowerCase()
    ) {
      return problem(route, 422, 'OrganizationMember.CannotManageSelf');
    }
    if (rankOf(organization.membership.roles) <= rankOf(target.roles)) {
      return problem(route, 403, 'OrganizationMember.NotManageable');
    }
    const refused =
      change === 'suspend' && target.status !== 'ACTIVE'
        ? 'OrganizationMember.NotActive'
        : change === 'reactivate' && target.status !== 'SUSPENDED'
          ? 'OrganizationMember.NotSuspended'
          : null;
    if (refused) {
      return problem(route, 422, refused);
    }
    // Passed every check: an injected answer applies only now.
    const failure = this.memberStatusFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    const now = new Date().toISOString();
    const changed: OrganizationMember =
      change === 'suspend'
        ? { ...target, status: 'SUSPENDED', suspendedAt: now, updatedAt: now }
        : change === 'reactivate'
          ? { ...target, status: 'ACTIVE', suspendedAt: null, updatedAt: now }
          : { ...target, status: 'REMOVED', leftAt: now, updatedAt: now };
    this.membersByOrganization[organizationId] = members.map((m) =>
      m === target ? changed : m,
    );
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ json: changed });
  }

  /** Like MemberRolesHandler (see the class comment). */
  private changeMemberRole(
    route: Route,
    organizationId: string,
    memberId: string,
    roleCode: string,
    assign: boolean,
  ) {
    const owner = this.ownerOf(route.request().headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const organization = this.organizationsOf(owner).find(
      (o) => o.id === organizationId,
    );
    if (!organization) {
      return problem(route, 404, 'Organization.NotFound');
    }
    if (
      !organization.membership.permissions.includes('ORGANIZATIONS.ROLE.ASSIGN')
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    if (organization.status !== 'ACTIVE') {
      return problem(route, 422, 'Organization.NotActive');
    }
    const code = roleCode.trim().toUpperCase();
    if (!(code in RANKS)) {
      return problem(route, 400, 'OrganizationRole.Unknown');
    }
    const members = this.membersByOrganization[organizationId] ?? [];
    const target = members.find(
      (m) =>
        m.id.toLowerCase() === memberId.toLowerCase() && m.status !== 'REMOVED',
    );
    if (!target) {
      return problem(route, 404, 'OrganizationMember.NotFound');
    }
    if (
      target.id.toLowerCase() === organization.membership.memberId.toLowerCase()
    ) {
      return problem(route, 422, 'OrganizationMember.CannotManageSelf');
    }
    const actorRank = rankOf(organization.membership.roles);
    if (actorRank <= rankOf(target.roles)) {
      return problem(route, 403, 'OrganizationMember.NotManageable');
    }
    if (code === 'OWNER' || actorRank <= RANKS[code]) {
      return problem(route, 403, 'OrganizationRole.NotGrantable');
    }
    const held = target.roles.includes(code);
    if (!assign && held && target.roles.length === 1) {
      return problem(route, 422, 'OrganizationMember.RoleRequired');
    }
    // Passed every check: an injected answer applies only now.
    const failure = this.roleChangeFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    let result = target;
    if (assign !== held) {
      // A change (not a no-op): the member's `updatedAt` moves.
      result = {
        ...target,
        roles: byRank(
          assign
            ? [...target.roles, code]
            : target.roles.filter((role) => role !== code),
        ),
        updatedAt: new Date().toISOString(),
      };
      this.membersByOrganization[organizationId] = members.map((m) =>
        m === target ? result : m,
      );
    }
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ json: { ...result, roles: byRank(result.roles) } });
  }

  /** Like ListMembersHandler (see the class comment). */
  private listMembers(route: Route, organizationId: string) {
    const request = route.request();
    const url = new URL(request.url());
    this.memberListQueries.push(url.search);
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const organization = this.organizationsOf(owner).find(
      (o) => o.id === organizationId,
    );
    if (!organization) {
      return problem(route, 404, 'Organization.NotFound');
    }
    if (
      !organization.membership.permissions.includes('ORGANIZATIONS.MEMBER.READ')
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    const status = url.searchParams.get('status')?.trim().toUpperCase() || null;
    if (
      status &&
      !(OrganizationMemberStatuses as readonly string[]).includes(status)
    ) {
      return problem(route, 400, 'OrganizationMember.StatusInvalid');
    }
    const role = url.searchParams.get('role')?.trim().toUpperCase() || null;
    if (
      role &&
      !(Object.values(OrganizationRoles) as string[]).includes(role)
    ) {
      return problem(route, 400, 'OrganizationRole.Unknown');
    }
    const page = Number(url.searchParams.get('page') ?? 1);
    const pageSize = Number(url.searchParams.get('pageSize') ?? 20);
    if (
      !(Number.isInteger(page) && page >= 1 && page <= 100_000) ||
      !(Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 100)
    ) {
      return problem(route, 400, 'Paging.Invalid');
    }
    const failure = this.memberFailures.shift();
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    const matching = (this.membersByOrganization[organizationId] ?? [])
      .filter((m) => (status ? m.status === status : m.status !== 'REMOVED'))
      .filter((m) => !role || m.roles.includes(role))
      // By instant, not by text: offsets may differ (+07:00 vs Z).
      .sort(
        (a, b) =>
          Date.parse(a.joinedAt) - Date.parse(b.joinedAt) ||
          a.id.localeCompare(b.id),
      );
    return route.fulfill({
      json: aPage(
        matching.slice((page - 1) * pageSize, page * pageSize),
        page,
        pageSize,
        matching.length,
      ),
    });
  }

  /** Like UpdateOrganizationHandler (see the class comment). */
  private updateOrganization(route: Route, organizationId: string) {
    const request = route.request();
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
    this.updateBodies.push(body);
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const organization = this.organizationsOf(owner).find(
      (o) => o.id === organizationId,
    );
    if (!organization) {
      return problem(route, 404, 'Organization.NotFound');
    }
    if (
      !organization.membership.permissions.includes(
        'ORGANIZATIONS.ORGANIZATION.UPDATE',
      )
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    if (organization.status !== 'ACTIVE') {
      return problem(route, 422, 'Organization.NotActive');
    }
    const text = (key: string) =>
      typeof body[key] === 'string' ? (body[key] as string) : '';
    const optional = (key: string) => text(key).trim() || null;
    const type = text('organizationType').trim().toUpperCase();
    if (!(OrganizationTypes as readonly string[]).includes(type)) {
      return problem(route, 400, 'Organization.TypeInvalid');
    }
    const name = text('organizationName').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 200) {
      return problem(route, 400, 'Organization.NameInvalid');
    }
    const taxCode =
      optional('taxCode')?.replace(/\s/g, '').toUpperCase() ?? null;
    if (taxCode !== null && !/^[A-Z0-9-]{5,20}$/.test(taxCode)) {
      return problem(route, 400, 'Organization.TaxCodeInvalid');
    }
    const email = optional('email')?.toLowerCase() ?? null;
    if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return problem(route, 400, 'Organization.EmailInvalid');
    }
    // Like NormalizePhoneNumber: raw input over 32 characters is refused;
    // spaces, dashes, dots and parentheses go; a leading 00 becomes +; E.164.
    const rawPhone = optional('phoneNumber');
    const phoneNumber =
      rawPhone === null
        ? null
        : rawPhone.replace(/[ \-.()]/g, '').replace(/^00/, '+');
    if (
      rawPhone !== null &&
      (text('phoneNumber').length > 32 ||
        !/^\+[1-9]\d{7,14}$/.test(phoneNumber ?? ''))
    ) {
      return problem(route, 400, 'Organization.PhoneNumberInvalid');
    }
    // Passed every check: an injected answer applies only now.
    const failure = this.updateFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    // Every field is replaced: what was not sent is cleared.
    this.edits.set(organizationId, {
      organizationName: name,
      organizationType: type as Organization['organizationType'],
      taxCode,
      email,
      phoneNumber,
      updatedAt: '2026-12-12T09:00:00+00:00',
    });
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({
      json: this.organizationsOf(owner).find((o) => o.id === organizationId),
    });
  }

  /** Like CreateOrganizationHandler, for the checks the E2E tests exercise. */
  private createOrganization(route: Route) {
    const request = route.request();
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
    this.createBodies.push(body);
    const failure = this.createFailures.shift();
    if (failure) {
      return problem(route, failure);
    }
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const text = (key: string) =>
      typeof body[key] === 'string' ? (body[key] as string) : '';
    const code = text('organizationCode').trim().toUpperCase();
    if (
      code.length < 3 ||
      code.length > 32 ||
      !/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(code)
    ) {
      return problem(route, 400, 'Organization.CodeInvalid');
    }
    const type = text('organizationType').trim().toUpperCase();
    if (!(OrganizationTypes as readonly string[]).includes(type)) {
      return problem(route, 400, 'Organization.TypeInvalid');
    }
    const name = text('organizationName').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 200) {
      return problem(route, 400, 'Organization.NameInvalid');
    }
    const taken = [
      ...this.organizations,
      ...Object.values(this.organizationsByUser).flat(),
      ...this.created.map((entry) => entry.organization),
    ].some((o) => o.organizationCode === code);
    if (taken) {
      return problem(route, 409, 'Organization.CodeAlreadyExists');
    }
    const now = '2026-12-12T08:00:00+00:00';
    const organization: Organization = {
      id: `0193a8c0-0000-7000-8000-${String(this.created.length + 1).padStart(12, 'e')}`,
      organizationCode: code,
      organizationName: name,
      organizationType: type as Organization['organizationType'],
      taxCode: text('taxCode') || null,
      email: text('email') || null,
      phoneNumber: text('phoneNumber') || null,
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
      membership: aMembership(['OWNER']),
    };
    this.created.push({ owner, organization });
    const lost = this.createdButFailed.shift();
    if (lost) {
      return problem(route, lost);
    }
    return route.fulfill({ status: 201, json: organization });
  }

  private async issueTokens(page: Page, route: Route) {
    this.issued++;
    this.currentRefreshToken = `rt-${this.issued}-q3Jx4mT0aZ9bLk2wP8sV1nYc`;
    const tokens = someTokens(this.sessionUser);
    this.issuedTokens.push(tokens.accessToken, this.currentRefreshToken);
    this.tokenOwners.set(tokens.accessToken, this.sessionUser.id);
    await page.context().addCookies([
      {
        name: REFRESH_COOKIE,
        value: this.currentRefreshToken,
        domain: 'localhost',
        path: '/api/auth',
        httpOnly: true,
        secure: false,
        sameSite: 'Lax',
      },
    ]);
    return route.fulfill({ json: tokens });
  }

  /** The user an `Authorization: Bearer …` header's token was issued to. */
  ownerOf(authorization: string | undefined): string | null {
    const token = authorization?.replace(/^Bearer /, '');
    return (token && this.tokenOwners.get(token)) || null;
  }

  private deleteCookie(page: Page) {
    return page.context().clearCookies({ name: REFRESH_COOKIE });
  }
}

function readCookie(header: string | undefined, name: string): string | null {
  for (const part of header?.split(';') ?? []) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) {
      return value.join('=');
    }
  }
  return null;
}

function problem(route: Route, status: number, errorCode?: string) {
  return route.fulfill({
    status,
    contentType: 'application/problem+json',
    json: { status, errorCode, traceId: 'e2e' },
  });
}

export async function signIn(
  page: Page,
  url = '/',
  identifier = 'dispatcher@example.test',
): Promise<void> {
  await page.goto(url);
  await page.getByLabel('E-mail or phone number').fill(identifier);
  await page.getByLabel('Password').fill('Correct-horse-42');
  await page.getByRole('button', { name: 'Sign in' }).click();
}
