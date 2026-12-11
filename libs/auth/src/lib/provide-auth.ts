import {
  DOCUMENT,
  EnvironmentProviders,
  inject,
  makeEnvironmentProviders,
  provideAppInitializer,
  provideEnvironmentInitializer,
} from '@angular/core';
import {
  API_AUTH_HANDLER,
  API_CONFIG,
  isSameOriginApi,
} from '@freight-platform/api';
import { AUTH_CONFIG, AuthConfig } from './auth-config';
import { AuthSession } from './auth-session';

/**
 * Registers the authentication session for an application: configuration,
 * the HTTP layer's token handler, and finding the browser's session before the
 * first navigation. Requires `provideApi()` and `provideRouter()`.
 *
 * Fails at startup when the API is configured on another origin: the
 * HttpOnly refresh cookie and the API's browser-mode checks are same-origin.
 */
export function provideAuth(
  config: Pick<AuthConfig, 'deviceName' | 'storageKey'> & Partial<AuthConfig>,
): EnvironmentProviders {
  return makeEnvironmentProviders([
    {
      provide: AUTH_CONFIG,
      useValue: {
        loginPath: '/login',
        accessDeniedPath: '/access-denied',
        ...config,
      } satisfies AuthConfig,
    },
    { provide: API_AUTH_HANDLER, useExisting: AuthSession },
    provideEnvironmentInitializer(() => {
      const origin = inject(DOCUMENT).defaultView?.location.origin;
      if (origin && !isSameOriginApi(inject(API_CONFIG), origin)) {
        throw new Error(
          'apiBaseUrl must be empty or on the application origin: browser authentication is same-origin only.',
        );
      }
    }),
    provideAppInitializer(() => inject(AuthSession).restore()),
  ]);
}
