import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import {
  describeApiError,
  SessionChangedError,
  SessionUnavailableError,
} from '@freight-platform/api';
import { createOutcomeUnknown } from './organization-create-page';

const response = (status: number, url = '/api/organizations') =>
  new HttpErrorResponse({
    status,
    statusText: 'Error',
    url,
    headers: new HttpHeaders(),
    error: { status, errorCode: null },
  });

describe('createOutcomeUnknown', () => {
  it.each([0, 500, 502, 503, 504])(
    'is unknown after %i on the create request',
    (status) => {
      expect(createOutcomeUnknown(describeApiError(response(status)))).toBe(
        true,
      );
    },
  );

  it('is unknown with an absolute API URL', () => {
    expect(
      createOutcomeUnknown(
        describeApiError(
          response(503, 'https://example.test/api/organizations'),
        ),
      ),
    ).toBe(true);
  });

  it('is unknown for a failure without an HTTP response', () => {
    expect(createOutcomeUnknown(describeApiError(new Error('boom')))).toBe(
      true,
    );
  });

  it.each([400, 401, 403, 404, 409, 422, 429])(
    'is known after %i: the API refused it',
    (status) => {
      expect(createOutcomeUnknown(describeApiError(response(status)))).toBe(
        false,
      );
    },
  );

  it('is known when the request was never sent (session renewal unavailable)', () => {
    expect(
      createOutcomeUnknown(describeApiError(new SessionUnavailableError())),
    ).toBe(false);
  });

  it('is known when the token renewal after a 401 failed (the create got the 401)', () => {
    expect(
      createOutcomeUnknown(
        describeApiError(response(503, '/api/auth/refresh-token')),
      ),
    ).toBe(false);
  });

  it('is known for a session change (the answer is dropped)', () => {
    expect(
      createOutcomeUnknown(describeApiError(new SessionChangedError())),
    ).toBe(false);
  });
});
