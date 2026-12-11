import { Component } from '@angular/core';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { SessionUnavailableError } from '@freight-platform/api';
import {
  aPlatformAdmin,
  aUser,
  someTokens,
} from '@freight-platform/models/testing';
import { firstValueFrom, lastValueFrom } from 'rxjs';
import { AUTH_TIMING } from './auth-config';
import { AUTH_LOCK_NAME, AuthLockManager } from './auth-lock';
import {
  ACCESS_TOKEN_RENEWAL_MARGIN_MS,
  AuthSession,
  MAX_REFRESH_ATTEMPTS,
} from './auth-session';
import {
  SESSION_HINT_KEY,
  SESSION_HINT_STORAGE,
  SessionHint,
} from './session-hint';
import { SESSION_SEQUENCE_KEY } from './session-sequence';
import {
  MemoryStorage,
  provideAuthTesting,
  TEST_AUTH_TIMING,
  TEST_START as START,
} from '../testing';

const FIFTEEN_MINUTES = 15 * 60 * 1000;
const LOGIN = '/api/auth/login';
const REFRESH = '/api/auth/refresh-token';
const LOGOUT = '/api/auth/logout';
const noContent = { status: 204, statusText: 'No Content' };

@Component({ template: '' })
class BlankPage {}

/** Stand-in for `navigator.locks`: one exclusive FIFO lock, calls recorded. */
class FakeLockManager implements AuthLockManager {
  readonly requested: string[] = [];
  private tail: Promise<unknown> = Promise.resolve();

  request<T>(
    name: string,
    _options: { mode: 'exclusive'; signal?: AbortSignal },
    callback: () => Promise<T>,
  ): Promise<T> {
    this.requested.push(name);
    const result = this.tail.then(() => callback());
    this.tail = result.catch(() => undefined);
    return result;
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve));

