import { HttpClient, HttpContext, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { AuthTokens, LoginRequest } from '@freight-platform/models';
import { Observable } from 'rxjs';
import { API_CONFIG, apiUrl } from './api-config';
import { SKIP_AUTH } from './auth-handler';

/** Header that selects the API's browser mode (`BrowserClient` in FreightPlatformBE). */
export const BROWSER_CLIENT_HEADER = 'X-FP-Client';
export const BROWSER_CLIENT_VALUE = 'browser';

/**
 * `/api/auth` endpoints in **browser mode** (FreightPlatformBE AuthController):
 * every call sends `X-FP-Client: browser` and a JSON body, and the refresh
 * token travels only in the HttpOnly cookie (`Path=/api/auth`), which the
 * browser attaches to these same-origin requests by itself. The application
 * never reads, stores or sends the refresh token.
 *
 * Login, refresh-token and logout never carry an access token and never
 * trigger a refresh; logout-all is authenticated with the access token.
 */
@Injectable({ providedIn: 'root' })
export class AuthApi {
  private readonly http = inject(HttpClient);
  private readonly config = inject(API_CONFIG);
  private readonly headers = new HttpHeaders({
    [BROWSER_CLIENT_HEADER]: BROWSER_CLIENT_VALUE,
  });
  private readonly anonymous = {
    headers: this.headers,
    context: new HttpContext().set(SKIP_AUTH, true),
  };

  /** `POST /api/auth/login` → 200 tokens and the refresh cookie; 401/403/429 ProblemDetails. */
  login(request: LoginRequest): Observable<AuthTokens> {
    return this.http.post<AuthTokens>(
      apiUrl(this.config, '/api/auth/login'),
      request,
      this.anonymous,
    );
  }

  /** `POST /api/auth/refresh-token` with `{}` → 200 tokens and a rotated cookie; 401 or 409. */
  refresh(): Observable<AuthTokens> {
    return this.http.post<AuthTokens>(
      apiUrl(this.config, '/api/auth/refresh-token'),
      {},
      this.anonymous,
    );
  }

  /** `POST /api/auth/logout` with `{}` → always 204; revokes the cookie's session and deletes the cookie. */
  logout(): Observable<void> {
    return this.http.post<void>(
      apiUrl(this.config, '/api/auth/logout'),
      {},
      this.anonymous,
    );
  }

  /** `POST /api/auth/logout-all` with `{}` (bearer token) → 204; revokes every session of the user. */
  logoutAll(): Observable<void> {
    return this.http.post<void>(
      apiUrl(this.config, '/api/auth/logout-all'),
      {},
      { headers: this.headers },
    );
  }
}
