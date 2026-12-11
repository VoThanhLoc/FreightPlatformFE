import {
  HttpErrorResponse,
  HttpEvent,
  HttpInterceptorFn,
  HttpRequest,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, Observable, switchMap, tap, throwError } from 'rxjs';
import { API_CONFIG, isApiRequest } from './api-config';
import { API_AUTH_HANDLER, SKIP_AUTH } from './auth-handler';
import { SessionChangedError } from './session-errors';

/**
 * Adds `Authorization: Bearer <token>` to API requests. On 401 it asks the
 * session for a renewed token and retries the request **once**; a second 401
 * ends the session instead of looping. 403 is passed through unchanged: it
 * means "authenticated but not allowed", not "signed out".
 *
 * A request belongs to the identity that was signed in when it started. If
 * that identity changes before the request completes (sign-out, or another
 * account took over the shared browser session), the request is not sent, not
 * retried, and its response is not delivered: it fails with
 * `SessionChangedError`, so user A's request never runs as user B.
 */
export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const handler = inject(API_AUTH_HANDLER, { optional: true });
  const config = inject(API_CONFIG);

  if (
    !handler ||
    request.context.get(SKIP_AUTH) ||
    !isApiRequest(config, request.url)
  ) {
    return next(request);
  }

  const generation = handler.sessionGeneration();
  const changed = () => handler.sessionGeneration() !== generation;
  const send = (outgoing: HttpRequest<unknown>) =>
    guarded(next(outgoing), changed);

  return handler.accessToken().pipe(
    switchMap((token) => {
      if (changed()) {
        return throwError(() => new SessionChangedError());
      }
      if (!token) {
        return send(request);
      }
      return send(withToken(request, token)).pipe(
        catchError((error: unknown) => {
          if (!isUnauthorized(error)) {
            return throwError(() => error);
          }
          return handler.renewAfterUnauthorized(token).pipe(
            switchMap((renewed) => {
              if (!renewed) {
                return throwError(() => error);
              }
              if (changed()) {
                return throwError(() => new SessionChangedError());
              }
              return send(withToken(request, renewed)).pipe(
                catchError((retryError: unknown) => {
                  if (isUnauthorized(retryError)) {
                    handler.sessionRejected();
                  }
                  return throwError(() => retryError);
                }),
              );
            }),
          );
        }),
      );
    }),
  );
};

/** Fails with `SessionChangedError` for any event or error arriving after the identity changed. */
function guarded(
  events: Observable<HttpEvent<unknown>>,
  changed: () => boolean,
): Observable<HttpEvent<unknown>> {
  return events.pipe(
    tap(() => {
      if (changed()) {
        throw new SessionChangedError();
      }
    }),
    catchError((error: unknown) =>
      throwError(() => (changed() ? new SessionChangedError() : error)),
    ),
  );
}

function withToken(request: HttpRequest<unknown>, token: string) {
  return request.clone({ setHeaders: { Authorization: `Bearer ${token}` } });
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 401;
}
