// Test helpers for code that uses @freight-platform/auth (import from
// `@freight-platform/auth/testing` in specs only). The HTTP traffic is answered
// with fixtures shaped like the real FreightPlatformBE browser-mode DTOs.
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { MAX_PAGE_SIZE, provideApi } from '@freight-platform/api';
import { Organization, UserAccount } from '@freight-platform/models';
import { aPage, someTokens } from '@freight-platform/models/testing';
import { AUTH_CLOCK, AUTH_TIMING, AuthTiming } from './lib/auth-config';
import { AUTH_LOCK_MANAGER, AuthLockManager } from './lib/auth-lock';
import { AuthSession } from './lib/auth-session';
import { provideAuth } from './lib/provide-auth';
import {
  SESSION_EVENTS_CHANNEL,
  SessionEventsChannel,
} from './lib/session-events';
import { SESSION_HINT_STORAGE } from './lib/session-hint';

/** A fixed "now" for specs that control token expiry. */
export const TEST_START = 1_900_000_000_000;

/** Timing for specs: no waiting between 409 retries. */
export const TEST_AUTH_TIMING: AuthTiming = {
  requestTimeoutMs: 10_000,
  lockTimeoutMs: 10_000,
  conflictRetryDelayMs: () => 0,
  transientCooldownMs: 5_000,
};

/** A `Storage` stand-in, fresh for each TestBed (the session hint must not leak between specs). */
export class MemoryStorage {
  private readonly items = new Map<string, string>();

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

/**
 * API + auth providers backed by `HttpTestingController` (same-origin API).
 * Pass a mutable clock to control access token expiry, and a lock manager to
 * stand in for the Web Locks API (by default the in-tab fallback is used),
 * and a channel to stand in for `BroadcastChannel` (by default there is none,
 * as in a browser without it).
 */
export function provideAuthTesting(
  clock?: { now: number },
  options: {
    lockManager?: AuthLockManager;
    channel?: SessionEventsChannel;
  } = {},
) {
  return [
    provideApi({ baseUrl: '' }),
    provideHttpClientTesting(),
    provideAuth({ deviceName: 'Test Device', storageKey: 'fp.test' }),
    { provide: SESSION_HINT_STORAGE, useFactory: () => new MemoryStorage() },
    { provide: AUTH_LOCK_MANAGER, useValue: options.lockManager ?? null },
    { provide: AUTH_TIMING, useValue: TEST_AUTH_TIMING },
    {
      provide: SESSION_EVENTS_CHANNEL,
      useValue: () => options.channel ?? null,
    },
    clock ? { provide: AUTH_CLOCK, useValue: () => clock.now } : [],
  ];
}

/** Signs `user` in through the real login flow, answering the login request. */
export async function signInForTest(user: UserAccount): Promise<void> {
  const result = TestBed.inject(AuthSession).login(
    'user@example.test',
    'Correct-horse-42',
  );
  await respondTo('/api/auth/login', someTokens(user));
  await result;
}

/**
 * Answers the next request to `url` once it has been sent: auth requests are
 * sent asynchronously, after the origin-wide auth lock is acquired.
 */
export async function respondTo(
  url: string,
  body: object | null,
  options?: { status: number; statusText: string },
): Promise<void> {
  const backend = TestBed.inject(HttpTestingController);
  for (let tick = 0; tick < 50; tick++) {
    const [request] = backend.match(url);
    if (request) {
      request.flush(body, options);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve));
  }
  throw new Error(`No request to ${url} was sent.`);
}

/**
 * Answers the memberships request of `OrganizationContext` (`GET
 * /api/organizations`, first page at the largest page size) once it has been
 * sent. Other requests to that URL, such as a list page's, are left alone.
 */
export async function respondWithOrganizations(
  organizations: readonly Organization[],
): Promise<void> {
  const backend = TestBed.inject(HttpTestingController);
  const isMemberships = (request: HttpRequest<unknown>) =>
    request.url === '/api/organizations' &&
    request.params.get('page') === '1' &&
    request.params.get('pageSize') === String(MAX_PAGE_SIZE);
  // The request is sent once lazy routes and the layout have loaded.
  // (`match` removes what it finds from the pending requests.)
  for (let tick = 0; tick < 50; tick++) {
    const [request, ...others] = backend.match(isMemberships);
    if (request) {
      if (others.length) {
        throw new Error(
          `Expected one GET /api/organizations request, got ${others.length + 1}.`,
        );
      }
      request.flush(aPage(organizations));
      return;
    }
    await new Promise((resolve) => setTimeout(resolve));
  }
  throw new Error('No GET /api/organizations request was sent.');
}

/** Answers the logout request (always 204 in the API). */
export function respondToLogout(): Promise<void> {
  return respondTo('/api/auth/logout', null, {
    status: 204,
    statusText: 'No Content',
  });
}

/**
 * A `BroadcastChannel` stand-in: records what this tab publishes, and
 * `deliver` hands it a message as if another tab had posted it.
 */
export class FakeSessionChannel implements SessionEventsChannel {
  readonly posted: unknown[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  closed = false;

  postMessage(message: unknown): void {
    this.posted.push(structuredClone(message));
  }

  deliver(data: unknown): void {
    this.onmessage?.(new MessageEvent('message', { data }));
  }

  close(): void {
    this.closed = true;
  }
}
