import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { OrganizationErrorCodes } from '@freight-platform/models';
import {
  describeApiError,
  ORGANIZATION_ERROR_FIELDS,
  ORGANIZATION_ERROR_MESSAGES,
} from './api-error-messages';
import { SessionChangedError, SessionUnavailableError } from './session-errors';

function httpError(
  status: number,
  body: object | null = null,
  headers: Record<string, string> = {},
): HttpErrorResponse {
  return new HttpErrorResponse({
    status,
    error: body,
    headers: new HttpHeaders(headers),
    url: '/api/organizations/x',
  });
}

describe('describeApiError', () => {
  it('has a message for every organization error code', () => {
    for (const code of Object.values(OrganizationErrorCodes)) {
      expect(ORGANIZATION_ERROR_MESSAGES[code], code).toBeTruthy();
    }
    for (const code of Object.keys(ORGANIZATION_ERROR_FIELDS)) {
      expect(Object.values(OrganizationErrorCodes)).toContain(code);
    }
  });

  it.each([
    [400, 'validation'],
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'not-found'],
    [409, 'conflict'],
    [422, 'business-rule'],
    [429, 'rate-limited'],
    [0, 'unavailable'],
    [500, 'unavailable'],
    [503, 'unavailable'],
    [418, 'unexpected'],
  ])('classifies status %i as %s', (status, kind) => {
    const description = describeApiError(httpError(status));
    expect(description.kind).toBe(kind);
    expect(description.message.length).toBeGreaterThan(0);
  });

  it('decides from the status and errorCode, never from the detail text', () => {
    const description = describeApiError(
      httpError(403, {
        errorCode: 'Organization.Forbidden',
        detail: 'Organization not found (this text must not matter)',
        traceId: '00-trace-01',
      }),
    );
    expect(description.kind).toBe('forbidden');
    expect(description.message).toBe(
      'Bạn không có quyền thực hiện thao tác này trong tổ chức.',
    );
    expect(description.message).not.toContain('this text must not matter');
  });

  it('keeps the original error, the errorCode and the trace id', () => {
    const cause = httpError(409, {
      errorCode: 'Organization.ConcurrentModification',
      traceId: '00-trace-02',
    });
    const description = describeApiError(cause);
    expect(description.cause).toBe(cause);
    expect(description.error).toEqual({
      status: 409,
      errorCode: 'Organization.ConcurrentModification',
      retryAfterSeconds: null,
      traceId: '00-trace-02',
    });
    expect(description.message).toBe(
      'Dữ liệu vừa được người khác thay đổi. Vui lòng tải lại và thử lại.',
    );
    expect(description.retryable).toBe(false);
  });

  it('uses the generic organization not-found message that does not reveal existence', () => {
    expect(
      describeApiError(httpError(404, { errorCode: 'Organization.NotFound' }))
        .message,
    ).toBe('Không tìm thấy tổ chức hoặc bạn không có quyền truy cập.');
  });

  it('shows the business rule message for known 422 codes and a generic one otherwise', () => {
    expect(
      describeApiError(httpError(422, { errorCode: 'Organization.NotActive' }))
        .message,
    ).toBe('Tổ chức không ở trạng thái hoạt động nên không thể thay đổi.');
    expect(
      describeApiError(
        httpError(422, {
          errorCode: 'Shipment.Unknown',
          detail: 'English detail',
        }),
      ).message,
    ).toBe('Không thể thực hiện thao tác này ở trạng thái hiện tại.');
  });

  it('includes Retry-After in the rate-limit message and marks it retryable', () => {
    const limited = describeApiError(
      httpError(429, null, { 'Retry-After': '42' }),
    );
    expect(limited.message).toBe(
      'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau 42 giây.',
    );
    expect(limited.retryable).toBe(true);
    expect(limited.error.retryAfterSeconds).toBe(42);
    expect(describeApiError(httpError(429)).message).toBe(
      'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau ít phút.',
    );
  });

  it('distinguishes network failures from server errors, both retryable', () => {
    const network = describeApiError(httpError(0));
    const server = describeApiError(httpError(500, { traceId: 't' }));
    expect(network.message).toBe(
      'Không thể kết nối tới hệ thống. Vui lòng thử lại.',
    );
    expect(server.message).toBe(
      'Hệ thống đang gặp sự cố. Vui lòng thử lại sau.',
    );
    expect(network.retryable && server.retryable).toBe(true);
  });

  it('treats a changed session as silent and an unrenewable one as unavailable', () => {
    expect(describeApiError(new SessionChangedError())).toMatchObject({
      kind: 'session-changed',
      message: '',
      retryable: false,
    });
    expect(describeApiError(new SessionUnavailableError()).kind).toBe(
      'unavailable',
    );
    expect(describeApiError(new Error('boom')).kind).toBe('unavailable');
  });

  it('maps a field error code to its request field', () => {
    const description = describeApiError(
      httpError(409, { errorCode: 'Organization.CodeAlreadyExists' }),
    );
    expect(description.fieldErrors).toEqual({
      organizationCode: 'Mã tổ chức này đã được sử dụng.',
    });
  });

  it('maps ASP.NET model validation errors to camelCase fields without the server text', () => {
    const description = describeApiError(
      httpError(400, {
        title: 'One or more validation errors occurred.',
        errors: {
          OrganizationName: ['The OrganizationName field is required.'],
          '$.taxCode': ['The JSON value could not be converted.'],
          'request.Email': ['Too long.'],
          '': ['A non-empty request body is required.'],
        },
      }),
    );
    expect(description.kind).toBe('validation');
    expect(description.fieldErrors).toEqual({
      organizationName: 'Giá trị này không hợp lệ.',
      taxCode: 'Giá trị này không hợp lệ.',
      email: 'Giá trị này không hợp lệ.',
    });
    expect(JSON.stringify(description.fieldErrors)).not.toContain('required');
  });

  it('lets a page override the message of a code', () => {
    expect(
      describeApiError(httpError(404, { errorCode: 'Organization.NotFound' }), {
        messages: { 'Organization.NotFound': 'Custom' },
      }).message,
    ).toBe('Custom');
  });
});
