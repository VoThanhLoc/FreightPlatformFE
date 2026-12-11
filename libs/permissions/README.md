# @freight-platform/permissions

Access rules mirroring the backend's two authorization scopes: global roles/permissions of the account, and permissions of the user's membership in the active organization. A platform administrator gets no implicit organization access. These checks only shape the UI: the API authorizes every request.

- **Tags:** `scope:shared`, `type:permissions`
- **May depend on:** `auth`, `models`, `utils`
- **Contents:**
  - `evaluateAccess(subject, requirement)`: a pure function returning `granted`, `unauthenticated`, `forbidden` or `organization-required`.
  - `AccessControl`: evaluates requirements against the current session.
  - Guards: `authGuard`, `guestGuard`, `requireAccess(requirement)`. When the session could not be checked (`unavailable`), they send users to the login page with `reason=unavailable` instead of treating them as signed out.
  - `PLATFORM_ADMIN_ACCESS` and `isPlatformAdmin`.
  - Directive: `*fpPermIfAllowed="requirement; else other"`.

## Commands

```sh
npx nx test permissions
npx nx lint permissions
```
