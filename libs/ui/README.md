# @freight-platform/ui

Shared presentational Angular components, the PrimeNG theme and global design tokens.
No data access, no auth or permission logic, no app-specific business code.

- **Tags:** `scope:shared`, `type:ui`
- **May depend on:** `models`, `utils`

## Contents

| Area     | Exports                                                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Setup    | `provideUi()` (PrimeNG + `FreightPlatformPreset`), `provideAppTitle()`                                                         |
| Layout   | `AppShell` (account slot `[fpHeaderAccount]`), `AppHeader`, `SidebarNav`, `Breadcrumb`, `AccountMenu`, `NavItem`, `NavSection` |
| Auth     | `LoginPanel` (presentational sign-in form; the app performs the sign-in and may project actions such as "Try again")           |
| Page     | `PageContainer`                                                                                                                |
| Feedback | `LoadingState`, `EmptyState`, `ErrorState`                                                                                     |
| Pages    | `NotFoundPage`, `AccessDeniedPage` (optional `reason` query parameter), `FeaturePlaceholderPage`                               |
| Styles   | `src/styles/freight-ui.scss` (`--fp-*` design tokens and base styles)                                                          |

Selector prefix: `fp-ui-`. Components are presentational: `ui` cannot depend on `auth` or `permissions`, so applications pass session data in and handle the outputs.

`package.json` here only declares `"sideEffects"`, so the build can tree-shake this barrel per lazy chunk.

## Commands

```sh
npx nx test ui
npx nx lint ui
```