describe('AuthSession', () => {
  let session: AuthSession;
  let backend: HttpTestingController;
  let clock: { now: number };
  let hint: SessionHint;
  let router: Router;

  function configure(
    options: { lockManager?: AuthLockManager; requestTimeoutMs?: number } = {},
  ) {
    TestBed.resetTestingModule();
    clock = { now: START };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: BlankPage }]),
        ...provideAuthTesting(clock, { lockManager: options.lockManager }),
        options.requestTimeoutMs
          ? {
              provide: AUTH_TIMING,
              useValue: {
                ...TEST_AUTH_TIMING,
                requestTimeoutMs: options.requestTimeoutMs,
              },
            }
          : [],
      ],
    });
    session = TestBed.inject(AuthSession);
    backend = TestBed.inject(HttpTestingController);
    hint = TestBed.inject(SessionHint);
    router = TestBed.inject(Router);
  }

  beforeEach(() => {
    sessionStorage.clear();
    configure();
  });

  afterEach(() => backend.verify());

  /** The next request to `url`: auth requests are sent once the auth lock is held. */
  async function pending(url: string): Promise<TestRequest> {
    for (let attempt = 0; attempt < 50; attempt++) {
      const [request] = backend.match(url);
      if (request) {
        return request;
      }
      await tick();
    }
    throw new Error(`No request to ${url} was sent.`);
  }

  async function expectNoRequest(url: string) {
    for (let attempt = 0; attempt < 5; attempt++) {
      await tick();
    }
    backend.expectNone(url);
  }

  async function signIn(tokens = someTokens()) {
    const result = session.login('dispatcher@example.test', 'Correct-horse-42');
    (await pending(LOGIN)).flush(tokens);
    await result;
    return tokens;
  }

  const problem = (
    status: number,
    errorCode?: string,
    headers?: Record<string, string>,
  ) => ({
    body: { status, errorCode },
    options: { status, statusText: 'Error', headers },
  });

  function expectBrowserMode(request: TestRequest, body: unknown) {
    expect(request.request.headers.get('X-FP-Client')).toBe('browser');
    expect(request.request.body).toEqual(body);
    expect(request.request.headers.has('Authorization')).toBe(false);
  }

  describe('login', () => {
    it('signs in in browser mode, exposes the user and sets the session hint', async () => {
      const user = aUser();
      const result = session.login(
        'dispatcher@example.test',
        'Correct-horse-42',
      );

      const request = await pending(LOGIN);
      expectBrowserMode(request, {
        identifier: 'dispatcher@example.test',
        password: 'Correct-horse-42',
        deviceName: 'Test Device',
      });
      request.flush(someTokens(user));

      await expect(result).resolves.toEqual({ ok: true, user });
      expect(session.user()).toEqual(user);
      expect(session.isAuthenticated()).toBe(true);
      expect(session.status()).toBe('authenticated');
      expect(hint.present()).toBe(true);
    });

    it.each([
      {
        status: 401,
        errorCode: 'Auth.InvalidCredentials',
        headers: undefined,
        failure: 'invalid-credentials',
        retryAfterSeconds: null,
      },
      {
        status: 403,
        errorCode: 'Auth.AccountSuspended',
        headers: undefined,
        failure: 'account-suspended',
        retryAfterSeconds: null,
      },
      {
        status: 429,
        errorCode: undefined,
        headers: { 'Retry-After': '30' },
        failure: 'rate-limited',
        retryAfterSeconds: 30,
      },
      {
        status: 400,
        errorCode: undefined,
        headers: undefined,
        failure: 'invalid-request',
        retryAfterSeconds: null,
      },
      {
        status: 500,
        errorCode: undefined,
        headers: undefined,
        failure: 'unavailable',
        retryAfterSeconds: null,
      },
      {
        status: 403,
        errorCode: 'Auth.BrowserOriginNotAllowed',
        headers: undefined,
        failure: 'unavailable',
        retryAfterSeconds: null,
      },
    ] as const)(
      'reports HTTP $status $errorCode as $failure',
      async ({ status, errorCode, headers, failure, retryAfterSeconds }) => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const result = session.login(
          'someone@example.test',
          'wrong-password-1',
        );
        const { body, options } = problem(status, errorCode, headers);
        (await pending(LOGIN)).flush(body, options);

        await expect(result).resolves.toEqual({
          ok: false,
          failure,
          retryAfterSeconds,
        });
        expect(session.isAuthenticated()).toBe(false);
        expect(hint.present()).toBe(false);
        vi.restoreAllMocks();
      },
    );

    it('reports an unreachable server as unavailable', async () => {
      const result = session.login('someone@example.test', 'pw-12345678');
      (await pending(LOGIN)).error(new ProgressEvent('error'));

      await expect(result).resolves.toMatchObject({
        ok: false,
        failure: 'unavailable',
      });
    });

    it('keeps the current session when signing in again fails (no logout call)', async () => {
      const tokens = await signIn();
      const result = session.login('dispatcher@example.test', 'wrong');
      const { body, options } = problem(401, 'Auth.InvalidCredentials');
      (await pending(LOGIN)).flush(body, options);
      await result;

      expect(session.isAuthenticated()).toBe(true);
      await expect(firstValueFrom(session.accessToken())).resolves.toBe(
        tokens.accessToken,
      );
      await expectNoRequest(LOGOUT);
    });
  });

  describe('logout', () => {
    it('clears the session, revokes it with {} in browser mode and shows the login page', async () => {
      await signIn();
      const done = session.signOut();

      expect(session.isAuthenticated()).toBe(false);
      const request = await pending(LOGOUT);
      expectBrowserMode(request, {});
      request.flush(null, noContent);

      await expect(done).resolves.toBe(true);
      expect(router.url).toBe('/login');
      expect(hint.present()).toBe(false);
      await expect(firstValueFrom(session.accessToken())).resolves.toBeNull();
    });

    it('signs out locally but reports an unconfirmed sign-out, keeping the hint', async () => {
      await signIn();
      const done = session.signOut();
      (await pending(LOGOUT)).error(new ProgressEvent('error'));

      await expect(done).resolves.toBe(false);
      expect(session.isAuthenticated()).toBe(false);
      expect(session.status()).toBe('anonymous');
      // The cookie may still be valid: the next page load must find it.
      expect(hint.present()).toBe(true);
      expect(router.url).toBe('/login?reason=sign-out-incomplete');
    });
  });

  describe('startup', () => {
    it('skips the refresh and starts anonymous without the session hint', async () => {
      await expect(session.restore()).resolves.toBe('anonymous');

      expect(session.status()).toBe('anonymous');
      await expectNoRequest(REFRESH);
    });

    it('restores the session from the refresh cookie when the hint is set', async () => {
      hint.set();
      const user = aUser();
      const restored = session.restore();

      expect(session.status()).toBe('restoring');
      const request = await pending(REFRESH);
      expectBrowserMode(request, {});
      request.flush(someTokens(user));

      await expect(restored).resolves.toBe('authenticated');
      expect(session.user()).toEqual(user);
    });

    it('treats 401 as signed out: anonymous, hint cleared, no navigation', async () => {
      hint.set();
      const restored = session.restore();
      const { body, options } = problem(401, 'Auth.InvalidRefreshToken');
      (await pending(REFRESH)).flush(body, options);

      await expect(restored).resolves.toBe('anonymous');
      expect(hint.present()).toBe(false);
      expect(router.url).toBe('/');
      await expectNoRequest(LOGOUT);
    });

    it.each([
      [
        'a network error',
        (r: TestRequest) => r.error(new ProgressEvent('error')),
      ],
      [
        'a server error',
        (r: TestRequest) =>
          r.flush(null, { status: 503, statusText: 'Unavailable' }),
      ],
    ])('is unavailable, not signed out, after %s', async (_case, answer) => {
      hint.set();
      const restored = session.restore();
      answer(await pending(REFRESH));

      await expect(restored).resolves.toBe('unavailable');
      expect(session.isAuthenticated()).toBe(false);
      expect(hint.present()).toBe(true);
      await expectNoRequest(LOGOUT);
    });

    it('is unavailable after a timeout', async () => {
      configure({ requestTimeoutMs: 20 });
      hint.set();
      const restored = session.restore();
      await pending(REFRESH); // never answered

      await expect(restored).resolves.toBe('unavailable');
      expect(hint.present()).toBe(true);
    });

    it('honours Retry-After on 429: no new refresh until it has passed', async () => {
      hint.set();
      const first = session.restore();
      const { body, options } = problem(429, undefined, {
        'Retry-After': '30',
      });
      (await pending(REFRESH)).flush(body, options);
      await expect(first).resolves.toBe('unavailable');
      expect(hint.present()).toBe(true);

      clock.now += 29_000;
      await expect(session.restore()).resolves.toBe('unavailable');
      await expectNoRequest(REFRESH);

      clock.now += 1_000;
      const again = session.restore();
      (await pending(REFRESH)).flush(someTokens());
      await expect(again).resolves.toBe('authenticated');
    });

    it('reports a browser-mode refusal (deployment error) without signing out', async () => {
      const error = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      hint.set();
      const restored = session.restore();
      const { body, options } = problem(403, 'Auth.BrowserOriginNotAllowed');
      (await pending(REFRESH)).flush(body, options);

      await expect(restored).resolves.toBe('unavailable');
      expect(hint.present()).toBe(true);
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('Auth.BrowserOriginNotAllowed'),
      );
      error.mockRestore();
    });

    it('removes refresh tokens handed over by the previous version of the app', async () => {
      sessionStorage.setItem('fp.portal.handover', 'legacy-refresh-token');
      sessionStorage.setItem('fp.admin.handover', 'legacy-refresh-token');
      sessionStorage.setItem('unrelated', 'kept');

      await session.restore();

      expect(sessionStorage.getItem('fp.portal.handover')).toBeNull();
      expect(sessionStorage.getItem('fp.admin.handover')).toBeNull();
      expect(sessionStorage.getItem('unrelated')).toBe('kept');
    });
  });

  describe('access token expiration', () => {
    it('returns the current access token while it is valid', async () => {
      const tokens = await signIn();
      clock.now = START + FIFTEEN_MINUTES - ACCESS_TOKEN_RENEWAL_MARGIN_MS - 1;

      await expect(firstValueFrom(session.accessToken())).resolves.toBe(
        tokens.accessToken,
      );
    });

    it('refreshes through the cookie before using a token that is about to expire', async () => {
      await signIn();
      clock.now = START + FIFTEEN_MINUTES - ACCESS_TOKEN_RENEWAL_MARGIN_MS;
      const next = someTokens();

      const token = firstValueFrom(session.accessToken());
      const request = await pending(REFRESH);
      expectBrowserMode(request, {});
      request.flush(next);

      await expect(token).resolves.toBe(next.accessToken);
    });
  });

  describe('refresh', () => {
    it('updates the user from the refresh response (current roles)', async () => {
      await signIn(someTokens(aUser({ roles: [] })));
      const promoted = aUser({ roles: ['PLATFORM_ADMIN'] });

      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(
          (await firstValueFrom(session.accessToken())) ?? '',
        ),
      );
      (await pending(REFRESH)).flush(someTokens(promoted));
      await renewed;

      expect(session.user()?.roles).toEqual(['PLATFORM_ADMIN']);
    });

    it('shares one refresh request between concurrent callers', async () => {
      const first = await signIn();
      clock.now += FIFTEEN_MINUTES;
      const next = someTokens();

      const results = Promise.all([
        firstValueFrom(session.accessToken()),
        firstValueFrom(session.accessToken()),
        firstValueFrom(session.renewAfterUnauthorized(first.accessToken)),
      ]);
      (await pending(REFRESH)).flush(next);
      await expectNoRequest(REFRESH); // exactly one request was sent

      await expect(results).resolves.toEqual([
        next.accessToken,
        next.accessToken,
        next.accessToken,
      ]);
    });

    it('reuses a token another request already renewed instead of refreshing again', async () => {
      const first = await signIn();
      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(first.accessToken),
      );
      const next = someTokens();
      (await pending(REFRESH)).flush(next);
      await renewed;

      // A request that failed with the old token after the renewal.
      await expect(
        firstValueFrom(session.renewAfterUnauthorized(first.accessToken)),
      ).resolves.toBe(next.accessToken);
      await expectNoRequest(REFRESH);
    });

    it('ends the session on 401 without a logout call and asks to sign in again', async () => {
      await router.navigateByUrl('/vehicles');
      const first = await signIn();

      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(first.accessToken),
      );
      const { body, options } = problem(401, 'Auth.InvalidRefreshToken');
      (await pending(REFRESH)).flush(body, options);

      await expect(renewed).resolves.toBeNull();
      expect(session.isAuthenticated()).toBe(false);
      expect(hint.present()).toBe(false);
      await tick();
      expect(router.url).toBe(
        '/login?reason=session-expired&returnUrl=%2Fvehicles',
      );
      await expectNoRequest(LOGOUT);
    });

    it('retries a 409 (another request rotated the cookie first) and continues', async () => {
      const first = await signIn();
      const next = someTokens();

      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(first.accessToken),
      );
      const { body, options } = problem(409, 'Auth.RefreshTokenAlreadyRotated');
      (await pending(REFRESH)).flush(body, options);
      const retry = await pending(REFRESH);
      expectBrowserMode(retry, {});
      retry.flush(next);

      await expect(renewed).resolves.toBe(next.accessToken);
      expect(session.isAuthenticated()).toBe(true);
    });

    it(`gives up after ${MAX_REFRESH_ATTEMPTS} conflicts: ends locally, no logout call, hint cleared`, async () => {
      const first = await signIn();
      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(first.accessToken),
      );
      const { body, options } = problem(409, 'Auth.RefreshTokenAlreadyRotated');
      for (let attempt = 1; attempt <= MAX_REFRESH_ATTEMPTS; attempt++) {
        (await pending(REFRESH)).flush(body, options);
      }

      await expect(renewed).resolves.toBeNull();
      expect(session.isAuthenticated()).toBe(false);
      expect(hint.present()).toBe(false);
      // A logout would revoke whatever session the cookie names by then,
      // possibly a newer one, so the stale session is not revoked from here.
      await expectNoRequest(REFRESH);
      await expectNoRequest(LOGOUT);
    });

    it('keeps the session on a network error and backs off before refreshing again', async () => {
      const first = await signIn();
      clock.now = START + FIFTEEN_MINUTES - ACCESS_TOKEN_RENEWAL_MARGIN_MS;

      const failed = lastValueFrom(session.accessToken());
      (await pending(REFRESH)).error(new ProgressEvent('error'));
      await expect(failed).rejects.toMatchObject({ status: 0 });
      expect(session.isAuthenticated()).toBe(true);
      expect(hint.present()).toBe(true);

      // During the cool-down the still-valid token is used without a new refresh.
      await expect(firstValueFrom(session.accessToken())).resolves.toBe(
        first.accessToken,
      );
      await expectNoRequest(REFRESH);
    });

    it('does not refresh during a 429 cool-down, even with an expired token', async () => {
      await signIn();
      clock.now = START + FIFTEEN_MINUTES - ACCESS_TOKEN_RENEWAL_MARGIN_MS;
      const failed = lastValueFrom(session.accessToken());
      const { body, options } = problem(429, undefined, {
        'Retry-After': '60',
      });
      (await pending(REFRESH)).flush(body, options);
      await expect(failed).rejects.toMatchObject({ status: 429 });

      clock.now = START + FIFTEEN_MINUTES + 1; // expired, still cooling down
      await expect(lastValueFrom(session.accessToken())).rejects.toBeInstanceOf(
        SessionUnavailableError,
      );
      await expectNoRequest(REFRESH);
      expect(session.isAuthenticated()).toBe(true);

      clock.now += 60_000;
      const renewed = firstValueFrom(session.accessToken());
      const next = someTokens();
      (await pending(REFRESH)).flush(next);
      await expect(renewed).resolves.toBe(next.accessToken);
    });

    it('does not resurrect a session signed out while a refresh was running', async () => {
      const first = await signIn();
      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(first.accessToken),
      );
      const refresh = await pending(REFRESH);
      const signedOut = session.signOut({ navigate: false });

      refresh.flush(someTokens());
      (await pending(LOGOUT)).flush(null, noContent);
      await signedOut;

      await expect(renewed).resolves.toBeNull();
      expect(session.isAuthenticated()).toBe(false);
    });

    it('ends the session when the API rejects a renewed token', async () => {
      await signIn();
      session.sessionRejected();

      expect(session.isAuthenticated()).toBe(false);
    });
  });

  describe('user switch (another tab signed in to the shared cookie)', () => {
    it("clears the previous user's state before applying the new user", async () => {
      await router.navigateByUrl('/vehicles');
      const seen: (string | null)[] = [];
      session.userChanges.subscribe((user) => seen.push(user?.id ?? null));
      const first = await signIn(someTokens(aUser()));
      const generation = session.sessionGeneration();

      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(first.accessToken),
      );
      const other = someTokens(aPlatformAdmin());
      (await pending(REFRESH)).flush(other);
      await renewed;

      expect(seen).toEqual([null, aUser().id, null, aPlatformAdmin().id]);
      expect(session.user()?.id).toBe(aPlatformAdmin().id);
      expect(session.sessionGeneration()).not.toBe(generation);
      await expect(firstValueFrom(session.accessToken())).resolves.toBe(
        other.accessToken,
      );
      await tick();
      expect(router.url).toBe('/');
    });

    it('keeps the identity generation when a refresh returns the same user', async () => {
      const first = await signIn();
      const generation = session.sessionGeneration();

      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(first.accessToken),
      );
      (await pending(REFRESH)).flush(someTokens());
      await renewed;

      expect(session.sessionGeneration()).toBe(generation);
    });

    it('clears the previous user first when another account signs in here', async () => {
      const seen: (string | null)[] = [];
      session.userChanges.subscribe((user) => seen.push(user?.id ?? null));
      await signIn(someTokens(aUser()));
      await signIn(someTokens(aPlatformAdmin()));

      expect(seen).toEqual([null, aUser().id, null, aPlatformAdmin().id]);
    });
  });

  describe('origin-wide lock', () => {
    it('runs login, refresh and logout one at a time under one Web Lock', async () => {
      const locks = new FakeLockManager();
      configure({ lockManager: locks });
      const first = await signIn();

      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(first.accessToken),
      );
      const signedOut = session.signOut({ navigate: false });
      const refresh = await pending(REFRESH);
      await expectNoRequest(LOGOUT); // waits for the lock
      refresh.flush(someTokens());
      (await pending(LOGOUT)).flush(null, noContent);
      await Promise.all([renewed, signedOut]);

      expect(locks.requested).toEqual([
        AUTH_LOCK_NAME,
        AUTH_LOCK_NAME,
        AUTH_LOCK_NAME,
      ]);
    });

    it('serializes within the tab when the Web Locks API is unavailable', async () => {
      const first = await signIn();

      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(first.accessToken),
      );
      const login = session.login('dispatcher@example.test', 'pw-12345678');
      const refresh = await pending(REFRESH);
      await expectNoRequest(LOGIN);
      refresh.flush(someTokens());
      (await pending(LOGIN)).flush(someTokens());
      await Promise.all([renewed, login]);
    });
  });

  it('keeps the session hint and change counter free of tokens, ids and claims', async () => {
    const storage = TestBed.inject(SESSION_HINT_STORAGE) as MemoryStorage;
    const setItem = vi.spyOn(storage, 'setItem');
    await signIn();

    expect(setItem.mock.calls).toEqual([
      [SESSION_HINT_KEY, '1'],
      [SESSION_SEQUENCE_KEY, '1'],
    ]);
  });

  it('never writes tokens to the console', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
      (method) => vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    const tokens = await signIn();
    clock.now += FIFTEEN_MINUTES;
    const renewed = firstValueFrom(session.accessToken());
    const next = someTokens();
    (await pending(REFRESH)).flush(next);
    await renewed;
    clock.now += FIFTEEN_MINUTES;
    const refused = lastValueFrom(session.accessToken());
    const { body, options } = problem(403, 'Auth.BrowserOriginNotAllowed');
    (await pending(REFRESH)).flush(body, options);
    await expect(refused).rejects.toBeDefined();
    const out = session.signOut({ navigate: false });
    (await pending(LOGOUT)).flush(null, noContent);
    await out;

    const written = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    expect(written).toContain('Auth.BrowserOriginNotAllowed');
    expect(written).not.toContain(tokens.accessToken);
    expect(written).not.toContain(next.accessToken);
    spies.forEach((spy) => spy.mockRestore());
  });
});
