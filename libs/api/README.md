# @freight-platform/api

Communication with the FreightPlatform ASP.NET Core Web API. Endpoint clients exist only for endpoints verified in the backend source.

- **Tags:** `scope:shared`, `type:api`
- **May depend on:** `models`, `utils`
- **Contents:**
  - `provideApi({ baseUrl })`: `HttpClient` (fetch) with `authInterceptor`, and `API_CONFIG`.
  - `authInterceptor`:
    - adds the bearer token, only to URLs under `<baseUrl>/api/`;
    - on 401, renews the token once and retries the request once; a second 401 ends the session;
    - passes 403 through unchanged;
    - fails a request with `SessionChangedError` (not sent, not retried, response dropped) when the signed-in identity changed while it was in progress.
  - `API_AUTH_HANDLER` and `SKIP_AUTH`: the bridge that `libs/auth` implements, so this library does not depend on it.
  - `AuthApi`: `login`, `refresh`, `logout`, `logoutAll` (`/api/auth/*`) in browser mode: `X-FP-Client: browser`, JSON bodies (`{}` for refresh and logouts); the refresh token travels only in the HttpOnly cookie.
  - `SessionChangedError`, `SessionUnavailableError`: errors of requests stopped by the session.
  - `isSameOriginApi`: browser authentication requires the API on the application's origin.
  - `OrganizationsApi`: `listMine`, `listAllMine` (`GET /api/organizations`, every page).
  - `toApiError`: reduces an error to `status`, `errorCode`, `retryAfterSeconds` and `traceId` (from the ProblemDetails body).

## Commands

```sh
npx nx test api
npx nx lint api
```
