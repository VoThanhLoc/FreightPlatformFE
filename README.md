# FreightPlatform Frontend

Frontend monorepo for **FreightPlatform**, a freight transportation marketplace.
It contains two independent Angular applications that will consume the same
ASP.NET Core Web API (developed separately in `FreightPlatformBE`).

| Application  | Audience                                                                                    | Dev URL                      |
| ------------ | ------------------------------------------------------------------------------------------- | ---------------------------- |
| `web-portal` | Business users: shippers, vehicle owners, transport companies, drivers, warehouse operators | http://localhost:4200/       |
| `web-admin`  | Platform administrators (isolated permissions)                                              | http://localhost:4200/admin/ |

## Tech stack

| Concern         | Choice                                                                            |
| --------------- | --------------------------------------------------------------------------------- |
| Monorepo        | Nx 24.1 (integrated, TypeScript path aliases)                                     |
| Framework       | Angular 21.2: standalone components, lazy routes, no SSR                          |
| Language        | TypeScript 5.9, `strict` + Angular `strictTemplates`                              |
| UI components   | PrimeNG 21 with the `@primeuix/themes` Aura preset                                |
| Styles          | SCSS                                                                              |
| Unit tests      | Vitest: `@angular/build:unit-test` (apps), `@nx/vitest` + AnalogJS (libs)         |
| E2E tests       | Playwright (Chromium)                                                             |
| Lint / format   | ESLint 10 flat config (angular-eslint, `@nx/enforce-module-boundaries`), Prettier |
| Package manager | npm                                                                               |

Requirements: Node.js 24 LTS (tested with 24.15) and npm 11.

## Getting started

```sh
npm install
npm run e2e:install   # one-time: download the Playwright Chromium browser

npm start             # Portal http://localhost:4200/, Admin http://localhost:4200/admin/
```

