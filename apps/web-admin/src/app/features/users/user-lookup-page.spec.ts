import { formatDate } from '@angular/common';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  provideAuthTesting,
  signInForTest,
} from '@freight-platform/auth/testing';
import { UserAccount } from '@freight-platform/models';
import { aPlatformAdmin, aUser } from '@freight-platform/models/testing';
import { USER_ID_FORMAT_MESSAGE, UserLookupPage } from './user-lookup-page';

const TARGET_ID = '0193a8c0-0000-7000-8000-0000000000c1';
const OTHER_ID = '0193a8c0-0000-7000-8000-0000000000c2';
const userUrl = (id: string) => `/api/identity/users/${id}`;

/** A `UserDto` as `GET /api/identity/users/{userId}` returns it. */
function aLookedUpUser(overrides: Partial<UserAccount> = {}): UserAccount {
  return aUser({
    id: TARGET_ID,
    email: 'carrier@example.test',
    emailVerified: true,
    phoneNumber: '+84901234567',
    phoneVerified: false,
    fullName: 'Tran Thi B',
    ...overrides,
  });
}

/** ProblemDetails as the API's `ResultHttpMapper` writes it. */
function problem(
  status: number,
  errorCode: string | null,
  traceId = 'trace-1',
) {
  return {
    type: 'https://tools.ietf.org/html/rfc9110',
    title: 'Problem',
    status,
    detail: 'Server-side detail that must not be shown.',
    ...(errorCode ? { errorCode } : {}),
    traceId,
  };
}

