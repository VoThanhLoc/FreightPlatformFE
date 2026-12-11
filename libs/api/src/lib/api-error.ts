import { HttpErrorResponse } from '@angular/common/http';
import { ProblemDetails } from '@freight-platform/models';

/** A failed API call reduced to what UI code may branch on. */
export interface ApiError {
  /** HTTP status; 0 when the server could not be reached. */
  readonly status: number;
  /** Stable machine-readable code from the ProblemDetails body, if any. */
  readonly errorCode: string | null;
  /** Seconds from a `Retry-After` header (rate limiting), if any. */
  readonly retryAfterSeconds: number | null;
  /** Correlation id to quote to support, if any. */
  readonly traceId: string | null;
}

export function toApiError(error: unknown): ApiError {
  if (!(error instanceof HttpErrorResponse)) {
    return {
      status: 0,
      errorCode: null,
      retryAfterSeconds: null,
      traceId: null,
    };
  }
  const body = isProblemDetails(error.error) ? error.error : null;
  const retryAfter = Number(error.headers?.get('Retry-After'));
  return {
    status: error.status,
    errorCode: body?.errorCode ?? null,
    retryAfterSeconds:
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
    traceId: body?.traceId ?? null,
  };
}

function isProblemDetails(value: unknown): value is ProblemDetails {
  return typeof value === 'object' && value !== null;
}
