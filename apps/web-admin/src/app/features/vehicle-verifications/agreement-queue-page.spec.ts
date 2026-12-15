import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  provideAuthTesting,
  signInForTest,
} from '@freight-platform/auth/testing';
import {
  aPage,
  aPlatformAdmin,
  aVehicleAgreement,
} from '@freight-platform/models/testing';
import { PendingAgreement } from './agreement-review';
import {
  AGREEMENT_QUEUE_PAGE_STATE,
  AgreementQueuePage,
  parseQueuePage,
} from './agreement-queue-page';

const VEHICLE = '0193a8c0-0000-7000-8000-0000000000f1';
const queueUrl = '/api/platform/vehicle-verifications/operating-agreements';
const isQueue = (r: HttpRequest<unknown>) => r.url === queueUrl;

function anEntry(
  n: number,
  overrides = {},
  canReview: unknown = true,
): PendingAgreement {
  const id = `0193a8c0-0000-7000-8000-${String(n).padStart(12, '0')}`;
  return {
    vehicleId: VEHICLE,
    vehicleCode: `VH-00000000000${n}`,
    licensePlate: `51C1234${n}`,
    item: aVehicleAgreement({
      id,
      vehicleId: VEHICLE,
      agreementType: 'LEASE',
      ownerType: 'USER',
      operatorType: 'ORGANIZATION',
      startDate: '2026-03-01',
      endDate: null,
      status: 'PENDING_VERIFICATION',
      submittedAt: '2026-02-20T03:00:00+00:00',
      ...overrides,
    }),
    // As the API sends it; anything but a boolean is a contract error.
    ...(canReview === 'omit' ? {} : { canReview }),
  } as PendingAgreement;
}

@Component({ template: 'review' })
class ReviewStub {}

