import { Component } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { SessionChangedError } from '@freight-platform/api';
import {
  aPlatformAdmin,
  aUser,
  someTokens,
} from '@freight-platform/models/testing';
import { firstValueFrom } from 'rxjs';
import { AuthSession } from './auth-session';
import { SessionEventType } from './session-events';
import { AuthLockManager } from './auth-lock';
import { SESSION_HINT_KEY, SESSION_HINT_STORAGE } from './session-hint';
import { SESSION_SEQUENCE_KEY } from './session-sequence';
import {
  FakeSessionChannel,
  MemoryStorage,
  provideAuthTesting,
  TEST_START as START,
} from '../testing';

const LOGIN = '/api/auth/login';
const REFRESH = '/api/auth/refresh-token';
const LOGOUT = '/api/auth/logout';
const MEMBERSHIPS = '/api/organizations';
const noContent = { status: 204, statusText: 'No Content' };
const unauthorized = {
  body: { status: 401, errorCode: 'Auth.InvalidRefreshToken' },
  options: { status: 401, statusText: 'Unauthorized' },
};

@Component({ template: '' })
class BlankPage {}

const tick = () => new Promise((resolve) => setTimeout(resolve));

/**
 * Stand-in for `navigator.locks`: one exclusive FIFO lock. `afterRelease`
 * runs once, after the next task has finished and released the lock but
 * before its caller continues (when another tab could use the lock).
 */
class HookedLockManager implements AuthLockManager {
  afterRelease: (() => void) | null = null;
  private tail: Promise<unknown> = Promise.resolve();

  request<T>(
    _name: string,
    _options: { mode: 'exclusive'; signal?: AbortSignal },
    callback: () => Promise<T>,
  ): Promise<T> {
    const result = this.tail.then(async () => {
      const value = await callback();
      const hook = this.afterRelease;
      this.afterRelease = null;
      hook?.();
      return value;
    });
    this.tail = result.catch(() => undefined);
    return result;
  }
}

