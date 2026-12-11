import { InjectionToken } from '@angular/core';

export interface AuthConfig {
  /** Sent as `deviceName` at sign-in so the session is recognizable (max 100 chars). */
  readonly deviceName: string;
  /** Prefix of this application's browser storage keys; unique per application. */
  readonly storageKey: string;
  /** Route of the sign-in page. */
  readonly loginPath: string;
  /** Route shown when the user is signed in but not allowed. */
  readonly accessDeniedPath: string;
}

export const AUTH_CONFIG = new InjectionToken<AuthConfig>('AUTH_CONFIG');

/** Current time in epoch milliseconds; replaceable in tests. */
export const AUTH_CLOCK = new InjectionToken<() => number>('AUTH_CLOCK', {
  providedIn: 'root',
  factory: () => () => Date.now(),
});

/** Timeouts and back-off of the browser session; replaceable in tests. */
export interface AuthTiming {
  /** Each login, refresh-token or logout request fails after this long. */
  readonly requestTimeoutMs: number;
  /** Waiting for the origin-wide auth lock gives up after this long. */
  readonly lockTimeoutMs: number;
  /** Pause before retrying a refresh answered 409 (`attempt` is 1 or 2). */
  readonly conflictRetryDelayMs: (attempt: number) => number;
  /** No new refresh after a transient failure for this long (unless `Retry-After` says otherwise). */
  readonly transientCooldownMs: number;
}

/**
 * The 409 retries end within about 1.5 s, far inside the API's 10-second
 * reuse grace period: a stale cookie is never presented after the grace
 * period by this algorithm (that would revoke the whole session).
 */
export const DEFAULT_AUTH_TIMING: AuthTiming = {
  requestTimeoutMs: 15_000,
  lockTimeoutMs: 20_000,
  conflictRetryDelayMs: (attempt) => 400 * attempt + Math.random() * 200,
  transientCooldownMs: 5_000,
};

export const AUTH_TIMING = new InjectionToken<AuthTiming>('AUTH_TIMING', {
  providedIn: 'root',
  factory: () => DEFAULT_AUTH_TIMING,
});