describe('AgreementQueuePage', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'agreement-verifications', component: AgreementQueuePage },
          {
            path: 'agreement-verifications/:vehicleId/:agreementId',
            component: ReviewStub,
          },
        ]),
        provideAuthTesting(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => backend.verify());

  const el = () => harness.routeNativeElement as HTMLElement;
  const squash = (value: string | null | undefined) =>
    (value ?? '').replace(/\s+/g, ' ').trim();
  const text = (selector: string) =>
    squash(el().querySelector(selector)?.textContent);
  const records = () =>
    Array.from(el().querySelectorAll<HTMLElement>('li.record'));
  const button = (name: string) =>
    Array.from(el().querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => squash(b.textContent) === name,
    );

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  }

  async function one(): Promise<TestRequest> {
    for (let tick = 0; tick < 50; tick++) {
      const [request, ...others] = backend.match(isQueue);
      if (request) {
        expect(others).toHaveLength(0);
        return request;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    throw new Error('The queue was not requested.');
  }

  async function open(url = '/agreement-verifications') {
    await signInForTest(aPlatformAdmin());
    await harness.navigateByUrl(url);
    await settle();
  }

  async function answer(
    items: readonly PendingAgreement[],
    page = 1,
    totalCount = items.length,
    pageSize = 20,
  ) {
    const request = await one();
    request.flush(aPage(items, page, pageSize, totalCount));
    await settle();
    return request;
  }

  function refuse(request: TestRequest, status: number, errorCode?: string) {
    request.flush(
      { status, errorCode, traceId: 'trace-9' },
      { status, statusText: 'Error' },
    );
  }

  it('loads the queue and shows what the API returns for each entry', async () => {
    await open();
    expect(text('fp-ui-loading-state')).toContain(
      'Loading the verification queue',
    );
    const request = await answer([
      anEntry(1),
      anEntry(2, {
        agreementType: 'AFFILIATION',
        ownerType: 'ORGANIZATION',
        operatorType: 'USER',
        endDate: '2027-02-28',
      }),
    ]);

    // The first page, at the API's own page size.
    expect(request.request.method).toBe('GET');
    expect(request.request.params.keys()).toEqual([]);
    expect(text('h1')).toBe('Agreement Verification');
    expect(text('.summary')).toBe('2 agreements waiting');
    expect(records()).toHaveLength(2);
    const [first, second] = records();
    expect(first.dataset['status']).toBe('PENDING_VERIFICATION');
    expect(squash(first.querySelector('fp-ui-status-tag')?.textContent)).toBe(
      'Pending verification',
    );
    expect(squash(first.querySelector('.agreement-type')?.textContent)).toBe(
      'Lease',
    );
    expect(squash(first.querySelector('.plate')?.textContent)).toBe('51C12341');
    expect(squash(first.querySelector('.vehicle-code')?.textContent)).toBe(
      'VH-000000000001',
    );
    const fields = (record: HTMLElement) =>
      Object.fromEntries(
        Array.from(record.querySelectorAll('.field')).map((f) => [
          squash(f.querySelector('dt')?.textContent),
          squash(f.querySelector('dd')?.textContent),
        ]),
      );
    expect(fields(first)).toMatchObject({
      Owner: 'Individual',
      Operator: 'Organization',
      Period: 'Mar 1, 2026 – Open-ended',
    });
    expect(fields(first)['Submitted']).toMatch(/Feb 20, 2026/);
    expect(fields(second)).toMatchObject({
      Owner: 'Organization',
      Operator: 'Individual',
      Period: 'Mar 1, 2026 – Feb 28, 2027',
    });
    // No technical ids on screen.
    expect(el().textContent).not.toContain(VEHICLE);
  });

  it('offers "Review" only where the API lets this reviewer review, saying why elsewhere', async () => {
    await open();
    const request = await answer([
      anEntry(1),
      anEntry(2, {}, false),
      anEntry(3, {}, 'omit'),
      anEntry(4, {}, 'true'),
    ]);
    expect(request.request.method).toBe('GET');
    const [mine, others, missing, invalid] = records();
    const link = (record: HTMLElement) =>
      record.querySelector<HTMLAnchorElement>('a.open');
    const note = (record: HTMLElement) =>
      squash(record.querySelector('[data-access-note]')?.textContent);

    expect(mine.dataset['reviewable']).toBe('true');
    expect(squash(link(mine)?.textContent)).toBe('Review');
    expect(link(mine)?.getAttribute('aria-label')).toBe(
      'Review the lease agreement of 51C12341',
    );
    expect(mine.querySelector('[data-access-note]')).toBeNull();

    expect(others.dataset['reviewable']).toBe('false');
    expect(squash(link(others)?.textContent)).toBe('View');
    expect(link(others)?.getAttribute('aria-label')).toBe(
      'View the lease agreement of 51C12342',
    );
    expect(note(others)).toContain('You cannot review this agreement');

    // A missing or non-boolean canReview is never permission.
    for (const record of [missing, invalid]) {
      expect(record.dataset['reviewable']).toBe('false');
      expect(squash(link(record)?.textContent)).toBe('View');
      expect(note(record)).toContain('could not be confirmed');
    }
    // Every entry still opens its own page, read again there.
    expect(link(others)?.getAttribute('href')).toBe(
      `/agreement-verifications/${VEHICLE}/${anEntry(2).item.id}`,
    );
  });

  it('opens the review of an entry, remembering the queue page', async () => {
    await open('/agreement-verifications?page=2');
    await answer([anEntry(1)], 2, 21);
    const link = el().querySelector<HTMLAnchorElement>('li.record a.open');
    expect(link?.getAttribute('aria-label')).toBe(
      'Review the lease agreement of 51C12341',
    );
    expect(link?.getAttribute('href')).toBe(
      `/agreement-verifications/${VEHICLE}/${anEntry(1).item.id}`,
    );

    link?.click();
    await settle();
    const router = TestBed.inject(Router);
    expect(router.url).toBe(
      `/agreement-verifications/${VEHICLE}/${anEntry(1).item.id}`,
    );
    expect(
      router.lastSuccessfulNavigation()?.extras.state?.[
        AGREEMENT_QUEUE_PAGE_STATE
      ],
    ).toBe(2);
  });

  it('says so when nothing is waiting', async () => {
    await open();
    await answer([]);
    expect(text('fp-ui-empty-state h2')).toBe('No agreements waiting');
    expect(el().querySelector('.summary')).toBeNull();
    expect(el().querySelector('.pager')).toBeNull();
  });

  describe('pagination', () => {
    it('pages through the queue via the URL, keeping the page while the next loads', async () => {
      await open();
      await answer([anEntry(1)], 1, 45);
      expect(text('.page-info')).toBe('Page 1 of 3');
      expect(button('Previous')?.getAttribute('aria-disabled')).toBe('true');

      button('Next')?.click();
      await settle();
      expect(TestBed.inject(Router).url).toBe(
        '/agreement-verifications?page=2',
      );
      const second = await one();
      expect(second.request.params.get('page')).toBe('2');
      // Busy: the previous page stays, and the pager ignores clicks.
      expect(el().querySelector('.results')?.getAttribute('aria-busy')).toBe(
        'true',
      );
      expect(records()).toHaveLength(1);
      button('Next')?.click();
      await settle();
      expect(backend.match(isQueue)).toHaveLength(0);

      second.flush(aPage([anEntry(2)], 2, 20, 45));
      await settle();
      expect(el().querySelector('.results')?.getAttribute('aria-busy')).toBe(
        null,
      );
      expect(text('.page-info')).toBe('Page 2 of 3');
      expect(squash(records()[0].querySelector('.plate')?.textContent)).toBe(
        '51C12342',
      );

      button('Previous')?.click();
      await settle();
      expect(TestBed.inject(Router).url).toBe('/agreement-verifications');
      const back = await answer([anEntry(1)], 1, 45);
      expect(back.request.params.has('page')).toBe(false);
      expect(text('.page-info')).toBe('Page 1 of 3');
    });

    it('offers the first page when the queue shrank below the page asked for', async () => {
      await open('/agreement-verifications?page=4');
      await answer([], 4, 21);
      expect(text('fp-ui-empty-state h2')).toBe('This page is empty');
      button('Go to the first page')?.click();
      await settle();
      expect(TestBed.inject(Router).url).toBe('/agreement-verifications');
      await answer([anEntry(1)], 1, 21);
      expect(records()).toHaveLength(1);
    });

    it.each([
      ['0', 1],
      ['-2', 1],
      ['abc', 1],
      ['2.5', 1],
      ['100001', 1],
      ['3', 3],
      [null, 1],
    ])('reads ?page=%s as page %i', (value, page) => {
      expect(parseQueuePage(value)).toBe(page);
    });
  });

  describe('errors', () => {
    it('explains a failure and reads again only when asked', async () => {
      await open();
      refuse(await one(), 503);
      await settle();

      expect(text('fp-ui-error-state h2')).toBe(
        'The queue could not be loaded',
      );
      expect(text('fp-ui-error-state')).toContain(
        'The server ran into a problem.',
      );
      expect(text('.trace')).toBe('Reference: trace-9');
      expect(backend.match(isQueue)).toHaveLength(0);

      button('Try again')?.click();
      await settle();
      await answer([anEntry(1)]);
      expect(el().querySelector('fp-ui-error-state')).toBeNull();
      expect(records()).toHaveLength(1);
    });

    it('a network failure may be retried', async () => {
      await open();
      (await one()).error(new ProgressEvent('error'));
      await settle();
      expect(button('Try again')).toBeDefined();
      button('Try again')?.click();
      await settle();
      await answer([]);
    });

    it('a 403 is explained without a retry', async () => {
      await open();
      refuse(await one(), 403);
      await settle();
      expect(text('fp-ui-error-state')).toContain('PLATFORM_ADMIN');
      expect(button('Try again')).toBeUndefined();
    });

    it('never shows the server’s technical text', async () => {
      await open();
      (await one()).flush(
        { status: 500, detail: 'NullReferenceException at Handler.cs:12' },
        { status: 500, statusText: 'Error' },
      );
      await settle();
      expect(el().textContent).not.toContain('NullReferenceException');
    });
  });

  describe('accessibility and layout', () => {
    it('labels the list, the pager and the icons', async () => {
      await open();
      await answer([anEntry(1), anEntry(2)], 1, 45);
      expect(el().querySelector('ol.records')?.getAttribute('aria-label')).toBe(
        'Agreements pending verification',
      );
      expect(el().querySelector('nav.pager')?.getAttribute('aria-label')).toBe(
        'Queue pages',
      );
      expect(el().querySelector('.summary')?.getAttribute('aria-live')).toBe(
        'polite',
      );
      for (const icon of Array.from(el().querySelectorAll('i.pi'))) {
        expect(icon.getAttribute('aria-hidden')).toBe('true');
      }
      // Each review link names its agreement, not just "Review".
      const labels = Array.from(el().querySelectorAll('a.open')).map((a) =>
        a.getAttribute('aria-label'),
      );
      expect(new Set(labels).size).toBe(2);
    });
  });
});
