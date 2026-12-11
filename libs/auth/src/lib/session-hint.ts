import { DOCUMENT, inject, Injectable, InjectionToken } from '@angular/core';

/**
 * Key of the "a session may exist" hint, shared by Portal and Admin: they
 * share one origin, so they share one refresh cookie.
 */
export const SESSION_HINT_KEY = 'fp.session-may-exist';

type HintStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Where the hint is kept: `localStorage`, or `null` when storage is disabled. */
export const SESSION_HINT_STORAGE = new InjectionToken<HintStorage | null>(
  'SESSION_HINT_STORAGE',
  {
    providedIn: 'root',
    factory: () => {
      try {
        return inject(DOCUMENT).defaultView?.localStorage ?? null;
      } catch {
        return null; // Storage disabled by the browser.
      }
    },
  },
);

/**
 * A non-secret hint that this browser may hold a refresh cookie. The HttpOnly
 * cookie cannot be seen by the application, so without the hint every page
 * load would have to call `refresh-token` just to learn there is no session.
 *
 * The value is a constant `1`: never a token, user id, session id or claim.
 * It is only a hint and never proof of authentication: only a successful
 * `refresh-token` or login establishes a session. It is set after a successful
 * login or refresh, cleared after a confirmed 401 or a completed logout, and
 * kept on transient failures. Without storage it reads as present, so a
 * session is never lost because the hint could not be kept.
 */
@Injectable({ providedIn: 'root' })
export class SessionHint {
  private readonly storage = inject(SESSION_HINT_STORAGE);

  present(): boolean {
    try {
      return !this.storage || this.storage.getItem(SESSION_HINT_KEY) === '1';
    } catch {
      return true;
    }
  }

  set(): void {
    this.attempt((storage) => storage.setItem(SESSION_HINT_KEY, '1'));
  }

  clear(): void {
    this.attempt((storage) => storage.removeItem(SESSION_HINT_KEY));
  }

  private attempt(write: (storage: HintStorage) => void): void {
    try {
      if (this.storage) {
        write(this.storage);
      }
    } catch {
      // Storage full or disabled: the hint is best effort.
    }
  }
}
