/**
 * RFC 9457 ProblemDetails returned by every FreightPlatform API error
 * (FreightPlatformBE docs/api/error-handling.md). Branch on `errorCode`, never on `detail`.
 */
export interface ProblemDetails {
  readonly type?: string;
  readonly title?: string;
  readonly status?: number;
  readonly detail?: string;
  readonly instance?: string;
  readonly traceId?: string;
  readonly errorCode?: string;
  readonly errors?: Readonly<Record<string, readonly string[]>>;
}
