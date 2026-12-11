import {
  HttpClient,
  HttpContext,
  HttpErrorResponse,
} from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, Observable, of } from 'rxjs';
import { ApiAuthHandler, API_AUTH_HANDLER, SKIP_AUTH } from './auth-handler';
import { provideApi } from './provide-api';
import { SessionChangedError } from './session-errors';

class FakeHandler implements ApiAuthHandler {
  token: string | null = 'token-1';
  renewed: string | null = 'token-2';
  renewCalls: string[] = [];
  rejected = 0;
  generation = 0;
  /** Simulates a refresh that returned another user (shared cookie taken over). */
  switchUserOnAccessToken = false;
  switchUserOnRenewal = false;

  accessToken(): Observable<string | null> {
    if (this.switchUserOnAccessToken) {
      this.generation++;
    }
    return of(this.token);
  }
  renewAfterUnauthorized(rejectedToken: string): Observable<string | null> {
    this.renewCalls.push(rejectedToken);
    if (this.switchUserOnRenewal) {
      this.generation++;
    }
    return of(this.renewed);
  }
  sessionGeneration(): number {
    return this.generation;
  }
  sessionRejected(): void {
    this.rejected++;
  }
}

describe('authInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let handler: FakeHandler;

  function setup(withHandler = true) {
    handler = new FakeHandler();
    TestBed.configureTestingModule({
      providers: [
        provideApi({ baseUrl: 'https://api.example.test' }),
        provideHttpClientTesting(),
        withHandler ? { provide: API_AUTH_HANDLER, useValue: handler } : [],
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  }

  afterEach(() => backend.verify());

  const unauthorized = { status: 401, statusText: 'Unauthorized' };

  it('adds the bearer token to API requests', async () => {
    setup();
    const result = firstValueFrom(
      http.get('https://api.example.test/api/organizations'),
    );

    const request = backend.expectOne(
      'https://api.example.test/api/organizations',
    );
    expect(request.request.headers.get('Authorization')).toBe('Bearer token-1');
    request.flush({});
    await result;
  });

  it('never sends the token to another origin or a non-API path', async () => {
    setup();
    const other = firstValueFrom(http.get('https://evil.example.test/api/x'));
    const asset = firstValueFrom(http.get('https://api.example.test/health'));

    for (const url of [
      'https://evil.example.test/api/x',
      'https://api.example.test/health',
    ]) {
      const request = backend.expectOne(url);
      expect(request.request.headers.has('Authorization')).toBe(false);
      request.flush({});
    }
    await Promise.all([other, asset]);
  });

  it('skips requests marked SKIP_AUTH (login, refresh, logout)', async () => {
    setup();
    const result = firstValueFrom(
      http.post(
        'https://api.example.test/api/auth/refresh-token',
        {},
        {
          context: new HttpContext().set(SKIP_AUTH, true),
        },
      ),
    );

    const request = backend.expectOne(
      'https://api.example.test/api/auth/refresh-token',
    );
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({});
    await result;
  });

  it('sends requests anonymously when there is no session', async () => {
    setup();
    handler.token = null;
    const result = firstValueFrom(
      http.get('https://api.example.test/api/organizations'),
    );

    const request = backend.expectOne(
      'https://api.example.test/api/organizations',
    );
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({});
    await result;
  });

  it('passes requests through when no auth handler is provided', async () => {
    setup(false);
    const result = firstValueFrom(
      http.get('https://api.example.test/api/organizations'),
    );

    backend.expectOne('https://api.example.test/api/organizations').flush({});
    await result;
  });

  it('renews the token after a 401 and retries the request once', async () => {
    setup();
    const result = firstValueFrom(
      http.get('https://api.example.test/api/organizations'),
    );

    backend
      .expectOne('https://api.example.test/api/organizations')
      .flush(null, unauthorized);
    const retry = backend.expectOne(
      'https://api.example.test/api/organizations',
    );
    expect(retry.request.headers.get('Authorization')).toBe('Bearer token-2');
    retry.flush({ ok: true });

    await expect(result).resolves.toEqual({ ok: true });
    expect(handler.renewCalls).toEqual(['token-1']);
  });

  it('fails with the 401 when the session cannot be renewed', async () => {
    setup();
    handler.renewed = null;
    const result = firstValueFrom(
      http.get('https://api.example.test/api/organizations'),
    );

    backend
      .expectOne('https://api.example.test/api/organizations')
      .flush(null, unauthorized);

    await expect(result).rejects.toMatchObject({ status: 401 });
    backend.expectNone('https://api.example.test/api/organizations');
  });

  it('does not loop: a second 401 after renewal rejects the session', async () => {
    setup();
    const result = firstValueFrom(
      http.get('https://api.example.test/api/organizations'),
    );

    backend
      .expectOne('https://api.example.test/api/organizations')
      .flush(null, unauthorized);
    backend
      .expectOne('https://api.example.test/api/organizations')
      .flush(null, unauthorized);

    await expect(result).rejects.toBeInstanceOf(HttpErrorResponse);
    expect(handler.renewCalls).toHaveLength(1);
    expect(handler.rejected).toBe(1);
    backend.expectNone('https://api.example.test/api/organizations');
  });

  it('passes 403 through without renewing or ending the session', async () => {
    setup();
    const result = firstValueFrom(
      http.get('https://api.example.test/api/organizations/x'),
    );

    backend
      .expectOne('https://api.example.test/api/organizations/x')
      .flush(
        { errorCode: 'Organization.Forbidden' },
        { status: 403, statusText: 'Forbidden' },
      );

    await expect(result).rejects.toMatchObject({ status: 403 });
    expect(handler.renewCalls).toEqual([]);
    expect(handler.rejected).toBe(0);
  });

  describe('when the signed-in identity changes (user switch, sign-out)', () => {
    const url = 'https://api.example.test/api/organizations';

    it('does not send a request whose token renewal brought another user', async () => {
      setup();
      handler.switchUserOnAccessToken = true;

      await expect(firstValueFrom(http.get(url))).rejects.toBeInstanceOf(
        SessionChangedError,
      );
      backend.expectNone(url);
    });

    it("never retries user A's request with user B's token after a 401", async () => {
      setup();
      handler.switchUserOnRenewal = true;
      const result = firstValueFrom(http.post(url, { name: 'A' }));

      backend.expectOne(url).flush(null, unauthorized);

      await expect(result).rejects.toBeInstanceOf(SessionChangedError);
      backend.expectNone(url);
      expect(handler.rejected).toBe(0);
    });

    it('discards a response that arrives after the identity changed', async () => {
      setup();
      const result = firstValueFrom(http.get(url));
      const request = backend.expectOne(url);

      handler.generation++;
      request.flush({ data: 'for the previous user' });

      await expect(result).rejects.toBeInstanceOf(SessionChangedError);
    });

    it('reports an error that arrives after the identity changed as a session change', async () => {
      setup();
      const result = firstValueFrom(http.get(url));
      const request = backend.expectOne(url);

      handler.generation++;
      request.flush(null, unauthorized);

      await expect(result).rejects.toBeInstanceOf(SessionChangedError);
      expect(handler.renewCalls).toEqual([]);
      backend.expectNone(url);
    });
  });
});