describe('AuthSession across tabs (session events)', () => {
  let session: AuthSession;
  let backend: HttpTestingController;
  let channel: FakeSessionChannel;
  let locks: HookedLockManager;
  let clock: { now: number };
  let storage: MemoryStorage;
  let router: Router;
  let eventIds = 0;

  beforeEach(() => {
    TestBed.resetTestingModule();
    clock = { now: START };
    channel = new FakeSessionChannel();
    locks = new HookedLockManager();
    storage = new MemoryStorage();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: BlankPage }]),
        ...provideAuthTesting(clock, { channel, lockManager: locks }),
        { provide: SESSION_HINT_STORAGE, useValue: storage },
      ],
    });
    session = TestBed.inject(AuthSession);
    backend = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
  });

  afterEach(() => backend.verify());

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

  async function settle() {
    for (let attempt = 0; attempt < 5; attempt++) {
      await tick();
    }
  }

  async function expectNoRequest(url: string) {
    await settle();
    backend.expectNone(url);
  }

  async function signIn(tokens = someTokens()) {
    const result = session.login('dispatcher@example.test', 'Correct-horse-42');
    (await pending(LOGIN)).flush(tokens);
    await result;
    return tokens;
  }

  /** The next number in the shared order, as another tab allocates it. */
  function allocate(): number {
    const next = Number(storage.getItem(SESSION_SEQUENCE_KEY) ?? '0') + 1;
    storage.setItem(SESSION_SEQUENCE_KEY, String(next));
    return next;
  }

  /** Another tab of the origin posts `type` as change number `seq`. */
  function fromOtherTab(type: SessionEventType, seq = allocate()) {
    channel.deliver({
      v: 2,
      type,
      id: `other-${++eventIds}`,
      sender: 'other-tab',
      seq,
    });
  }

  const publishedTypes = () =>
    channel.posted.map((message) => (message as { type: string }).type);

  describe('publishing', () => {
    it('announces a sign-in (1: login in this tab notifies the others)', async () => {
      storage.setItem(SESSION_SEQUENCE_KEY, '6'); // changes made by other tabs
      await signIn();

      expect(channel.posted).toEqual([
        expect.objectContaining({ v: 2, type: 'SIGNED_IN', seq: 7 }),
      ]);
    });

    it('numbers each change under the auth lock, together with the session hint', async () => {
      const seen: (string | null)[][] = [];
      const record = () =>
        seen.push([
          storage.getItem(SESSION_SEQUENCE_KEY),
          storage.getItem(SESSION_HINT_KEY),
        ]);
      locks.afterRelease = record;
      const tokens = await signIn();
      locks.afterRelease = record;
      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(tokens.accessToken),
      );
      (await pending(REFRESH)).flush(someTokens());
      await renewed;
      locks.afterRelease = record;
      const signedOut = session.signOut();
      (await pending(LOGOUT)).flush(null, noContent);
      await signedOut;

      // Read as each lock was released: the number and the hint were already
      // written while the lock was held.
      expect(seen).toEqual([
        ['1', '1'],
        ['2', '1'],
        ['3', null],
      ]);
      expect(
        channel.posted.map((message) => (message as { seq: number }).seq),
      ).toEqual([1, 3]);
    });

    it('announces nothing when no number can be allocated (storage unavailable)', async () => {
      vi.spyOn(storage, 'setItem').mockImplementation(() => {
        throw new Error('storage disabled');
      });
      await signIn();

      expect(session.user()).not.toBeNull();
      expect(channel.posted).toEqual([]);
    });

    it('announces only a confirmed sign-out', async () => {
      await signIn();
      const signedOut = session.signOut();
      (await pending(LOGOUT)).flush(null, noContent);
      await signedOut;

      expect(publishedTypes()).toEqual(['SIGNED_IN', 'SIGNED_OUT']);
    });

    it('does not announce a sign-out the API did not confirm', async () => {
      await signIn();
      const signedOut = session.signOut();
      (await pending(LOGOUT)).error(new ProgressEvent('error'));
      await signedOut;

      expect(publishedTypes()).toEqual(['SIGNED_IN']);
    });

    it('announces an ended session after refresh-token answers 401 (3)', async () => {
      const tokens = await signIn();
      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(tokens.accessToken),
      );
      (await pending(REFRESH)).flush(unauthorized.body, unauthorized.options);
      await renewed;

      expect(publishedTypes()).toEqual(['SIGNED_IN', 'SESSION_ENDED']);
    });

    it.each([
      ['a network error', () => new ProgressEvent('error'), undefined],
      ['a 5xx', null, { status: 503, statusText: 'Unavailable' }],
      [
        'a 429',
        null,
        {
          status: 429,
          statusText: 'Too Many Requests',
          headers: { 'Retry-After': '30' },
        },
      ],
    ])(
      'announces nothing after %s (not a confirmed sign-out)',
      async (_name, networkError, failure) => {
        const tokens = await signIn();
        const renewed = firstValueFrom(
          session.renewAfterUnauthorized(tokens.accessToken),
        ).catch(() => 'failed');
        const request = await pending(REFRESH);
        if (networkError) {
          request.error(networkError());
        } else {
          request.flush({ status: failure?.status }, failure);
        }
        await renewed;

        expect(publishedTypes()).toEqual(['SIGNED_IN']);
        expect(session.user()).not.toBeNull();
        expect(storage.getItem(SESSION_HINT_KEY)).toBe('1');
      },
    );

    it('announces a user change that its own refresh found (no event had told it)', async () => {
      const tokens = await signIn(someTokens(aUser()));
      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(tokens.accessToken),
      );
      (await pending(REFRESH)).flush(someTokens(aPlatformAdmin()));
      await renewed;

      expect(publishedTypes()).toEqual(['SIGNED_IN', 'USER_CHANGED']);
    });

    it('never puts a token, session id, user id or account detail in a message (7)', async () => {
      const first = await signIn(someTokens(aUser()));
      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(first.accessToken),
      );
      const second = someTokens(aPlatformAdmin());
      (await pending(REFRESH)).flush(second);
      await renewed;
      const signedOut = session.signOut();
      (await pending(LOGOUT)).flush(null, noContent);
      await signedOut;

      const text = JSON.stringify(channel.posted);
      expect(channel.posted).toHaveLength(3);
      for (const secret of [
        first.accessToken,
        second.accessToken,
        first.sessionId,
        aUser().id,
        aPlatformAdmin().id,
        aUser().email,
        aPlatformAdmin().email,
        'eyJ',
        'Bearer',
        'PLATFORM_ADMIN',
      ]) {
        expect(text).not.toContain(secret);
      }
      for (const message of channel.posted) {
        expect(Object.keys(message as object).sort()).toEqual([
          'id',
          'sender',
          'seq',
          'type',
          'v',
        ]);
      }
    });
  });

  describe('receiving', () => {
    it('re-checks the session through the cookie when another tab signs in (1)', async () => {
      await signIn();
      fromOtherTab('SIGNED_IN');

      const refresh = await pending(REFRESH);
      expect(refresh.request.body).toEqual({});
      expect(refresh.request.headers.get('X-FP-Client')).toBe('browser');
      refresh.flush(someTokens());
      await settle();

      expect(session.user()?.id).toBe(aUser().id);
      expect(publishedTypes()).toEqual(['SIGNED_IN']); // nothing re-announced
    });

    it('signs an anonymous tab in after the check, leaving the login page for its return URL', async () => {
      await router.navigateByUrl('/login?returnUrl=%2Fvehicles');
      fromOtherTab('SIGNED_IN');

      (await pending(REFRESH)).flush(someTokens());
      await settle();

      expect(session.status()).toBe('authenticated');
      expect(router.url).toBe('/vehicles');
    });

    it('does not follow an off-site return URL when leaving the login page', async () => {
      await router.navigateByUrl(
        '/login?returnUrl=' + encodeURIComponent('//evil.example'),
      );
      fromOtherTab('SIGNED_IN');

      (await pending(REFRESH)).flush(someTokens());
      await settle();

      expect(router.url).toBe('/');
    });

    it('never applies an identity from the event: a failed check signs no one in', async () => {
      fromOtherTab('SIGNED_IN');

      (await pending(REFRESH)).flush(unauthorized.body, unauthorized.options);
      await settle();

      expect(session.user()).toBeNull();
      expect(session.status()).toBe('anonymous');
    });

    it("stops using the held access token after another tab's sign-in", async () => {
      const tokens = await signIn();
      fromOtherTab('SIGNED_IN');
      const used = firstValueFrom(session.accessToken());

      const renewed = someTokens();
      (await pending(REFRESH)).flush(renewed);

      await expect(used).resolves.toBe(renewed.accessToken);
      expect(renewed.accessToken).not.toBe(tokens.accessToken);
    });

    it('clears this tab at once when another tab signs out, without a request (2, 9)', async () => {
      await router.navigateByUrl('/vehicles');
      await signIn();
      storage.removeItem(SESSION_HINT_KEY); // the sender cleared it

      fromOtherTab('SIGNED_OUT');

      expect(session.user()).toBeNull();
      expect(session.status()).toBe('anonymous');
      await expect(firstValueFrom(session.accessToken())).resolves.toBeNull();
      await expectNoRequest(LOGOUT);
      backend.expectNone(REFRESH);
      expect(router.url).toBe('/login?reason=signed-out&returnUrl=%2Fvehicles');
      expect(publishedTypes()).toEqual(['SIGNED_IN']);
    });

    it("ends this tab's session at once when another tab finds it ended (3)", async () => {
      await router.navigateByUrl('/shipments');
      await signIn();

      fromOtherTab('SESSION_ENDED');

      expect(session.user()).toBeNull();
      await expectNoRequest(REFRESH);
      backend.expectNone(LOGOUT);
      expect(router.url).toBe(
        '/login?reason=session-expired&returnUrl=%2Fshipments',
      );
      expect(publishedTypes()).toEqual(['SIGNED_IN']);
    });

    it('leaves an anonymous tab where it is on a sign-out elsewhere', async () => {
      await router.navigateByUrl('/login');
      fromOtherTab('SIGNED_OUT');

      await expectNoRequest(LOGOUT);
      expect(router.url).toBe('/login');
    });

    it("switches from user A to user B: A's state is cleared before B's is shown (4)", async () => {
      await router.navigateByUrl('/vehicles');
      const seen: (string | null)[] = [];
      session.userChanges.subscribe((user) => seen.push(user?.id ?? null));
      await signIn(someTokens(aUser()));
      const generation = session.sessionGeneration();

      fromOtherTab('SIGNED_IN');
      (await pending(REFRESH)).flush(someTokens(aPlatformAdmin()));
      await settle();

      expect(seen).toEqual([null, aUser().id, null, aPlatformAdmin().id]);
      expect(session.sessionGeneration()).not.toBe(generation);
      expect(router.url).toBe('/');
      // The switch was announced by the tab that signed in: not again here.
      expect(publishedTypes()).toEqual(['SIGNED_IN']);
    });

    it('ignores delayed events older than a newer change in this tab (5)', async () => {
      const signedOutEarlier = allocate(); // 1: another tab's sign-out
      const endedEarlier = allocate(); // 2: another tab's ended session
      await signIn(); // 3: this tab's sign-in

      fromOtherTab('SIGNED_OUT', signedOutEarlier);
      fromOtherTab('SESSION_ENDED', endedEarlier);
      fromOtherTab('SIGNED_OUT', 3); // same number as this tab's own change

      expect(session.user()).not.toBeNull();
      await expectNoRequest(REFRESH);
    });

    it('ignores a sign-out that arrives after a newer sign-in event (5)', async () => {
      const signedOut = allocate(); // 1
      fromOtherTab('SIGNED_IN'); // 2, delivered first
      (await pending(REFRESH)).flush(someTokens());
      await settle();

      fromOtherTab('SIGNED_OUT', signedOut); // delivered late

      expect(session.user()?.id).toBe(aUser().id);
    });

    it('stays signed out when an older sign-in arrives after a newer sign-out (5)', async () => {
      await router.navigateByUrl('/vehicles');
      await signIn(); // 1
      const signedIn = allocate(); // 2: another tab's sign-in...
      fromOtherTab('SIGNED_OUT'); // 3: ...then its sign-out, delivered first
      expect(session.user()).toBeNull();

      fromOtherTab('SIGNED_IN', signedIn); // delivered late

      await expectNoRequest(REFRESH);
      expect(session.user()).toBeNull();
    });

    it('ignores events from before this tab started', async () => {
      storage.setItem(SESSION_SEQUENCE_KEY, '10');
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideRouter([{ path: '**', component: BlankPage }]),
          ...provideAuthTesting(clock, { channel }),
          { provide: SESSION_HINT_STORAGE, useValue: storage },
        ],
      });
      const started = TestBed.inject(AuthSession);
      backend = TestBed.inject(HttpTestingController);

      fromOtherTab('SIGNED_IN', 9);
      fromOtherTab('SIGNED_IN', 10);
      await expectNoRequest(REFRESH);
      fromOtherTab('SIGNED_IN', 11);
      (await pending(REFRESH)).flush(someTokens());
      await settle();
      expect(started.user()).not.toBeNull();
    });

    it('asks again when a refresh answer was overtaken by a newer sign-in elsewhere', async () => {
      const tokens = await signIn(someTokens(aUser()));
      const renewed = firstValueFrom(
        session.renewAfterUnauthorized(tokens.accessToken),
      );
      const first = await pending(REFRESH);

      // This refresh is answered (change 2) and releases the lock; another
      // tab then signs in as user B (change 3), and its event arrives before
      // this tab applies its answer.
      locks.afterRelease = () => fromOtherTab('SIGNED_IN');
      first.flush(someTokens(aUser()));
      const second = await pending(REFRESH);
      const userB = someTokens(aPlatformAdmin());
      second.flush(userB);

      await expect(renewed).resolves.toBe(userB.accessToken);
      expect(session.user()?.id).toBe(aPlatformAdmin().id);
    });

    it('handles a duplicated event once (6)', async () => {
      await signIn();
      const event = {
        v: 2,
        type: 'SIGNED_IN',
        id: 'same-event',
        sender: 'other-tab',
        seq: allocate(),
      };
      channel.deliver(event);
      channel.deliver(event);

      (await pending(REFRESH)).flush(someTokens());
      await expectNoRequest(REFRESH);
    });

    it('shares one check between several sign-in events', async () => {
      await signIn();
      fromOtherTab('SIGNED_IN');
      fromOtherTab('USER_CHANGED');

      (await pending(REFRESH)).flush(someTokens());
      await expectNoRequest(REFRESH);
    });

    it('waits until a hidden tab is shown before checking the session', async () => {
      const visibility = vi
        .spyOn(document, 'visibilityState', 'get')
        .mockReturnValue('hidden');
      try {
        await signIn();
        fromOtherTab('SIGNED_IN');
        await expectNoRequest(REFRESH);

        visibility.mockReturnValue('visible');
        document.dispatchEvent(new Event('visibilitychange'));
        (await pending(REFRESH)).flush(someTokens());
        await settle();
        expect(session.user()).not.toBeNull();
      } finally {
        visibility.mockRestore();
      }
    });

    it('keeps the session on a transient failure of the check, and announces nothing', async () => {
      await signIn();
      fromOtherTab('SIGNED_IN');

      (await pending(REFRESH)).error(new ProgressEvent('error'));
      await settle();

      expect(session.user()).not.toBeNull();
      expect(storage.getItem(SESSION_HINT_KEY)).toBe('1');
      expect(publishedTypes()).toEqual(['SIGNED_IN']);
    });
  });

  describe('in-flight requests of the previous user (10)', () => {
    it('fails a request sent before another tab signed out with "session changed"', async () => {
      const tokens = await signIn();
      const result = firstValueFrom(
        TestBed.inject(HttpClient).get(MEMBERSHIPS),
      );
      const request = await pending(MEMBERSHIPS);
      expect(request.request.headers.get('Authorization')).toBe(
        `Bearer ${tokens.accessToken}`,
      );

      fromOtherTab('SIGNED_OUT');
      request.flush({ items: [] });

      await expect(result).rejects.toBeInstanceOf(SessionChangedError);
    });

    it("never sends or retries user A's request with user B's token", async () => {
      const tokens = await signIn(someTokens(aUser()));
      const http = TestBed.inject(HttpClient);
      const sentEarlier = firstValueFrom(http.get(MEMBERSHIPS));
      const early = await pending(MEMBERSHIPS);
      expect(early.request.headers.get('Authorization')).toBe(
        `Bearer ${tokens.accessToken}`,
      );

      fromOtherTab('SIGNED_IN');
      const startedLater = firstValueFrom(http.get('/api/organizations/1'));
      const userB = someTokens(aPlatformAdmin());
      (await pending(REFRESH)).flush(userB);
      // A's earlier request is answered 401 (A's session was revoked).
      early.flush({ status: 401 }, { status: 401, statusText: 'Unauthorized' });

      await expect(sentEarlier).rejects.toBeInstanceOf(SessionChangedError);
      await expect(startedLater).rejects.toBeInstanceOf(SessionChangedError);
      await expectNoRequest(MEMBERSHIPS);
      backend.expectNone('/api/organizations/1');
    });
  });
});

describe('AuthSession without BroadcastChannel (8)', () => {
  it('signs in, refreshes and signs out on its own, as before', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: BlankPage }]),
        ...provideAuthTesting({ now: START }),
      ],
    });
    const session = TestBed.inject(AuthSession);
    const backend = TestBed.inject(HttpTestingController);
    const take = async (url: string) => {
      for (let attempt = 0; attempt < 50; attempt++) {
        const [request] = backend.match(url);
        if (request) return request;
        await tick();
      }
      throw new Error(`No request to ${url}`);
    };

    const login = session.login('dispatcher@example.test', 'Correct-horse-42');
    const tokens = someTokens();
    (await take(LOGIN)).flush(tokens);
    await login;
    expect(session.user()).not.toBeNull();

    const renewed = firstValueFrom(
      session.renewAfterUnauthorized(tokens.accessToken),
    );
    (await take(REFRESH)).flush(someTokens());
    await expect(renewed).resolves.toBeTruthy();

    const signedOut = session.signOut();
    (await take(LOGOUT)).flush(null, noContent);
    await expect(signedOut).resolves.toBe(true);
    backend.verify();
  });
});
