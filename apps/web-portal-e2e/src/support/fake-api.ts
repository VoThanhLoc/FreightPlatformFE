import type { Page, Route } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import {
  InvitationStatuses,
  OrganizationMemberStatuses,
  OrganizationRoles,
  OrganizationTypes,
  type CreatedInvitation,
  type Organization,
  type OrganizationInvitation,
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

/**
 * `ContactIdentifiers.NormalizeEmail`, written here on its own: trimmed, at
 * most 254 characters, no whitespace, one `@`, a host with an inner dot;
 * lower-cased. `null` when refused.
 */
const fakeEmail = (input: string): string | null => {
  const value = input.trim();
  const at = value.lastIndexOf('@');
  const host = value.slice(at + 1);
  return value.length <= 254 &&
    !/\s/.test(value) &&
    at > 0 &&
    !value.slice(0, at).includes('@') &&
    /^[^.].*\.[^.]+$/.test(host) &&
    !host.endsWith('.')
    ? value.toLowerCase()
    : null;
};
/**
 * `ContactIdentifiers.NormalizePhoneNumber`, written here on its own: raw
 * input over 32 characters is refused; spaces, dashes, dots and parentheses
 * go; a leading 00 becomes +; then E.164 (+, 8 to 15 digits, no leading 0).
 */
const fakePhone = (input: string): string | null => {
  if (!input.trim() || input.length > 32) {
    return null;
  }
  const compact = input.replace(/[ \-.()]/g, '').replace(/^00/, '+');
  return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : null;
};
/** `OrganizationInvitation.StatusAt`: an overdue PENDING one is EXPIRED. */
const statusAt = (invitation: OrganizationInvitation, now: number) =>
  invitation.status === 'PENDING' && Date.parse(invitation.expiresAt) <= now
    ? 'EXPIRED'
    : invitation.status;
/** `InvitationStatusErrors.For`. */
const NOT_PENDING: Readonly<Record<string, string>> = {
  EXPIRED: 'Invitation.Expired',
  ACCEPTED: 'Invitation.AlreadyAccepted',
  REJECTED: 'Invitation.AlreadyRejected',
  REVOKED: 'Invitation.Revoked',
};

/** The API's `:guid` route constraint. */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * What `[FromQuery] int?` model binding makes of a query value: absent or
 * blank is null; anything that is not an Int32 fails binding, which
 * `[ApiController]` answers with a 400 before the action runs.
 */
function boundInt(value: string | null): number | null | 'invalid' {
  const text = value?.trim() ?? '';
  if (!text) {
    return null;
  }
  const n = Number(text);
  return /^[+-]?\d+$/.test(text) && n >= -2147483648 && n <= 2147483647
    ? n
    : 'invalid';
}
/** A model validation failure (`[ApiController]`): 400 without an errorCode. */
const modelInvalid = (route: Route) =>
  route.fulfill({
    status: 400,
    contentType: 'application/problem+json',
    json: { status: 400, errors: { request: ['Invalid.'] }, traceId: 'e2e' },
  });
/** A JSON value System.Text.Json binds to `string?` (absent, null or a string). */
const bindsToString = (value: unknown) =>
  value === undefined || value === null || typeof value === 'string';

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
 * - lists, creates and revokes invitations (`…/invitations`) like
 *   OrganizationInvitationsController and its handlers:
 *   - list: 401, a model-binding 400 without a code for a `page` or
 *     `pageSize` that is not an Int32 (before the handler), 404
 *     `Organization.NotFound`, 403 without INVITATION.READ
 *     (any organization status), 400 `Invitation.StatusInvalid` (trimmed,
 *     any case), 400 `Paging.Invalid`; newest first (created, then id),
 *     with the status as of now (an overdue PENDING one is EXPIRED, also for
 *     the filter). Never a token.
 *   - create: 401; then `[ApiController]` model validation, before the
 *     handler and so before its 404/403/422: a 400 without a code for a
 *     missing or non-object body, an e-mail or phone that is not a string,
 *     roles that are not a list of strings, or the model limits (e-mail over
 *     254, phone over 32 characters, more than 7 roles); then the handler:
 *     404, 403 without
 *     INVITATION.MANAGE, 422 `Organization.NotActive`, 400
 *     `Invitation.RecipientRequired` unless exactly one of e-mail and phone,
 *     `.RecipientEmailInvalid`, `.RecipientPhoneInvalid` (normalized as
 *     `ContactIdentifiers` does), then each distinct role (default MEMBER;
 *     trimmed, upper-cased): 400 `OrganizationRole.Unknown`, 403
 *     `OrganizationRole.NotGrantable` (OWNER, or not ranked below the
 *     caller); 409 `Invitation.AlreadyPending` while a pending, unexpired
 *     invitation exists for that recipient. Then 201 with the invitation
 *     (expiring in 7 days), a fresh 43-character token and delivery
 *     `NOT_SENT`; only the invitation is kept, never the token.
 *   - revoke: 401, 404, 403 without INVITATION.MANAGE, 422
 *     `Organization.NotActive`, 404 `Invitation.NotFound`, 422 unless it
 *     is still pending as of now (`Invitation.Expired`, `.AlreadyAccepted`,
 *     `.AlreadyRejected`, `.Revoked`), 403 `OrganizationRole.NotGrantable`
 *     unless the caller could grant every role on it that still exists
 *     (roles the organization no longer has are left out, as the handler's
 *     `OfType<string>()` does). No body is read, so no model validation.
 *   Only requests that pass every check meet an `invitationCreateFailures`
 *   or `invitationRevokeFailures` entry.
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
  /** The invitations of each organization, by organization id (any order). */
  readonly invitationsByOrganization: Record<
    string,
    readonly OrganizationInvitation[]
  > = {};
  /** Query string of each invitations list request received, in order. */
  readonly invitationListQueries: string[] = [];
  /** Answers for the next list requests that pass every check, one each. */
  readonly invitationListFailures: { status: number; errorCode?: string }[] =
    [];
  /** Body of each create request received, in order. */
  readonly invitationBodies: Record<string, unknown>[] = [];
  /**
   * Answers for the next creates that pass every check, one each. With
   * `applied` the invitation IS created first (its token then lost).
   */
  readonly invitationCreateFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Path of each revoke request received, in order. */
  readonly invitationRevokeRequests: string[] = [];
  /** Like `invitationCreateFailures`, for revocations. */
  readonly invitationRevokeFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Every invitation token issued, to check they never leak. */
  readonly issuedInvitationTokens: string[] = [];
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
    const invitations = /^\/api\/organizations\/([^/]+)\/invitations$/.exec(
      path,
    );
    if (
      invitations &&
      (request.method() === 'GET' || request.method() === 'POST')
    ) {
      if (!GUID.test(invitations[1])) {
        return route.fulfill({ status: 404 }); // No route matches (`:guid`).
      }
      const organizationId = decodeURIComponent(invitations[1]);
      return request.method() === 'GET'
        ? this.listInvitations(route, organizationId)
        : this.createInvitation(route, organizationId);
    }
    const revoke =
      /^\/api\/organizations\/([^/]+)\/invitations\/([^/]+)\/revoke$/.exec(
        path,
      );
    if (revoke && request.method() === 'POST') {
      this.invitationRevokeRequests.push(path);
      if (!GUID.test(revoke[1]) || !GUID.test(revoke[2])) {
        return route.fulfill({ status: 404 }); // No route matches (`:guid`).
      }
      return this.revokeInvitation(
        route,
        decodeURIComponent(revoke[1]),
        decodeURIComponent(revoke[2]),
      );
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

  /** The caller's active organization, or the API's answer refusing it. */
  private memberOf(route: Route, organizationId: string) {
    const owner = this.ownerOf(route.request().headers()['authorization']);
    if (!owner) {
      return { refusal: route.fulfill({ status: 401 }) };
    }
    const organization = this.organizationsOf(owner).find(
      (o) => o.id === organizationId,
    );
    return organization
      ? { owner, organization }
      : { refusal: problem(route, 404, 'Organization.NotFound') };
  }

  /** Like ListInvitationsHandler (see the class comment). */
  private listInvitations(route: Route, organizationId: string) {
    const url = new URL(route.request().url());
    this.invitationListQueries.push(url.search);
    if (!this.ownerOf(route.request().headers()['authorization'])) {
      return route.fulfill({ status: 401 });
    }
    // Model binding of `int? page, int? pageSize`, before the handler.
    const page = boundInt(url.searchParams.get('page'));
    const pageSize = boundInt(url.searchParams.get('pageSize'));
    if (page === 'invalid' || pageSize === 'invalid') {
      return modelInvalid(route);
    }
    const found = this.memberOf(route, organizationId);
    if (!found.organization) {
      return found.refusal;
    }
    if (
      !found.organization.membership.permissions.includes(
        'ORGANIZATIONS.INVITATION.READ',
      )
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    const status = url.searchParams.get('status')?.trim().toUpperCase() || null;
    if (status && !(InvitationStatuses as readonly string[]).includes(status)) {
      return problem(route, 400, 'Invitation.StatusInvalid');
    }
    // PageRequest.Create (defaults 1 and 20).
    const p = page ?? 1;
    const size = pageSize ?? 20;
    if (p < 1 || p > 100_000 || size < 1 || size > 100) {
      return problem(route, 400, 'Paging.Invalid');
    }
    const failure = this.invitationListFailures.shift();
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    const now = Date.now();
    const matching = (this.invitationsByOrganization[organizationId] ?? [])
      .map((i) => ({ ...i, status: statusAt(i, now) }))
      .filter((i) => !status || i.status === status)
      .sort(
        (a, b) =>
          Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
          (b.id < a.id ? -1 : b.id > a.id ? 1 : 0),
      );
    return route.fulfill({
      json: aPage(
        matching.slice((p - 1) * size, p * size),
        p,
        size,
        matching.length,
      ),
    });
  }

  /** Like CreateInvitationHandler (see the class comment). */
  private createInvitation(route: Route, organizationId: string) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(route.request().postData() || 'null');
    } catch {
      parsed = undefined; // Not JSON at all.
    }
    const body = (
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed
        : {}
    ) as Record<string, unknown>;
    this.invitationBodies.push(body);
    if (!this.ownerOf(route.request().headers()['authorization'])) {
      return route.fulfill({ status: 401 });
    }
    // Model binding: [ApiController] requires a JSON object body whose
    // e-mail and phone bind to string? and roles to a list of string?.
    const rolesValue = body['roles'];
    if (
      body !== parsed ||
      !bindsToString(body['email']) ||
      !bindsToString(body['phoneNumber']) ||
      !(
        rolesValue === undefined ||
        rolesValue === null ||
        (Array.isArray(rolesValue) && rolesValue.every(bindsToString))
      )
    ) {
      return modelInvalid(route);
    }
    const text = (key: string) =>
      typeof body[key] === 'string' ? (body[key] as string) : '';
    const requested = Array.isArray(body['roles'])
      ? (body['roles'] as unknown[])
      : [];
    // [StringLength] / [MaxLength] on CreateInvitationRequest: model
    // validation, before the handler (so before its 404, 403 and 422).
    if (
      text('email').length > 254 ||
      text('phoneNumber').length > 32 ||
      requested.length > 7
    ) {
      return modelInvalid(route);
    }
    const found = this.memberOf(route, organizationId);
    if (!found.organization) {
      return found.refusal;
    }
    const organization = found.organization;
    if (
      !organization.membership.permissions.includes(
        'ORGANIZATIONS.INVITATION.MANAGE',
      )
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    if (organization.status !== 'ACTIVE') {
      return problem(route, 422, 'Organization.NotActive');
    }
    const hasEmail = !!text('email').trim();
    const hasPhone = !!text('phoneNumber').trim();
    if (hasEmail === hasPhone) {
      return problem(route, 400, 'Invitation.RecipientRequired');
    }
    const recipient = hasEmail
      ? fakeEmail(text('email'))
      : fakePhone(text('phoneNumber'));
    if (!recipient) {
      return problem(
        route,
        400,
        hasEmail
          ? 'Invitation.RecipientEmailInvalid'
          : 'Invitation.RecipientPhoneInvalid',
      );
    }
    const codes = [
      ...new Set(
        (requested.length ? requested : ['MEMBER']).map((code) =>
          typeof code === 'string' ? code.trim().toUpperCase() : null,
        ),
      ),
    ];
    const actorRank = rankOf(organization.membership.roles);
    for (const code of codes) {
      if (code === null || !(code in RANKS)) {
        return problem(route, 400, 'OrganizationRole.Unknown');
      }
      if (code === 'OWNER' || actorRank <= RANKS[code]) {
        return problem(route, 403, 'OrganizationRole.NotGrantable');
      }
    }
    const now = Date.now();
    const recipientType = hasEmail ? 'EMAIL' : 'PHONE';
    const existing = this.invitationsByOrganization[organizationId] ?? [];
    if (
      existing.some(
        (i) =>
          i.recipientType === recipientType &&
          i.recipient === recipient &&
          statusAt(i, now) === 'PENDING',
      )
    ) {
      return problem(route, 409, 'Invitation.AlreadyPending');
    }
    // Passed every check: an injected answer applies only now.
    const failure = this.invitationCreateFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    const created = new Date(now).toISOString();
    const invitation: OrganizationInvitation = {
      id: `0193a8c0-0000-7000-8000-${String(
        Object.values(this.invitationsByOrganization).flat().length + 1,
      ).padStart(12, 'b')}`,
      organizationId,
      recipientType,
      recipient,
      roles: byRank(codes as string[]),
      status: 'PENDING',
      expiresAt: new Date(now + 7 * 24 * 3600 * 1000).toISOString(),
      invitedByUserId: found.owner,
      createdAt: created,
      respondedAt: null,
      respondedByUserId: null,
      revokedByUserId: null,
    };
    // An expired pending one for the recipient is persisted as EXPIRED.
    this.invitationsByOrganization[organizationId] = [
      ...existing.map((i) =>
        i.recipientType === recipientType &&
        i.recipient === recipient &&
        i.status === 'PENDING'
          ? { ...i, status: 'EXPIRED' as const, respondedAt: created }
          : i,
      ),
      invitation,
    ];
    const token = randomBytes(32).toString('base64url');
    this.issuedInvitationTokens.push(token);
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    const answer: CreatedInvitation = {
      invitation,
      token,
      delivery: 'NOT_SENT',
    };
    return route.fulfill({
      status: 201,
      headers: { 'cache-control': 'no-store' },
      json: answer,
    });
  }

  /** Like RevokeInvitationHandler (see the class comment). */
  private revokeInvitation(
    route: Route,
    organizationId: string,
    invitationId: string,
  ) {
    const found = this.memberOf(route, organizationId);
    if (!found.organization) {
      return found.refusal;
    }
    const organization = found.organization;
    if (
      !organization.membership.permissions.includes(
        'ORGANIZATIONS.INVITATION.MANAGE',
      )
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    if (organization.status !== 'ACTIVE') {
      return problem(route, 422, 'Organization.NotActive');
    }
    const all = this.invitationsByOrganization[organizationId] ?? [];
    const target = all.find(
      (i) => i.id.toLowerCase() === invitationId.toLowerCase(),
    );
    if (!target) {
      return problem(route, 404, 'Invitation.NotFound');
    }
    const now = Date.now();
    const status = statusAt(target, now);
    if (status !== 'PENDING') {
      return problem(route, 422, NOT_PENDING[status]);
    }
    const actorRank = rankOf(organization.membership.roles);
    // Roles the organization no longer has are left out (OfType<string>).
    if (
      !target.roles
        .filter((code) => code in RANKS)
        .every((code) => code !== 'OWNER' && actorRank > RANKS[code])
    ) {
      return problem(route, 403, 'OrganizationRole.NotGrantable');
    }
    const failure = this.invitationRevokeFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    const revoked: OrganizationInvitation = {
      ...target,
      status: 'REVOKED',
      revokedByUserId: found.owner,
      respondedAt: new Date(now).toISOString(),
    };
    this.invitationsByOrganization[organizationId] = all.map((i) =>
      i === target ? revoked : i,
    );
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ json: revoked });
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
