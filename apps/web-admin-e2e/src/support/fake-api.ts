import type { Page, Route } from '@playwright/test';
import type {
  Organization,
  PendingVehicleVerification,
  UserAccount,
  VehicleAgreement,
} from '@freight-platform/models';
import { aPage, someTokens } from '@freight-platform/models/testing';

/** The Development cookie of FreightPlatformBE (`appsettings.Development.json`). */
export const REFRESH_COOKIE = 'FreightPlatform.Refresh';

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
 * - answers the memberships request for the user the access token was issued
 *   to (`organizationsByUser`, else `organizations`).
 * - answers `GET /api/identity/users/{userId}` from `users`, with 401
 *   without a token it issued and 403 without `IDENTITY.USER.READ`.
 * - answers the platform verification queue of operating agreements, the
 *   review detail of one and its verify and reject requests
 *   (`/api/platform/vehicle-verifications`) from `agreements`, in the API's
 *   order of checks: 401 without a token it issued, 403 without
 *   `PLATFORM_ADMIN`, the reason (reject), 404s (`Vehicle.NotFound`, or
 *   `Agreement.NotFound` also for another vehicle's agreement), the
 *   self-review refusal (not for the detail, a read), then the agreement's own
 *   rules. The queue and the detail answer `AgreementReviewDto`: each entry
 *   with `canReview` for the caller, from the same rule the self-review
 *   refusal applies (`reviewerMayReview`: not its creator in
 *   `agreementCreators`, not its owner or operator user). An entry of
 *   `canReviewOverrides` replaces that value in both answers (`'omit'`
 *   leaves the field out), to send a broken contract; verify and reject keep
 *   applying the real rule.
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
  /** Account of each access token issued (for permission checks). */
  private readonly tokenAccounts = new Map<string, UserAccount>();
  /**
   * Accounts `GET /api/identity/users/{userId}` can find, by id. Like the
   * API, it needs the platform permission `IDENTITY.USER.READ` (else 403).
   */
  readonly users = new Map<string, UserAccount>();
  /** `Authorization` header of each user lookup, in order. */
  readonly userLookupAuthHeaders: (string | undefined)[] = [];
  /** Statuses to answer the next user lookups with, one each (e.g. 503, 429). */
  readonly userLookupFailures: number[] = [];
  /**
   * The operating agreements (`PendingVerificationDto<AgreementDto>`), in any
   * status and order. The queue lists those pending verification, by
   * submission time then id, like the API; the detail returns any of them; a
   * verify or reject changes the stored status.
   */
  readonly agreements: PendingVehicleVerification<VehicleAgreement>[] = [];
  /** The user who created each agreement (by agreement id): not its reviewer. */
  readonly agreementCreators = new Map<string, string>();
  /**
   * `canReview` to send instead of the computed one, by agreement id, in the
   * queue and the detail (`'omit'`: no field at all).
   */
  readonly canReviewOverrides = new Map<string, unknown>();
  /** Agreements whose verified owner changed since submission (verify: 422). */
  readonly ownerChanged = new Set<string>();
  /** Every verification request: method, path, query and body. */
  readonly verificationRequests: {
    readonly method: string;
    readonly path: string;
    readonly search: string;
    readonly body: unknown;
  }[] = [];
  /**
   * Failures for the next verification requests of a kind, one each: an HTTP
   * status (0: the connection drops), optionally after the API applied the
   * request (the reply is lost).
   */
  readonly verificationFailures: {
    readonly on: VerificationRequestKind;
    readonly status: number;
    readonly errorCode?: string;
    readonly applied?: boolean;
  }[] = [];
  /** Answer refresh-token with 401 and the memberships request with 401 (session revoked server-side). */
  revokeSession = false;
  /** Answer refresh-token with this status (e.g. 503) instead of handling it. */
  refreshFailure: number | null = null;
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
    const userLookup = /^\/api\/identity\/users\/([^/]+)$/.exec(path);
    if (userLookup && request.method() === 'GET') {
      return this.lookUpUser(route, decodeURIComponent(userLookup[1]));
    }
    if (path.startsWith('/api/platform/vehicle-verifications/')) {
      return this.verification(route, path);
    }
    if (path === '/api/organizations') {
      this.organizationAuthHeaders.push(request.headers()['authorization']);
      if (this.revokeSession) {
        return route.fulfill({ status: 401 });
      }
      const owner = this.ownerOf(request.headers()['authorization']);
      return route.fulfill({
        json: aPage(
          (owner && this.organizationsByUser[owner]) || this.organizations,
        ),
      });
    }
    return problem(route, 404);
  }

  private async issueTokens(page: Page, route: Route) {
    this.issued++;
    this.currentRefreshToken = `rt-${this.issued}-q3Jx4mT0aZ9bLk2wP8sV1nYc`;
    const tokens = someTokens(this.sessionUser);
    this.issuedTokens.push(tokens.accessToken, this.currentRefreshToken);
    this.tokenOwners.set(tokens.accessToken, this.sessionUser.id);
    this.tokenAccounts.set(tokens.accessToken, this.sessionUser);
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

  private lookUpUser(route: Route, userId: string) {
    const authorization = route.request().headers()['authorization'];
    this.userLookupAuthHeaders.push(authorization);
    const caller = this.tokenAccounts.get(
      authorization?.replace(/^Bearer /, '') ?? '',
    );
    if (!caller) {
      return route.fulfill({ status: 401 });
    }
    if (!caller.permissions.includes('IDENTITY.USER.READ')) {
      return problem(route, 403);
    }
    const failure = this.userLookupFailures.shift();
    if (failure === 429) {
      return route.fulfill({
        status: 429,
        headers: { 'Retry-After': '30' },
        contentType: 'application/problem+json',
        json: { status: 429, traceId: 'e2e' },
      });
    }
    if (failure) {
      return problem(route, failure);
    }
    // The route is `{userId:guid}`: anything else never reaches the handler.
    if (!GUID.test(userId)) {
      return problem(route, 404);
    }
    const user = this.users.get(userId);
    return user
      ? route.fulfill({ json: user })
      : problem(route, 404, 'User.NotFound');
  }

  private async verification(route: Route, path: string) {
    const request = route.request();
    const body = request.postDataJSON() as unknown;
    this.verificationRequests.push({
      method: request.method(),
      path,
      search: new URL(request.url()).search,
      body,
    });
    const caller = this.tokenAccounts.get(
      request.headers()['authorization']?.replace(/^Bearer /, '') ?? '',
    );
    if (!caller) {
      return route.fulfill({ status: 401 });
    }
    if (!caller.roles.includes('PLATFORM_ADMIN')) {
      return route.fulfill({ status: 403 });
    }

    if (
      path === '/api/platform/vehicle-verifications/operating-agreements' &&
      request.method() === 'GET'
    ) {
      const failure = this.takeFailure('queue');
      if (failure) {
        return failure.status === 0
          ? route.abort('failed')
          : problem(route, failure.status, failure.errorCode);
      }
      const query = new URL(request.url()).searchParams;
      const page = Number(query.get('page') ?? 1);
      const pageSize = Number(query.get('pageSize') ?? 20);
      if (
        !Number.isInteger(page) ||
        !Number.isInteger(pageSize) ||
        page < 1 ||
        page > 100_000 ||
        pageSize < 1 ||
        pageSize > 100
      ) {
        return problem(route, 400, 'Paging.Invalid');
      }
      const ordered = this.agreements
        .filter((entry) => entry.item.status === 'PENDING_VERIFICATION')
        .sort(
          (a, b) =>
            (a.item.submittedAt ?? '').localeCompare(
              b.item.submittedAt ?? '',
            ) || a.item.id.localeCompare(b.item.id),
        );
      // The item's own vehicle code and plate are not filled in.
      const items = ordered
        .slice((page - 1) * pageSize, page * pageSize)
        .map((entry) =>
          this.reviewDto(
            {
              ...entry,
              item: { ...entry.item, vehicleCode: null, licensePlate: null },
            },
            caller.id,
          ),
        );
      return route.fulfill({
        json: { ...aPage(items, page, pageSize, ordered.length) },
      });
    }

    const review =
      /^\/api\/platform\/vehicle-verifications\/vehicles\/([^/]+)\/operating-agreements\/([^/]+)(?:\/(verify|reject))?$/.exec(
        path,
      );
    const action = review?.[3] as 'verify' | 'reject' | undefined;
    if (!review || request.method() !== (action ? 'POST' : 'GET')) {
      return problem(route, 404);
    }
    const [, vehicleId, agreementId] = review;
    // The routes are `{vehicleId:guid}` and `{agreementId:guid}`.
    if (!GUID.test(vehicleId) || !GUID.test(agreementId)) {
      return problem(route, 404);
    }
    if (!action) {
      return this.agreementDetail(route, vehicleId, agreementId, caller.id);
    }
    const failure = this.takeFailure(action);
    if (failure && !failure.applied) {
      return failure.status === 0
        ? route.abort('failed')
        : problem(route, failure.status, failure.errorCode);
    }

    let reason: string | null = null;
    if (action === 'reject') {
      const raw = (body as { reason?: unknown } | null)?.reason;
      if (typeof raw === 'string' && raw.length > 500) {
        return route.fulfill({
          status: 400,
          contentType: 'application/problem+json',
          json: {
            status: 400,
            errors: { Reason: ['The field Reason must be at most 500.'] },
            traceId: 'e2e',
          },
        });
      }
      reason = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
      if (!reason || reason.length > 500) {
        return problem(route, 400, 'Verification.ReasonRequired');
      }
    }
    const index = this.indexOf(vehicleId, agreementId);
    if (typeof index === 'string') {
      return problem(route, 404, index);
    }
    const entry = this.agreements[index];
    const agreement = entry.item;
    if (!this.reviewerMayReview(agreement, caller.id)) {
      return problem(route, 403, 'Verification.SelfVerification');
    }
    if (agreement.status !== 'PENDING_VERIFICATION') {
      return problem(route, 422, 'Agreement.NotPending');
    }
    if (action === 'verify' && this.ownerChanged.has(agreementId)) {
      return problem(route, 422, 'Agreement.OwnerChanged');
    }
    if (reason !== null && /\p{Cc}/u.test(reason)) {
      return problem(route, 422, 'Agreement.ReasonInvalid');
    }

    const decided: VehicleAgreement = {
      ...agreement,
      status: action === 'verify' ? 'ACTIVE' : 'REJECTED',
      verifiedAt: '2026-12-15T08:00:00+00:00',
      verifiedByUserId: caller.id,
      rejectionReason: reason,
    };
    this.agreements[index] = { ...entry, item: decided };
    // Applied, but the reply is lost.
    if (failure) {
      return failure.status === 0
        ? route.abort('failed')
        : problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ json: decided });
  }

  /** `GET …/vehicles/{vehicleId}/operating-agreements/{agreementId}`. */
  private agreementDetail(
    route: Route,
    vehicleId: string,
    agreementId: string,
    callerId: string,
  ) {
    const failure = this.takeFailure('detail');
    if (failure) {
      return failure.status === 0
        ? route.abort('failed')
        : problem(route, failure.status, failure.errorCode);
    }
    const index = this.indexOf(vehicleId, agreementId);
    return typeof index === 'string'
      ? problem(route, 404, index)
      : route.fulfill({
          json: this.reviewDto(this.agreements[index], callerId),
        });
  }

  /**
   * AgreementReview.CanReview: not the agreement's creator, owner or operator
   * (organization membership is not modelled). The one rule of `canReview`
   * and of the self-review refusal.
   */
  private reviewerMayReview(agreement: VehicleAgreement, callerId: string) {
    const same = (a: string | null | undefined) =>
      !!a && a.toLowerCase() === callerId.toLowerCase();
    return !(
      same(this.agreementCreators.get(agreement.id)) ||
      same(agreement.ownerUserId) ||
      same(agreement.operatorUserId)
    );
  }

  /** `AgreementReviewDto` of an entry for the caller (see the class comment). */
  private reviewDto(
    entry: PendingVehicleVerification<VehicleAgreement>,
    callerId: string,
  ): Record<string, unknown> {
    const dto: Record<string, unknown> = {
      ...entry,
      canReview: this.reviewerMayReview(entry.item, callerId),
    };
    if (this.canReviewOverrides.has(entry.item.id)) {
      const override = this.canReviewOverrides.get(entry.item.id);
      if (override === 'omit') {
        delete dto['canReview'];
      } else {
        dto['canReview'] = override;
      }
    }
    return dto;
  }

  /** The agreement's index, or the API's 404 code (another vehicle's: not found). */
  private indexOf(vehicleId: string, agreementId: string): number | string {
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    if (!this.agreements.some((e) => same(e.vehicleId, vehicleId))) {
      return 'Vehicle.NotFound';
    }
    const index = this.agreements.findIndex(
      (e) => same(e.vehicleId, vehicleId) && same(e.item.id, agreementId),
    );
    return index < 0 ? 'Agreement.NotFound' : index;
  }

  private takeFailure(on: VerificationRequestKind) {
    const index = this.verificationFailures.findIndex((f) => f.on === on);
    return index < 0 ? null : this.verificationFailures.splice(index, 1)[0];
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

type VerificationRequestKind = 'queue' | 'detail' | 'verify' | 'reject';

const GUID =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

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
