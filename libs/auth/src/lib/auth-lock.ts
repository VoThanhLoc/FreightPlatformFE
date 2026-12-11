import { DOCUMENT, inject, Injectable, InjectionToken } from '@angular/core';
import { AUTH_TIMING } from './auth-config';

/** Name of the lock shared by every Portal and Admin tab of the origin. */
export const AUTH_LOCK_NAME = 'freight-platform.auth';

/** The part of the Web Locks API (`navigator.locks`) the session uses. */
export interface AuthLockManager {
  request<T>(
    name: string,
    options: { mode: 'exclusive'; signal?: AbortSignal },
    callback: () => Promise<T>,
  ): Promise<T>;
}

/** `navigator.locks`, or `null` where the Web Locks API is unavailable. */
export const AUTH_LOCK_MANAGER = new InjectionToken<AuthLockManager | null>(
  'AUTH_LOCK_MANAGER',
  {
    providedIn: 'root',
    factory: () =>
      (inject(DOCUMENT).defaultView?.navigator.locks as
        AuthLockManager | undefined) ?? null,
  },
);

/**
 * Serializes the requests that read, rotate or replace the shared refresh
 * cookie (login, refresh-token, logout) across every tab of the origin, so
 * Portal and Admin tabs never present the same cookie at once.
 *
 * Uses the Web Locks API. Without it, requests are serialized within this tab
 * only, and the session's bounded 409 retry covers collisions between tabs.
 */
@Injectable({ providedIn: 'root' })
export class AuthLock {
  private readonly manager = inject(AUTH_LOCK_MANAGER);
  private readonly timing = inject(AUTH_TIMING);
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    if (this.manager) {
      return this.manager.request(
        AUTH_LOCK_NAME,
        { mode: 'exclusive', signal: timeoutSignal(this.timing.lockTimeoutMs) },
        task,
      );
    }
    const result = this.tail.then(task, task);
    this.tail = result.catch(() => undefined);
    return result;
  }
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  return typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(ms)
    : undefined;
}
