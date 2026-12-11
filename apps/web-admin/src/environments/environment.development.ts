import { AppEnvironment } from '@freight-platform/models';

// Development configuration. Replaces environment.ts for `development` builds.
export const environment: AppEnvironment = {
  production: false,
  // Empty = same origin. In development the Portal dev server is the front door
  // on http://localhost:4200 for the Portal, Admin (/admin/) and /api, which it
  // proxies to the local Web API (http://localhost:5252, see
  // apps/web-portal/proxy.conf.mjs), so no CORS is needed.
  apiBaseUrl: '',
};