describe('UserLookupPage', () => {
  let fixture: ComponentFixture<UserLookupPage>;
  let backend: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideAuthTesting()],
    });
    backend = TestBed.inject(HttpTestingController);
    await signInForTest(aPlatformAdmin());
    fixture = TestBed.createComponent(UserLookupPage);
    await fixture.whenStable();
  });

  afterEach(() => backend.verify());

  const el = () => fixture.nativeElement as HTMLElement;
  const text = (selector: string) =>
    el().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
  function required<T extends Element>(selector: string): T {
    const found = el().querySelector<T>(selector);
    if (!found) {
      throw new Error(`Nothing matches ${selector}.`);
    }
    return found;
  }
  const input = () => required<HTMLInputElement>('#fpa-user-id');
  /** The user details as term → value. */
  const detailsOf = (): Record<string, string | undefined> =>
    Object.fromEntries(
      Array.from(el().querySelectorAll('dl.details dt')).map((dt) => [
        dt.textContent?.trim() ?? '',
        dt.nextElementSibling?.textContent?.replace(/\s+/g, ' ').trim(),
      ]),
    );

  async function search(value: string) {
    input().value = value;
    input().dispatchEvent(new Event('input'));
    required<HTMLButtonElement>('button[type="submit"]').click();
    await settle();
  }

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      await fixture.whenStable();
    }
  }

  /** Waits for the lookup request (the auth interceptor sends it asynchronously). */
  async function lookupRequest(id: string): Promise<TestRequest> {
    for (let tick = 0; tick < 50; tick++) {
      const [request] = backend.match(userUrl(id));
      if (request) {
        return request;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    throw new Error(`No lookup request for ${id} was sent.`);
  }

  async function answer(
    id: string,
    body: object | null,
    options?: {
      status: number;
      statusText: string;
      headers?: Record<string, string>;
    },
  ) {
    const request = await lookupRequest(id);
    expect(request.request.method).toBe('GET');
    expect(request.request.headers.get('Authorization')).toMatch(/^Bearer /);
    request.flush(body, options);
    await settle();
  }

  it('shows the returned UserDto fields read-only', async () => {
    await search(TARGET_ID);
    expect(text('fp-ui-loading-state')).toContain('Looking up the user');

    await answer(TARGET_ID, aLookedUpUser());

    expect(text('#fpa-user-name')).toBe('Tran Thi B');
    expect(text('fp-ui-status-tag')).toBe('Active');
    const details = detailsOf();
    expect(details['User ID']).toBe(TARGET_ID);
    expect(details['E-mail']).toBe('carrier@example.test (verified)');
    expect(details['Phone number']).toBe('+84901234567 (not verified)');
    expect(details['Avatar URL']).toBe('None');
    expect(details['Platform roles']).toBe('None');
    // Same format as DatePipe 'medium' (en-US), which the page avoids for bundle size.
    expect(details['Created']).toBe(
      formatDate(aLookedUpUser().createdAt, 'medium', 'en-US').replace(
        /\s+/g,
        ' ',
      ),
    );
    expect(details['Last sign-in']).toBe(
      formatDate(aLookedUpUser().lastLoginAt ?? '', 'medium', 'en-US').replace(
        /\s+/g,
        ' ',
      ),
    );
    expect(el().querySelector('fp-ui-loading-state')).toBeNull();
    // Read-only: nothing on the page can change the account.
    expect(el().querySelectorAll('button').length).toBe(1);
    expect(el().querySelector('img')).toBeNull();
  });

  it('shows platform roles and permissions, and "None" for absent values', async () => {
    await search(TARGET_ID);
    await answer(
      TARGET_ID,
      aLookedUpUser({
        email: null,
        phoneNumber: null,
        lastLoginAt: null,
        status: 'Suspended',
        roles: ['PLATFORM_ADMIN'],
        permissions: ['IDENTITY.USER.READ'],
      }),
    );

    const chips = Array.from(el().querySelectorAll('code.chip')).map(
      (chip) => chip.textContent,
    );
    expect(chips).toEqual(['PLATFORM_ADMIN', 'IDENTITY.USER.READ']);
    expect(text('fp-ui-status-tag')).toBe('Suspended');
    const details = detailsOf();
    expect(details['E-mail']).toBe('None');
    expect(details['Phone number']).toBe('None');
    expect(details['Last sign-in']).toBe('Never');
  });

  it.each(['', '   ', 'not-a-guid', '12345', `${TARGET_ID}x`])(
    'does not send a request for the invalid ID %j',
    async (value) => {
      await search(value);

      expect(text('fp-ui-field-error')).toBe(USER_ID_FORMAT_MESSAGE);
      expect(input().getAttribute('aria-invalid')).toBe('true');
      expect(input().getAttribute('aria-describedby')).toBe(
        'fpa-user-id-error',
      );
      backend.expectNone(() => true);
    },
  );

  it('does not flag the field before the first search', () => {
    expect(el().querySelector('fp-ui-field-error small')).toBeNull();
    expect(input().getAttribute('aria-invalid')).toBe('false');
  });

  it('shows "User not found" on 404 User.NotFound', async () => {
    await search(TARGET_ID);
    await answer(TARGET_ID, problem(404, 'User.NotFound'), {
      status: 404,
      statusText: 'Not Found',
    });

    expect(text('fp-ui-empty-state')).toContain('User not found');
    expect(el().querySelector('article.user')).toBeNull();
    expect(el().textContent).not.toContain('Server-side detail');
  });

  it('shows "Permission denied" without a retry on 403', async () => {
    await search(TARGET_ID);
    await answer(TARGET_ID, problem(403, null), {
      status: 403,
      statusText: 'Forbidden',
    });

    expect(text('fp-ui-error-state')).toContain('Permission denied');
    expect(text('fp-ui-error-state')).toContain('IDENTITY.USER.READ');
    expect(el().querySelector('fp-ui-error-state button')).toBeNull();
  });

  it('uses Retry-After on 429 and retries the same ID', async () => {
    await search(TARGET_ID);
    await answer(TARGET_ID, null, {
      status: 429,
      statusText: 'Too Many Requests',
      headers: { 'Retry-After': '30' },
    });

    expect(text('fp-ui-error-state')).toContain('Too many requests');
    expect(text('fp-ui-error-state')).toContain('Try again in 30 seconds.');

    required<HTMLButtonElement>('fp-ui-error-state button').click();
    await settle();
    await answer(TARGET_ID, aLookedUpUser());

    expect(text('#fpa-user-name')).toBe('Tran Thi B');
    expect(el().querySelector('fp-ui-error-state')).toBeNull();
  });

  it('offers a retry with the trace id after a 5xx', async () => {
    await search(TARGET_ID);
    await answer(TARGET_ID, problem(500, null, 'trace-500'), {
      status: 500,
      statusText: 'Internal Server Error',
    });

    expect(text('fp-ui-error-state')).toContain('The lookup failed');
    expect(text('.trace')).toBe('Reference: trace-500');

    required<HTMLButtonElement>('fp-ui-error-state button').click();
    await settle();
    await answer(TARGET_ID, aLookedUpUser());

    expect(text('#fpa-user-name')).toBe('Tran Thi B');
  });

  it('offers a retry after a network failure', async () => {
    await search(TARGET_ID);
    const request = await lookupRequest(TARGET_ID);
    request.error(new ProgressEvent('error'));
    await settle();

    expect(text('fp-ui-error-state')).toContain('The lookup failed');
    expect(el().querySelector('.trace')).toBeNull();

    required<HTMLButtonElement>('fp-ui-error-state button').click();
    await settle();
    await answer(TARGET_ID, aLookedUpUser());
    expect(text('#fpa-user-name')).toBe('Tran Thi B');
  });

  it('clears the previous user as soon as a different lookup begins', async () => {
    await search(TARGET_ID);
    await answer(TARGET_ID, aLookedUpUser());
    expect(text('#fpa-user-name')).toBe('Tran Thi B');

    await search(OTHER_ID);

    expect(el().querySelector('article.user')).toBeNull();
    expect(el().textContent).not.toContain('Tran Thi B');
    await answer(
      OTHER_ID,
      aLookedUpUser({ id: OTHER_ID, fullName: 'Le Van C' }),
    );
    expect(text('#fpa-user-name')).toBe('Le Van C');
  });

  it('cancels an older lookup when a new search starts, so it cannot overwrite the result', async () => {
    await search(TARGET_ID);
    const first = await lookupRequest(TARGET_ID);

    await search(OTHER_ID);
    expect(first.cancelled).toBe(true);

    await answer(
      OTHER_ID,
      aLookedUpUser({ id: OTHER_ID, fullName: 'Le Van C' }),
    );
    expect(text('#fpa-user-name')).toBe('Le Van C');
  });

  it('drops an in-flight lookup and its result when the signed-in user changes', async () => {
    await search(TARGET_ID);
    const pending = await lookupRequest(TARGET_ID);

    await signInForTest(
      aPlatformAdmin({
        id: '0193a8c0-0000-7000-8000-0000000000a9',
        fullName: 'Second Operator',
      }),
    );
    await settle();

    expect(pending.cancelled).toBe(true);
    expect(el().querySelector('fp-ui-loading-state')).toBeNull();
    expect(el().querySelector('article.user')).toBeNull();
    expect(input().value).toBe('');
  });

  it('forgets a shown result when the signed-in user changes', async () => {
    await search(TARGET_ID);
    await answer(TARGET_ID, aLookedUpUser());

    await signInForTest(
      aPlatformAdmin({
        id: '0193a8c0-0000-7000-8000-0000000000a9',
        fullName: 'Second Operator',
      }),
    );
    await settle();

    expect(el().querySelector('article.user')).toBeNull();
    expect(el().textContent).not.toContain('Tran Thi B');
  });

  it('keeps the result when the same user only renews the session', async () => {
    await search(TARGET_ID);
    await answer(TARGET_ID, aLookedUpUser());

    await signInForTest(aPlatformAdmin());
    await settle();

    expect(text('#fpa-user-name')).toBe('Tran Thi B');
  });
});
