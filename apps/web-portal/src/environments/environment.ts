import { AppEnvironment } from '@freight-platform/models';

// Production configuration (default build).
export const environment: AppEnvironment = {
  production: true,
  // Empty = same origin, which browser authentication requires (HttpOnly
  // refresh cookie, Origin allow-list): Portal, Admin and the Web API share one
  // origin behind the reverse proxy. There is no CORS, by design.
  apiBaseUrl: '',
};
