import type { Page, Route } from '@playwright/test';
import {
  OrganizationTypes,
  type Organization,
  type UserAccount,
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
 * - answers `GET /api/organizations` for the user the access token was
 *   issued to (`organizationsByUser`, else `organizations`), applying the
 *   `type` filter and `page`/`pageSize` paging like the API;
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
      const url = new URL(request.url());
      const isMemberships = url.searchParams.get('pageSize') === '100';
      const failure = isMemberships ? undefined : this.listFailures.shift();
      if (failure) {
        return problem(route, failure);
      }
      const owner = this.ownerOf(request.headers()['authorization']);
      const all =
        (owner && this.organizationsByUser[owner]) || this.organizations;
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
    return problem(route, 404);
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
