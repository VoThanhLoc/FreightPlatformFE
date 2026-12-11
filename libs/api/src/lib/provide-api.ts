import { EnvironmentProviders, makeEnvironmentProviders } from '@angular/core';
import {
  provideHttpClient,
  withFetch,
  withInterceptors,
} from '@angular/common/http';
import { API_CONFIG, ApiConfig } from './api-config';
import { authInterceptor } from './auth-interceptor';

/**
 * Registers `HttpClient`, the API configuration and the authentication
 * interceptor for an application. Call once from the application's `app.config.ts`.
 */
export function provideApi(config: ApiConfig): EnvironmentProviders {
  return makeEnvironmentProviders([
    provideHttpClient(withFetch(), withInterceptors([authInterceptor])),
    { provide: API_CONFIG, useValue: config },
  ]);
}