The two applications are separate Angular apps, but in development they are served from **one
origin**, as in production, so they share the browser session (see "Development topology").
Both require signing in. The API is reached through `http://localhost:4200/api`, proxied to the
local FreightPlatform Web API at `http://localhost:5252` (the backend's `http` launch profile),
so start the API first to sign in. No account is seeded by the backend: register one through
`POST /api/auth/register`. The admin app additionally needs the `PLATFORM_ADMIN` role, which the
backend only grants through SQL (FreightPlatformBE `docs/identity/README.md`, section 9).

## Commands

| Command                | What it does                                    |
| ---------------------- | ----------------------------------------------- |
| `npm start`            | Serve Portal and Admin on http://localhost:4200 |
| `npm run start:portal` | Same as `npm start`                             |
| `npm run start:admin`  | Same as `npm start` (Admin is at `/admin/`)     |
| `npm run build`        | Production build of all applications to `dist/` |
| `npm run build:portal` | Production build of `web-portal`                |
| `npm run build:admin`  | Production build of `web-admin`                 |
| `npm test`             | Unit tests for all projects                     |
| `npm run lint`         | Lint all projects, including module boundaries  |
| `npm run e2e`          | Playwright E2E tests, one project at a time     |
| `npm run format`       | Format all files with Prettier                  |
| `npm run format:check` | Check formatting                                |
| `npm run graph`        | Open the Nx project graph                       |

Targeting a single project with Nx:

```sh
npx nx serve web-portal
npx nx build web-admin --configuration=development
npx nx test api
npx nx lint ui
npx nx e2e web-admin-e2e
npx nx show project web-portal   # list all targets of a project
```

## Development topology

`nx serve web-portal` (`npm start`) serves everything from one browser origin,
`http://localhost:4200`, as the reverse proxy does in production:

| Path                  | Served by                                                                    |
| --------------------- | ---------------------------------------------------------------------------- |
| `/api`, `/api/*`      | The Web API at `http://localhost:5252` (proxied, path and headers unchanged) |
| `/admin`              | Redirect to `/admin/`                                                        |
| `/admin/`, `/admin/*` | The Admin dev server (internal, port 4300; base href `/admin/`)              |
| anything else         | The Portal (SPA fallback for its routes)                                     |

- The rules live in [apps/web-portal/proxy.conf.mjs](apps/web-portal/proxy.conf.mjs) and run before
  the Portal's own files, so `/api` and `/admin` never fall through to the Portal. They match
  whole path segments: `/api-docs` and `/administrator` go to the Portal.
- The proxy reuses its connections to Admin and the API (a keep-alive agent). Without it, every
  proxied request opened a new connection; on Windows that intermittently crashed the Portal dev
  server under E2E load.
- `/api` responses carry no CORS headers. The Angular dev server's built-in CORS middleware
  reflects any request `Origin` in `Access-Control-Allow-Origin`; the proxy removes every
  `Access-Control-*` response header from `/api` and `/api/*` responses, so other origins cannot
  read them, as in production. Portal and Admin pages keep the dev server's default behavior.
- The Portal's `serve` target depends on `web-admin:serve` and waits until it is ready, so both
  start together and the Portal is reachable only once Admin is. If Admin cannot start (for example
  port 4300 is taken), the Portal is not started and the command fails. Ctrl+C stops both.
- Admin's development build uses `baseHref: "/admin/"`; its production build is unchanged.
  Open Admin through `http://localhost:4200/admin/`, not on port 4300: only the shared origin
  shares the session (cookie, session hint and counter, Web Locks, `BroadcastChannel`) with the
  Portal. Its own `proxy.conf.json` only matters when it is served alone.
- E2E: locally both Playwright projects start this topology (Admin's `baseURL` is
  `http://localhost:4200/admin/`, and its specs navigate with base-relative paths such as
  `goto('login')`). With `CI` set, they use the production builds on their own ports
  (`serve-static`), and the cross-app and dev-proxy specs, which need one origin, are left out (`testIgnore`). Run the two
  projects one at a time (`npm run e2e` does): they share port 4200.

## Workspace structure

```
apps/
  web-portal/            Business-user application
    src/app/
      app.config.ts      Root providers (router, page titles, API, UI)
      app.routes.ts      Layout route + lazy feature routes + Access Denied / Not Found
      layout/            App layout (wraps the shared AppShell) and its sidebar navigation
      features/<name>/   One folder per feature, loaded via <name>.routes.ts
    src/environments/    environment.ts (production) / environment.development.ts
  web-portal-e2e/        Playwright tests for web-portal
  web-admin/             Platform-administration application (same layout)
  web-admin-e2e/         Playwright tests for web-admin
libs/
  ui/                    Shared layout, page building blocks, status pages, PrimeNG theme
    src/styles/          Global design tokens (freight-ui.scss)
  api/                   Web API: HttpClient setup, auth interceptor, endpoint clients
  auth/                  Session, login/logout, token refresh, active-organization context
  permissions/           Access rules, route guards, *fpPermIfAllowed directive
  models/                API contracts (DTOs, role/permission codes) and AppEnvironment
  utils/                 Shared pure helper functions (framework-agnostic)
```

Libraries are imported by alias, for example `import { provideApi } from '@freight-platform/api';`.
Only what a library exports from its `src/index.ts` is public. Two test-only entry points exist
for specs: `@freight-platform/models/testing` (fixtures shaped like the backend DTOs) and
`@freight-platform/auth/testing` (session providers backed by `HttpTestingController`).

## Project boundaries

Every project has a **scope** tag and a **type** tag. `npm run lint` enforces the rules below
(`eslint.config.mjs`).

**Scope:** applications stay isolated from each other.

| Source             | May depend on                      |
| ------------------ | ---------------------------------- |
| `scope:web-portal` | `scope:web-portal`, `scope:shared` |
| `scope:web-admin`  | `scope:web-admin`, `scope:shared`  |
| `scope:shared`     | `scope:shared`                     |

**Type:** layers; dependencies only point downwards, so cycles are impossible.

| Source             | May depend on                             |
| ------------------ | ----------------------------------------- |
| `type:app`         | ui, api, auth, permissions, models, utils |
| `type:permissions` | auth, models, utils                       |
| `type:auth`        | api, models, utils                        |
| `type:api`         | models, utils                             |
| `type:ui`          | models, utils                             |
| `type:utils`       | models                                    |
| `type:models`      | nothing                                   |
| `type:e2e`         | models, utils                             |

`ui` deliberately cannot use `auth` or `permissions`. Permission-aware UI (guards,
`*hasPermission`-style directives) belongs in `libs/permissions`.

## Application shell

Both applications render the shared `fp-ui-app-shell` from `libs/ui`. Each app supplies its own
navigation (`layout/navigation.ts`) and layout component, so their navigation stays independent.

| Viewport                 | Sidebar behavior                                                  |
| ------------------------ | ----------------------------------------------------------------- |
| Desktop (≥ 1024px)       | Persistent; the header toggle collapses it to an icon rail        |
| Tablet/mobile (< 1024px) | Off-canvas drawer; closes on backdrop click, Escape or navigation |

The portal uses a light sidebar and the admin app a dark one, so administrators can tell the
consoles apart at a glance. The header shows the signed-in account (`AccountMenu`, projected
through the shell's `fpHeaderAccount` slot) with sign-out; in the portal it also shows and
switches the active organization. The notification control is still a placeholder.

**Route conventions:**

- `title: 'Vehicles'` → browser title `Vehicles | FreightPlatform Portal` (`provideAppTitle`).
- `data: { breadcrumb: 'Vehicles' }` → breadcrumb entry. Only a route's own `data` counts, not
  inherited data.
- Navigation entries without a real feature yet route to `FeaturePlaceholderPage`, whose
  `heading` input is bound from route `data`.

**Adding a feature:** replace the contents of `features/<name>/<name>.routes.ts` with the real
routes and components. `app.routes.ts` and the navigation need no change.

**Shared building blocks (`@freight-platform/ui`):** `AppShell`, `AppHeader`, `SidebarNav`,
`Breadcrumb`, `AccountMenu`, `LoginPanel`, `PageContainer`, `LoadingState`, `EmptyState`,
`ErrorState`, `NotFoundPage`, `AccessDeniedPage`, `FeaturePlaceholderPage`, `provideUi`,
`provideAppTitle`.

**Design tokens:** `libs/ui/src/styles/freight-ui.scss` defines `--fp-*` CSS variables for
typography, spacing, colors and layout, mapped onto the PrimeNG theme. Apps include it with
`@use 'freight-ui';`. Use the variables instead of hard-coded values. Icons come from
[PrimeIcons](https://primeng.org/icons) (`pi pi-*`).

## Authentication and permissions

The contract is taken from the backend source (FreightPlatformBE `AuthController`,
`Authentication/BrowserSession`, `OrganizationsController` and their DTOs; backend
`docs/api/authentication.md`). `libs/models` mirrors those DTOs.

The web clients use the API's **browser mode**. Native (mobile) clients keep the original body-token
mode; nothing here changes it.

| Endpoint (browser mode: `X-FP-Client: browser`, JSON body) | Used for                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------------------------ |
| `POST /api/auth/login`                                     | Sign-in. Sets the refresh cookie; returns the access token and `UserDto` |
| `POST /api/auth/refresh-token` with `{}`                   | Rotates the cookie; returns a new access token and `UserDto`             |
| `POST /api/auth/logout` with `{}`                          | Revokes the cookie's session and deletes the cookie (always 204)         |
| `POST /api/auth/logout-all` with `{}`                      | Available in `AuthApi`; not used by the UI yet                           |
| `GET /api/organizations`                                   | The caller's memberships, with roles and permissions in each             |

**Tokens.**

- The **refresh token** exists only in an HttpOnly cookie (`__Secure-FreightPlatform.Refresh` in
  production, `FreightPlatform.Refresh` in development; `SameSite=Lax`, `Path=/api/auth`). The
  application never reads, stores or sends it, and responses no longer contain it. Same-origin
  `fetch` attaches the cookie by itself, so no `withCredentials` is used.
- The **access token** (15 min JWT) lives in memory in `AuthSession`. It is never logged, stored
  or exposed through signals.
- Nothing token-like is stored in the browser. A non-secret hint, `localStorage`
  `fp.session-may-exist = 1`, only tells the next page load that a cookie may exist; without it,
  startup skips the refresh call. It is set after a successful sign-in or refresh, cleared after a
  401 or a completed sign-out, and kept on transient failures. It is never proof of a session.
- Leftover refresh tokens of the previous version (`sessionStorage` `fp.*.handover`) are deleted
  at startup.
- An XSS in the page can still use the access token or call `refresh-token` while the page is
  open, but can no longer take a long-lived refresh token away.

**One session for Portal and Admin.** They share one origin, so they share the cookie and its
session. Every tab of either app sees the same session after a reload; signing out in either app
ends it for both; signing in (in either app) replaces it, and the API revokes the session it
replaces. A tab that finds another user behind the cookie (its refresh returns a different user id)
clears the previous user's token, user, organizations and active organization **before** applying
the new user, and goes to the start page.

**Tabs stay in step** (`SessionEvents`, a `BroadcastChannel` named `freight-platform.session`,
shared by every Portal and Admin tab of the origin). Events are notifications only:

| Event           | Sent when                                                            | Other tabs                                                                                                                          |
| --------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `SIGNED_IN`     | a sign-in succeeded                                                  | stop using their access token and re-check the session through the cookie (`refresh-token`); a tab on the login page then continues |
| `USER_CHANGED`  | a tab's own refresh found another user (it had not been told)        | as `SIGNED_IN`                                                                                                                      |
| `SIGNED_OUT`    | the API confirmed a sign-out                                         | clear token, user and organizations at once and show `/login?reason=signed-out`; **no** logout request of their own                 |
| `SESSION_ENDED` | `refresh-token` answered 401 (or the cookie stayed stale after 409s) | end the session at once ("Your session has ended"), without requests                                                                |

- A message is exactly `{ v: 2, type, id, sender, seq }`: random event and tab ids and the change's
  sequence number. It never holds a token, cookie, session id, user id or account data, and it is
  never proof of anything: a tab only clears its own state, or asks the API through the cookie.
  Anything else (unknown type, extra field, missing or invalid `seq`, a version 1 message of the
  earlier time-ordered format) is dropped.
- **Duplicates** are dropped by id; a tab ignores its own messages.
- **Ordering** (`SessionSequence`): every change of the browser's session (sign-in, refresh,
  confirmed sign-out, ended session) gets the next number of an origin-wide counter in
  `localStorage` (`fp.session-sequence`, a plain number). The number is allocated **while holding
  the auth lock**, in the same step that writes the session hint, so numbers follow the order in which
  the cookie actually changed and need no clock. Each tab keeps the highest number it knows (its own
  changes, accepted events, and the stored number when it starts) and ignores any event whose number
  is not above it: a delayed older event never overwrites a newer state. Without storage no number
  can be allocated and nothing is announced (tabs then work on their own).
- A refresh whose answer was overtaken by a newer change announced meanwhile is sent again (at most
  three times in all), so a tab never keeps the previous session's token after another tab signed in.
- **No loops, no extra requests:** a tab never announces what it did because of an event (its
  re-check is not announced), never sends `logout` because of an event, and announces nothing for
  transient failures (network, timeout, 5xx, 429) or unconfirmed sign-outs. Several `SIGNED_IN`
  events share one re-check. A hidden tab re-checks only when it is shown again or makes a request,
  which saves rate-limited `refresh-token` calls.
- In-flight requests of the previous user fail with `SessionChangedError` (see "User switch safety").
- Without `BroadcastChannel` nothing is sent; every tab works on its own as before and learns of a
  change on its next refresh or API call.

**Session states** (`AuthSession.status`): `restoring` (startup check), `authenticated`,
`anonymous`, and `unavailable`: the API could not be asked (network error, timeout, 5xx, 429 or a
browser-mode refusal such as `Auth.BrowserOriginNotAllowed`). `unavailable` is not a sign-out: the
hint and cookie are kept, guards send the user to `/login?reason=unavailable` with a **Try again**
button, and the session is found again once the API answers. Only a 401 means "signed out".

**Refresh.**

- Before a request, a token within 30 s of expiry is renewed first. The expiry is measured from the
  token's own `iat`/`exp`, so the client clock does not need to match the server's.
- A 401 triggers one refresh and one retry of the request; a second 401 ends the session.
- Login, refresh-token and logout run under one **origin-wide Web Lock** (`freight-platform.auth`),
  so Portal and Admin tabs never rotate the cookie at the same time. Without the Web Locks API they
  are serialized within the tab. Refreshes are also single-flight within a tab.
- Refresh outcomes: 200 continues. 401 ends the session ("Your session has ended"); the API has
  already deleted the cookie. 409 (another request rotated the cookie first) is retried at most
  twice, about 0.4 s and 0.8 s later: well inside the API's 10-second reuse grace period, after which
  presenting the old cookie would revoke the session. If 409 persists, the session ends locally
  **without** a logout call: the API's logout revokes whatever session the cookie names when it is
  sent, possibly a newer one.
- 429 (honouring `Retry-After`), network errors, timeouts (15 s), 5xx and browser-mode refusals keep
  the session and start a cool-down (default 5 s) during which no refresh is attempted: no refresh
  loops. The application never signs out by itself on these.
- **User switch safety:** a request belongs to the identity that was signed in when it started.
  If that identity changes before it completes, the interceptor does not send it, does not retry it
  and does not deliver its response; it fails with `SessionChangedError`. User A's request is never
  sent with user B's token.
- `login`, `refresh-token` and `logout` are never intercepted (`SKIP_AUTH`). The access token is only
  sent to URLs under the configured API base, and `provideAuth` refuses to start when the API base is
  on another origin.

**Sign-out.** Local state is cleared at once, then `logout` revokes the shared session. If the API
does not confirm it, the login page says so (`reason=sign-out-incomplete`) and offers **Sign out
again**: the cookie may still be valid, and a reload would find the session again.

**Organizations.** The backend has no server-side "active organization": organization endpoints
take the id in the URL and authorize against the caller's membership there. `OrganizationContext`
therefore loads the memberships after sign-in, and switching is a client-side choice. The choice
is remembered per user in `localStorage` (an id, not a secret) and re-validated on every load.

**Permissions** (`@freight-platform/permissions`):

- `evaluateAccess` returns `granted`, `unauthenticated`, `forbidden` or `organization-required`.
- Global roles and permissions (`PLATFORM_ADMIN`, `IDENTITY.USER.READ`) come from `UserDto`.
- Organization permissions (`ORGANIZATIONS.*`) come from the active organization's membership.
- As in the backend, `PLATFORM_ADMIN` grants **no** organization access.
- Guards: `authGuard`, `guestGuard` (login page) and `requireAccess(requirement)`. The last one
  sends signed-in users who are not allowed to `/access-denied`, adding
  `?reason=organization-required` when they have no active organization.
- Directive: `*fpPermIfAllowed`.
- These checks only shape the UI. The API authorizes every request itself.

| App    | Protection                                                                                                                                                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Portal | Every route requires a signed-in user                                                                                                                                                                     |
| Admin  | Every route requires a signed-in `PLATFORM_ADMIN`. A signed-in account without the role is sent to the login page, which says so and offers **Sign out**; its shared session is never ended automatically |

The `returnUrl` after sign-in is only followed if it is an in-app path (`safeReturnUrl`), so a
crafted link cannot redirect off-site.

## Known limitations and technical debt

- **Shared-IP rate limit (backend).** The API allows 10 requests per 60 s per client IP on
  login, refresh-token, logout, register and change-password (refused browser-mode requests count
  too). Every page load with the session hint and every tab's refresh (about every 15 minutes)
  use this budget, and users behind one office NAT share it. A 429 keeps the session and backs off,
  but users may see "couldn't check your session" under load. Production must also configure the
  API's `ReverseProxy:KnownProxies`/`KnownNetworks`, otherwise all users share one bucket. A
  separate, looser policy for `refresh-token` is a backend decision; it is not changed here.
- **Lost refresh response.** If a tab is closed or reloaded after the API rotated the cookie but
  before the browser stored the new one, the cookie is stale and that browser session cannot
  continue (repeated 409, then signed out locally). Inherent to rotation.
- **Cross-app events need one origin.** `BroadcastChannel`, `localStorage` (the session hint) and
  Web Locks are per origin. Portal and Admin share one origin in production and in development
  (see "Development topology"), so their tabs are kept in step. Opening Admin directly on its
  internal port 4300, or the CI `serve-static` setup (two ports), gives two origins: there only tabs
  of the same app are synchronized. No token is ever passed between origins to work around it.
- **Event ordering needs Web Locks.** Sequence numbers are unique because they are allocated under
  the origin-wide Web Lock. In a browser without the Web Locks API, two tabs could allocate the same
  number at once; the later event is then ignored as not newer, and that tab catches up on its next
  refresh (the API stays authoritative). Clearing site data resets the counter; tabs continue above
  the highest number they know.
- **Tabs of the previous Phase 2 build** (version 1 messages) are not understood, and vice versa,
  until they are reloaded; they learn of changes on their next refresh.
- **A script of the origin can post session events.** Any code running on the origin (an XSS) can
  post a valid `SIGNED_OUT`, making tabs clear their state, or `SIGNED_IN`, making them call
  `refresh-token`. It gains nothing from it: events never carry or grant credentials.
- **Each tab re-checks after a sign-in.** One sign-in costs one `refresh-token` call per visible open
  tab (hidden tabs wait), within the shared-IP rate limit above.
- Organization permissions can be stale until the memberships are reloaded; the API stays
  authoritative.

## Conventions

- **Standalone components only**, with `OnPush` change detection.
- **Lazy-load every feature** via `loadComponent` / `loadChildren` in `app.routes.ts`.
- **Feature-based organization:** app-specific features live in `apps/<app>/src/app/features/<feature>`.
  Move code into a library only when both applications need it.
- **No global state library** (NgRx etc.) until requirements justify one. Use Angular signals and services.
- **API calls** go through `libs/api`. Endpoint clients are added only for endpoints that exist in
  the backend source, with DTOs mirrored in `libs/models`.
- **Environment values** are typed by `AppEnvironment` (`@freight-platform/models`). The development
  build swaps in `environment.development.ts` through `fileReplacements`.
- Selector prefixes: `fp-` (web-portal), `fpa-` (web-admin), `fp-ui-` (ui).

## Configuration notes

- `apiBaseUrl` is empty in all environment files: requests go to the app's own origin. Browser
  authentication is **same-origin only** (cookie, `Origin` allow-list, Fetch Metadata); there is no
  CORS and none should be added. In development the Portal dev server proxies `/api` to
  `http://localhost:5252` for both apps, so the API sees `Origin: http://localhost:4200`; its
  Development settings allow `http://localhost:4200` (and `http://localhost:4300`, now only used
  when Admin is served alone). In production, Portal, Admin and the API share one origin behind the
  reverse proxy, whose public origin must be in `BrowserSession:AllowedOrigins` (otherwise every
  sign-in and refresh is refused with 403 and the apps show "couldn't check your session").
- Playwright runs Chromium only. Firefox and WebKit can be enabled in each `playwright.config.mts`.
- Angular libraries use the `vitest-analog` runner because the official `@angular/build:unit-test`
  runner requires buildable libraries, which this workspace does not need.
- The initial-bundle **warning** budget is 700 kB (error: 1 MB). The PrimeNG Aura theme and
  components make up most of the ~650 kB (≈146 kB gzipped) initial bundle.
- `libs/ui/package.json` only declares `"sideEffects"`. It lets the build tree-shake the `ui`
  barrel per chunk, so the login form (with `@angular/forms`) stays in the lazy login chunk
  instead of the initial bundle (≈44 kB saved).
- Angular 21 is pinned on purpose (Angular 22 is the current major). Upgrade later with
  `npx nx migrate latest`.

## Generating code

```sh
npx nx g @nx/angular:component apps/web-portal/src/app/features/<feature>/<name>
npx nx g @nx/angular:library libs/<name> --tags="scope:shared,type:<type>"
```

Always add `scope:*` and `type:*` tags to new projects and, if needed, a matching
`depConstraints` entry in `eslint.config.mjs`.
