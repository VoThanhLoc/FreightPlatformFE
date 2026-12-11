import { HttpContextToken } from '@angular/common/http';
import { InjectionToken } from '@angular/core';
import { Observable } from 'rxjs';

/**
 * Bridge between the HTTP layer and the authentication session. `libs/api`
 * defines it so it does not depend on `libs/auth`; `libs/auth` provides it.
 */
export interface ApiAuthHandler {
  /**
   * A valid access token, refreshed first if it is about to expire;
   * `null` when there is no session (the request is then sent anonymously).
   */
  accessToken(): Observable<string | null>;

  /**
   * Called when the API rejected `rejectedToken` with 401. Returns a new access
   * token to retry with once, or `null` when the session cannot be renewed.
   */
  renewAfterUnauthorized(rejectedToken: string): Observable<string | null>;

  /** Called when a request retried with a renewed token is still rejected with 401. */
  sessionRejected(): void;

  /**
   * Identifies the signed-in identity: changes on every sign-in, sign-out and
   * user switch. A request whose identity changed before it completed fails
   * with `SessionChangedError` instead of being sent, retried or delivered.
   */
  sessionGeneration(): number;
}

export const API_AUTH_HANDLER = new InjectionToken<ApiAuthHandler>(
  'API_AUTH_HANDLER',
);

/**
 * Set on requests that must never carry an access token or trigger a refresh:
 * login, refresh-token and logout themselves.
 */
export const SKIP_AUTH = new HttpContextToken<boolean>(() => false);
