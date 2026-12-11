import { InjectionToken } from '@angular/core';

export interface ApiConfig {
  /**
   * Base URL of the FreightPlatform Web API, without the `/api` segment.
   * An empty string means "same origin as the application".
   */
  readonly baseUrl: string;
}

export const API_CONFIG = new InjectionToken<ApiConfig>('API_CONFIG');

/** Absolute or same-origin URL of an API path such as `/api/auth/login`. */
export function apiUrl(config: ApiConfig, path: string): string {
  return `${trimTrailingSlash(config.baseUrl)}${path}`;
}

/**
 * Whether a request URL targets the configured API. Only such requests may
 * carry the access token, so it never leaks to another origin.
 */
export function isApiRequest(config: ApiConfig, url: string): boolean {
  return url.startsWith(apiUrl(config, '/api/'));
}

function trimTrailingSlash(value: string): string {
  return value.endsWith('/') ? value.slice(0, -1) : value;
}

/**
 * Whether the configured API is on the application's own origin. Browser
 * authentication depends on it: the HttpOnly refresh cookie is only sent to,
 * and the API only accepts browser-mode requests from, the same origin.
 */
export function isSameOriginApi(config: ApiConfig, origin: string): boolean {
  if (config.baseUrl === '') {
    return true;
  }
  try {
    return new URL(config.baseUrl, origin).origin === origin;
  } catch {
    return false;
  }
}
