# @freight-platform/auth

The browser session: sign-in, sign-out, the current user, access-token handling over the API's HttpOnly refresh cookie (browser mode), and the active-organization context (one user can belong to several organizations with different roles).

- **Tags:** `scope:shared`, `type:auth`
- **May depend on:** `api`, `models`, `utils`
- **Contents:**
  - `provideAuth({ deviceName, storageKey })`: configuration, the HTTP token handler, a same-origin check of the API base, and finding the browser's session at startup.
  - `AuthSession`:
    - state: `status` (`restoring | authenticated | anonymous | unavailable`), `user`, `isAuthenticated`;
    - actions: `login()`, `signOut()` (resolves `false` when the API did not confirm it), `restore()` (startup and "Try again");
    - the access token in memory only; the refresh token never reaches the application (HttpOnly cookie);
    - login, refresh and logout under the origin-wide `AuthLock`; single-flight refresh with bounded 409 retries and a cool-down after transient failures;
    - user-switch detection: the previous user's state is cleared before a different user is applied, and `sessionGeneration()` changes so the interceptor drops that user's requests.
    - tab synchronization: publishes `SIGNED_IN`, `SIGNED_OUT` (confirmed only), `SESSION_ENDED` and `USER_CHANGED`; on events from other tabs it clears its state or re-checks the session through the cookie, ignoring stale events.
  - `SessionEvents` (`SESSION_EVENTS_CHANNEL`): the `BroadcastChannel` `freight-platform.session`. Messages are `{ v: 2, type, id, sender, seq }` with no secret; malformed, duplicate and own messages are dropped; closed when the application is destroyed; does nothing without `BroadcastChannel`.
  - `SessionSequence`: the origin-wide change counter (`fp.session-sequence`), allocated under the auth lock with the session hint; orders events without a clock.
  - `AuthLock` (`AUTH_LOCK_MANAGER`): Web Locks wrapper, with an in-tab fallback.
  - `SessionHint`: the non-secret `fp.session-may-exist` flag that lets startup skip the refresh call.
  - `AUTH_TIMING`: request and lock timeouts, 409 retry delays, cool-down.
  - `OrganizationContext`:
    - state: `organizations`, `activeOrganization`, `status`;
    - actions: `select()`, `reload()`, `whenSettled()`.
  - `loginFailureMessage`, `loginReasonNotice`: user-facing text for a failed sign-in and for the login page `reason` (`session-expired`, `unavailable`, `sign-out-incomplete`, `signed-out`).
  - `@freight-platform/auth/testing` (specs only): `provideAuthTesting` (in-memory session hint, optional fake lock manager and session channel, test timing), `FakeSessionChannel`, `signInForTest`, `respondTo`, `respondWithOrganizations`, `respondToLogout`, `MemoryStorage`.

See the root README, section "Authentication and permissions", for the session design, states and refresh algorithm.

## Commands

```sh
npx nx test auth
npx nx lint auth
```
