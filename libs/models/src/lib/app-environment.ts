/**
 * Runtime configuration shape shared by every FreightPlatform application.
 *
 * Each app provides concrete values in `src/environments/*.ts`.
 */
export interface AppEnvironment {
  /** `true` for production builds. */
  readonly production: boolean;
  /**
   * Base URL of the FreightPlatform ASP.NET Core Web API.
   * An empty string means "same origin as the application".
   */
  readonly apiBaseUrl: string;
}
