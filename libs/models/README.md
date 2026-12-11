# @freight-platform/models

Shared TypeScript types and interfaces (DTOs, view models, configuration shapes). Framework-agnostic: no Angular imports.

- **Tags:** `scope:shared`, `type:models`
- **May depend on:** nothing
- **Current contents:** `AppEnvironment`, and the API contracts mirrored from the backend source: identity (`UserAccount`, `AuthTokens` (browser-mode `BrowserAuthResponse`, without refresh token), `LoginRequest`, `PlatformRoles`, `IdentityPermissions`, `AuthErrorCodes`), organizations (`Organization`, `OrganizationMembership`, `PagedResult`, `OrganizationRoles`, `OrganizationPermissions`) and `ProblemDetails`.
- **Test fixtures:** `@freight-platform/models/testing` (specs and E2E only), shaped like the real DTOs.

## Commands

```sh
npx nx test models
npx nx lint models
```
