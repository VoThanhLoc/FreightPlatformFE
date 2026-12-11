import {
  HttpErrorResponse,
  HttpHeaders,
  HttpRequest,
} from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  anOrganization,
  aPage,
  someTokens,
} from '@freight-platform/models/testing';
import { firstValueFrom } from 'rxjs';
import { apiUrl, isApiRequest, isSameOriginApi } from './api-config';
import { toApiError } from './api-error';
import { AuthApi } from './auth-api';
import { SKIP_AUTH } from './auth-handler';
import { OrganizationsApi } from './organizations-api';
import { provideApi } from './provide-api';

describe('API clients', () => {
  let backend: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideApi({ baseUrl: '' }), provideHttpClientTesting()],
    });
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  const browserMode = (request: { request: HttpRequest<unknown> }) => {
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('X-FP-Client')).toBe('browser');
    expect(request.request.detectContentTypeHeader()).toBe('application/json');
    expect(request.request.withCredentials).toBe(false); // same-origin: cookies go by default
  };

  it('posts the login request in browser mode without authentication', async () => {
    const tokens = someTokens();
    const result = firstValueFrom(
      TestBed.inject(AuthApi).login({
        identifier: 'a@example.test',
        password: 'pw',
        deviceName: 'Web',
      }),
    );

    const request = backend.expectOne('/api/auth/login');
    browserMode(request);
    expect(request.request.body).toEqual({
      identifier: 'a@example.test',
      password: 'pw',
      deviceName: 'Web',
    });
    expect(request.request.context.get(SKIP_AUTH)).toBe(true);
    request.flush(tokens);
    await expect(result).resolves.toEqual(tokens);
    expect(tokens).not.toHaveProperty('refreshToken');
  });

  it('sends {} to refresh-token and logout: the refresh token travels only in the cookie', async () => {
    const api = TestBed.inject(AuthApi);
    const refreshed = firstValueFrom(api.refresh());
    const loggedOut = firstValueFrom(api.logout(), {
      defaultValue: undefined,
    });

    const refresh = backend.expectOne('/api/auth/refresh-token');
    browserMode(refresh);
    expect(refresh.request.body).toEqual({});
    expect(refresh.request.context.get(SKIP_AUTH)).toBe(true);
    refresh.flush(someTokens());
    const logout = backend.expectOne('/api/auth/logout');
    browserMode(logout);
    expect(logout.request.body).toEqual({});
    expect(logout.request.context.get(SKIP_AUTH)).toBe(true);
    logout.flush(null, { status: 204, statusText: 'No Content' });
    await Promise.all([refreshed, loggedOut]);
  });

  it('sends logout-all in browser mode with {} and the access token', async () => {
    const done = firstValueFrom(TestBed.inject(AuthApi).logoutAll(), {
      defaultValue: undefined,
    });

    const request = backend.expectOne('/api/auth/logout-all');
    browserMode(request);
    expect(request.request.body).toEqual({});
    expect(request.request.context.get(SKIP_AUTH)).toBe(false);
    request.flush(null, { status: 204, statusText: 'No Content' });
    await done;
  });

  it('collects every page of the caller organizations', async () => {
    const first = anOrganization({ id: 'org-1' });
    const second = anOrganization({ id: 'org-2' });
    const result = firstValueFrom(
      TestBed.inject(OrganizationsApi).listAllMine(),
    );

    const page1 = backend.expectOne(
      (r) => r.url === '/api/organizations' && r.params.get('page') === '1',
    );
    expect(page1.request.params.get('pageSize')).toBe('100');
    page1.flush({ ...aPage([first], 1, 1, 2) });
    backend
      .expectOne(
        (r) => r.url === '/api/organizations' && r.params.get('page') === '2',
      )
      .flush(aPage([second], 2, 1, 2));

    await expect(result).resolves.toEqual([first, second]);
  });
});

describe('API helpers', () => {
  it('builds URLs and recognizes API requests for a base URL', () => {
    const config = { baseUrl: 'https://api.example.test/' };
    expect(apiUrl(config, '/api/auth/login')).toBe(
      'https://api.example.test/api/auth/login',
    );
    expect(isApiRequest(config, 'https://api.example.test/api/x')).toBe(true);
    expect(isApiRequest(config, 'https://api.example.test.evil/api/x')).toBe(
      false,
    );
    expect(isApiRequest({ baseUrl: '' }, '/api/x')).toBe(true);
    expect(isApiRequest({ baseUrl: '' }, '//evil.test/api/x')).toBe(false);
  });

  it('accepts only an API on the application origin', () => {
    const origin = 'https://kenhhangnhanh.com.vn';
    expect(isSameOriginApi({ baseUrl: '' }, origin)).toBe(true);
    expect(isSameOriginApi({ baseUrl: '/' }, origin)).toBe(true);
    expect(isSameOriginApi({ baseUrl: origin }, origin)).toBe(true);
    expect(
      isSameOriginApi({ baseUrl: 'https://api.kenhhangnhanh.com.vn' }, origin),
    ).toBe(false);
    expect(
      isSameOriginApi({ baseUrl: 'http://kenhhangnhanh.com.vn' }, origin),
    ).toBe(false);
    expect(isSameOriginApi({ baseUrl: '//evil.test' }, origin)).toBe(false);
  });

  it('reduces ProblemDetails errors to status, errorCode and Retry-After', () => {
    const error = new HttpErrorResponse({
      status: 429,
      error: { status: 429, errorCode: 'RateLimit', traceId: 'trace-1' },
      headers: new HttpHeaders({ 'Retry-After': '42' }),
    });
    expect(toApiError(error)).toEqual({
      status: 429,
      errorCode: 'RateLimit',
      retryAfterSeconds: 42,
      traceId: 'trace-1',
    });
    expect(toApiError(new Error('boom'))).toMatchObject({
      status: 0,
      errorCode: null,
    });
  });
});
