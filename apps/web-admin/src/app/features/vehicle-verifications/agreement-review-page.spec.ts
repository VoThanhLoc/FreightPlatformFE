import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthSession } from '@freight-platform/auth';
import {
  provideAuthTesting,
  respondTo,
  respondToLogout,
  signInForTest,
} from '@freight-platform/auth/testing';
import { VehicleAgreement } from '@freight-platform/models';
import { ConfirmDialog } from '@freight-platform/ui';
import {
  aPlatformAdmin,
  aVehicleAgreement,
  someTokens,
} from '@freight-platform/models/testing';
import {
  agreementReviewAccess,
  PendingAgreement,
  rejectionReasonError,
  reviewOutcome,
} from './agreement-review';
import { AgreementReviewPage } from './agreement-review-page';

const VEHICLE = '0193a8c0-0000-7000-8000-0000000000f1';
const AGREEMENT = '0193a8c0-0000-7000-8000-0000000000e1';
const OTHER = '0193a8c0-0000-7000-8000-0000000000e2';
const OWNER = '0193a8c0-0000-7000-8000-0000000000a1';
const OPERATOR_ORG = '0193a8c0-0000-7000-8000-0000000000c1';
const DOC = '0193a8c0-0000-7000-8000-0000000000d1';
const ADMIN = aPlatformAdmin();

const pending = aVehicleAgreement({
  id: AGREEMENT,
  vehicleId: VEHICLE,
  agreementType: 'LEASE',
  exclusiveRights: true,
  ownerType: 'USER',
  ownerUserId: OWNER,
  operatorType: 'ORGANIZATION',
  operatorOrganizationId: OPERATOR_ORG,
  startDate: '2026-03-01',
  endDate: '2027-02-28',
  status: 'PENDING_VERIFICATION',
  agreementDocumentId: DOC,
  submittedAt: '2026-02-20T03:00:00+00:00',
});
const entry: PendingAgreement = {
  vehicleId: VEHICLE,
  vehicleCode: 'VH-00000000000A',
  licensePlate: '51C12345',
  item: pending,
  canReview: true,
};
const otherEntry: PendingAgreement = {
  ...entry,
  item: { ...pending, id: OTHER },
};
const verified: VehicleAgreement = {
  ...pending,
  status: 'ACTIVE',
  verifiedAt: '2026-12-15T08:00:00+00:00',
  verifiedByUserId: ADMIN.id,
};
const rejected: VehicleAgreement = {
  ...pending,
  status: 'REJECTED',
  verifiedAt: '2026-12-15T08:00:00+00:00',
  verifiedByUserId: ADMIN.id,
  rejectionReason: 'Missing the signed agreement',
};

const queueUrl = '/api/platform/vehicle-verifications/operating-agreements';
const detailUrl = (agreement = AGREEMENT) =>
  `/api/platform/vehicle-verifications/vehicles/${VEHICLE}/operating-agreements/${agreement}`;
const reviewUrl = (action: 'verify' | 'reject', agreement = AGREEMENT) =>
  `${detailUrl(agreement)}/${action}`;
/** The queue: this page never reads it (no scan of its pages). */
const isQueue = (r: HttpRequest<unknown>) => r.url.startsWith(queueUrl);
const isDetail =
  (agreement = AGREEMENT) =>
  (r: HttpRequest<unknown>) =>
    r.method === 'GET' && r.url === detailUrl(agreement);
const isReview =
  (action: 'verify' | 'reject', agreement = AGREEMENT) =>
  (r: HttpRequest<unknown>) =>
    r.url === reviewUrl(action, agreement);

describe('AgreementReviewPage', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'agreement-verifications', children: [] },
          {
            path: 'agreement-verifications/:vehicleId/:agreementId',
            component: AgreementReviewPage,
          },
          { path: 'login', children: [] },
        ]),
        provideAuthTesting(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  // Nothing is ever sent unasked, and never twice; the queue is never read.
  afterEach(() => {
    expect(queueReads).toBe(0);
    backend.verify();
  });
  let queueReads = 0;
  beforeEach(() => (queueReads = 0));

  const el = () => harness.routeNativeElement as HTMLElement;
  const squash = (value: string | null | undefined) =>
    (value ?? '').replace(/\s+/g, ' ').trim();
  const text = (selector: string) =>
    squash(el().querySelector(selector)?.textContent);
  const section = (id: string) =>
    Object.fromEntries(
      Array.from(
        el().querySelectorAll(`section[data-section="${id}"] .field`),
      ).map((field) => [
        squash(field.querySelector('dt')?.textContent),
        squash(field.querySelector('dd')?.textContent),
      ]),
    );
  const pageButton = (name: string) =>
    Array.from(el().querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => squash(b.textContent) === name,
    );
  const dialog = () =>
    document.querySelector<HTMLElement>('[role="alertdialog"]');
  const dialogButton = (name: string) =>
    Array.from(
      dialog()?.querySelectorAll<HTMLButtonElement>('button') ?? [],
    ).find((b) => squash(b.textContent) === name);
  const reasonField = () =>
    document.querySelector<HTMLTextAreaElement>('#fpa-rejection-reason');
  const notice = () => el().querySelector<HTMLElement>('[data-notice]');
  const statusTag = () => text('.summary fp-ui-status-tag');

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  }

  /** The one pending request (the auth interceptor sends it asynchronously). */
  async function one(
    matches: (r: HttpRequest<unknown>) => boolean,
    what: string,
  ): Promise<TestRequest> {
    for (let tick = 0; tick < 50; tick++) {
      const [request, ...others] = backend.match(matches);
      if (request) {
        expect(others).toHaveLength(0);
        return request;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    throw new Error(`${what} was not requested.`);
  }

  /** Answers the one read of the agreement (review detail). */
  async function answerDetail(
    body: PendingAgreement = entry,
    agreement = AGREEMENT,
  ) {
    queueReads += backend.match(isQueue).length;
    const request = await one(isDetail(agreement), 'The agreement');
    request.flush(body);
    await settle();
    return request;
  }
  const withItem = (item: Partial<VehicleAgreement>): PendingAgreement => ({
    ...entry,
    item: { ...pending, ...item },
  });

  function refuse(request: TestRequest, status: number, errorCode?: string) {
    request.flush(
      { status, errorCode, traceId: 'trace-3' },
      { status, statusText: 'Error' },
    );
  }

  async function open(agreement = AGREEMENT) {
    await signInForTest(ADMIN);
    await harness.navigateByUrl(
      `/agreement-verifications/${VEHICLE}/${agreement}`,
    );
    await settle();
  }

  /** Opens the review of the pending agreement. */
  async function openPending() {
    await open();
    await answerDetail();
  }

  async function typeReason(value: string) {
    const field = reasonField();
    if (!field) {
      throw new Error('No reason field.');
    }
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await settle();
  }

  /** Opens the dialog of an action and confirms it; returns the request sent. */
  async function confirm(
    action: 'verify' | 'reject' = 'verify',
    reason = 'Missing the signed agreement',
  ) {
    pageButton(action === 'verify' ? 'Verify' : 'Reject')?.click();
    await settle();
    if (action === 'reject') {
      await typeReason(reason);
    }
    dialogButton(
      action === 'verify' ? 'Verify agreement' : 'Reject agreement',
    )?.click();
    await settle();
    return one(isReview(action), `The ${action}`);
  }

  describe('reading the agreement', () => {
    it('reads the review detail once and shows what it returns', async () => {
      await open();
      expect(text('fp-ui-loading-state')).toContain('Loading the agreement');
      const request = await answerDetail();

      expect(request.request.params.keys()).toEqual([]);
      expect(text('h1')).toBe('Lease agreement · 51C12345');
      expect(statusTag()).toBe('Pending verification');
      expect(section('vehicle')).toEqual({
        'Licence plate': '51C12345',
        'Vehicle code': 'VH-00000000000A',
      });
      expect(section('terms')).toMatchObject({
        'Agreement type': 'Lease',
        'Exclusive rights': 'Yes',
        'Start date': 'Mar 1, 2026',
        'End date': 'Feb 28, 2027',
        'Agreement document': DOC,
      });
      expect(section('owner')).toEqual({
        Type: 'Individual',
        'User ID': OWNER,
      });
      expect(section('operator')).toEqual({
        Type: 'Organization',
        'Organization ID': OPERATOR_ORG,
      });
      expect(section('submission')['Submitted']).toMatch(/2026/);
      // Neither the vehicle's nor the agreement's own id is shown.
      expect(el().textContent).not.toContain(VEHICLE);
      expect(el().textContent).not.toContain(AGREEMENT);
      expect(el().querySelector('.not-pending')).toBeNull();
      expect(pageButton('Verify')).toBeDefined();
      expect(pageButton('Reject')).toBeDefined();
    });

    it.each([
      ['ACTIVE', 'Active'],
      ['REJECTED', 'Rejected'],
      ['TERMINATED', 'Terminated'],
      ['EXPIRED', 'Expired'],
    ] as const)(
      'shows a %s agreement as it is, without verify or reject',
      async (status, label) => {
        await open();
        await answerDetail(
          withItem({
            status,
            verifiedAt: '2026-12-01T08:00:00+00:00',
            verifiedByUserId: OWNER,
            rejectionReason: status === 'REJECTED' ? 'No papers' : null,
          }),
        );
        expect(statusTag()).toBe(label);
        expect(text('.not-pending')).toBe('Not waiting for verification.');
        expect(pageButton('Verify')).toBeUndefined();
        expect(pageButton('Reject')).toBeUndefined();
      },
    );

    it.each(['Agreement.NotFound', 'Vehicle.NotFound'])(
      'a 404 %s is "Agreement not found", never anything reviewed',
      async (code) => {
        await open();
        refuse(await one(isDetail(), 'The agreement'), 404, code);
        await settle();
        expect(text('fp-ui-empty-state h2')).toBe('Agreement not found');
        expect(el().querySelector('fp-ui-status-tag')).toBeNull();
        expect(pageButton('Verify')).toBeUndefined();
      },
    );

    it('reads again only on retry after a failure', async () => {
      await open();
      refuse(await one(isDetail(), 'The agreement'), 503);
      await settle();

      expect(text('fp-ui-error-state h2')).toBe(
        'The agreement could not be loaded',
      );
      expect(text('fp-ui-error-state')).toContain(
        'The server ran into a problem.',
      );
      expect(backend.match(() => true)).toHaveLength(0);
      pageButton('Try again')?.click();
      await settle();
      await answerDetail();
      expect(statusTag()).toBe('Pending verification');
    });

    it('explains a 403 (no longer an administrator) without a retry', async () => {
      await open();
      refuse(await one(isDetail(), 'The agreement'), 403);
      await settle();
      expect(text('fp-ui-error-state')).toContain('PLATFORM_ADMIN');
      expect(pageButton('Try again')).toBeUndefined();
    });

    it('asks nothing about ids that cannot be an agreement', async () => {
      await signInForTest(ADMIN);
      await harness.navigateByUrl('/agreement-verifications/x/y');
      await settle();
      expect(text('fp-ui-empty-state h2')).toBe('Agreement not found');
    });

    it('links back to the queue page it was opened from', async () => {
      await signInForTest(ADMIN);
      await harness.navigateByUrl('/agreement-verifications');
      await TestBed.inject(Router).navigate(
        ['/agreement-verifications', VEHICLE, AGREEMENT],
        { state: { agreementQueuePage: 3 } },
      );
      await settle();
      await answerDetail();
      expect(el().querySelector('a.back')?.getAttribute('href')).toBe(
        '/agreement-verifications?page=3',
      );
    });
  });

  describe('who may review (canReview)', () => {
    const accessNote = () =>
      el().querySelector<HTMLElement>('[data-access-note]');
    /** The review detail as the API may send it, `canReview` included. */
    const withCanReview = (
      canReview: unknown,
      item: Partial<VehicleAgreement> = {},
    ): PendingAgreement => {
      const body: Record<string, unknown> = {
        ...entry,
        item: { ...pending, ...item },
        canReview,
      };
      if (canReview === 'omit') {
        delete body['canReview'];
      }
      return body as unknown as PendingAgreement;
    };

    it('pending and canReview true: Verify and Reject, and no note', async () => {
      await open();
      await answerDetail(withCanReview(true));
      expect(pageButton('Verify')).toBeDefined();
      expect(pageButton('Reject')).toBeDefined();
      expect(accessNote()).toBeNull();
    });

    it('pending and canReview false: no action, says why, and nothing can be sent', async () => {
      await open();
      await answerDetail(withCanReview(false));
      expect(statusTag()).toBe('Pending verification');
      expect(pageButton('Verify')).toBeUndefined();
      expect(pageButton('Reject')).toBeUndefined();
      expect(accessNote()?.dataset['access']).toBe('not-allowed');
      expect(squash(accessNote()?.textContent)).toBe(
        'You cannot review this agreement: you created it, or you (or an organization you belong to) are a party to it. Another administrator must review it.',
      );
      // Even asked for directly, nothing is offered nor sent.
      const page = harness.fixture.debugElement.query(
        By.directive(AgreementReviewPage),
      ).componentInstance as unknown as {
        ask(action: 'verify' | 'reject'): void;
        confirm(): void;
      };
      page.ask('verify');
      page.confirm();
      await settle();
      expect(dialog()).toBeNull();
      expect(backend.match(() => true)).toHaveLength(0);
    });

    it.each([
      ['missing', 'omit'],
      ['null', null],
      ['the string "true"', 'true'],
      ['1', 1],
    ])(
      'pending and canReview %s: a contract error, never permission',
      async (_name, value) => {
        await open();
        await answerDetail(withCanReview(value));
        expect(pageButton('Verify')).toBeUndefined();
        expect(pageButton('Reject')).toBeUndefined();
        expect(accessNote()?.dataset['access']).toBe('unconfirmed');
        expect(squash(accessNote()?.textContent)).toContain(
          'could not be confirmed',
        );
      },
    );

    it.each(['ACTIVE', 'REJECTED', 'TERMINATED', 'EXPIRED', 'DRAFT'] as const)(
      '%s with canReview true: its status, and no action',
      async (status) => {
        await open();
        await answerDetail(withCanReview(true, { status }));
        expect(text('.not-pending')).toBe('Not waiting for verification.');
        expect(accessNote()).toBeNull();
        expect(pageButton('Verify')).toBeUndefined();
        expect(pageButton('Reject')).toBeUndefined();
      },
    );

    it('a lost reply read again as still pending but not reviewable: no retry offered', async () => {
      await openPending();
      (await confirm()).error(new ProgressEvent('error'));
      await settle();
      await answerDetail(withCanReview(false));
      expect(notice()?.dataset['notice']).toBe('still-pending');
      expect(accessNote()?.dataset['access']).toBe('not-allowed');
      expect(pageButton('Verify')).toBeUndefined();
      expect(backend.match(() => true)).toHaveLength(0);
    });

    it('canReview never changes how an outcome is read: ACTIVE by this admin is verified', async () => {
      await openPending();
      (await confirm()).error(new ProgressEvent('error'));
      await settle();
      await answerDetail(withCanReview(false, verified));
      expect(notice()?.dataset['notice']).toBe('verified');
      expect(backend.match(() => true)).toHaveLength(0);
    });

    it('canReview true never turns another admin’s decision into a success', async () => {
      await openPending();
      refuse(await confirm('reject'), 503);
      await settle();
      await answerDetail(
        withCanReview(true, {
          status: 'REJECTED',
          verifiedAt: '2026-12-15T08:00:00+00:00',
          verifiedByUserId: OWNER,
        }),
      );
      expect(notice()?.dataset['notice']).toBe('other-status');
      expect(backend.match(() => true)).toHaveLength(0);
    });
  });

  describe('verify', () => {
    it('asks first; cancelling sends nothing', async () => {
      await openPending();
      pageButton('Verify')?.click();
      await settle();

      expect(squash(dialog()?.textContent)).toContain('Verify this agreement?');
      expect(squash(dialog()?.textContent)).toContain(
        'the lease agreement of 51C12345 (Mar 1, 2026 – Feb 28, 2027)',
      );
      dialogButton('Cancel')?.click();
      await settle();
      expect(dialog()).toBeNull();
      expect(backend.match(isReview('verify'))).toHaveLength(0);
    });

    it('sends one request, however often confirmed, and shows the API’s answer', async () => {
      await openPending();
      const request = await confirm();

      expect(request.request.method).toBe('POST');
      expect(request.request.body).toBeNull();
      // Busy: confirming again, or rejecting meanwhile, sends nothing.
      expect(dialogButton('Verify agreement')?.disabled).toBe(true);
      dialogButton('Verify agreement')?.click();
      pageButton('Reject')?.click();
      await settle();
      expect(backend.match(isReview('verify'))).toHaveLength(0);
      expect(backend.match(isReview('reject'))).toHaveLength(0);
      // Nothing is assumed before the answer.
      expect(statusTag()).toBe('Pending verification');

      request.flush(verified);
      await settle();
      expect(dialog()).toBeNull();
      expect(notice()?.dataset['notice']).toBe('verified');
      expect(squash(notice()?.textContent)).toBe(
        'Agreement verified. The API now reports it as Active.',
      );
      expect(statusTag()).toBe('Active');
      expect(section('review')['Verified']).toMatch(/2026/);
      expect(pageButton('Verify')).toBeUndefined();
      expect(pageButton('Reject')).toBeUndefined();
      // The answer is the state: nothing is read or sent again.
      expect(backend.match(() => true)).toHaveLength(0);
    });
    it('ignores a confirmation that reaches the page while one is in flight', async () => {
      await openPending();
      const request = await confirm();
      // A keyboard or assistive-technology activation that bypasses the
      // disabled button: the page itself still sends nothing more.
      for (const dialogs of harness.fixture.debugElement.queryAll(
        By.directive(ConfirmDialog),
      )) {
        (dialogs.componentInstance as ConfirmDialog).confirmed.emit();
      }
      await settle();
      expect(backend.match(isReview('verify'))).toHaveLength(0);
      expect(backend.match(isReview('reject'))).toHaveLength(0);
      request.flush(verified);
      await settle();
    });
  });

  describe('reject', () => {
    it('requires a reason within the API’s limit, before sending anything', async () => {
      await openPending();
      pageButton('Reject')?.click();
      await settle();

      expect(reasonField()?.getAttribute('maxlength')).toBe('500');
      expect(reasonField()?.getAttribute('aria-required')).toBe('true');
      dialogButton('Reject agreement')?.click();
      await settle();
      expect(
        text('fp-ui-field-error') ||
          squash(dialog()?.querySelector('fp-ui-field-error')?.textContent),
      ).toBe('Enter a reason of at most 500 characters.');
      expect(reasonField()?.getAttribute('aria-invalid')).toBe('true');

      await typeReason('    ');
      dialogButton('Reject agreement')?.click();
      await settle();
      expect(backend.match(isReview('reject'))).toHaveLength(0);
      expect(squash(dialog()?.querySelector('.hint')?.textContent)).toBe(
        '4/500 characters.',
      );

      await typeReason('Missing papers');
      expect(reasonField()?.getAttribute('aria-invalid')).toBe('false');
      expect(
        dialog()?.querySelector('fp-ui-field-error .p-message'),
      ).toBeNull();
      dialogButton('Cancel')?.click();
      await settle();
    });

    it('cancelling sends nothing and keeps the reason for the next try', async () => {
      await openPending();
      pageButton('Reject')?.click();
      await settle();
      await typeReason('Missing papers');
      dialogButton('Cancel')?.click();
      await settle();
      expect(backend.match(isReview('reject'))).toHaveLength(0);

      pageButton('Reject')?.click();
      await settle();
      expect(reasonField()?.value).toBe('Missing papers');
      dialogButton('Cancel')?.click();
      await settle();
    });

    it('sends the trimmed reason once and shows the API’s answer', async () => {
      await openPending();
      const request = await confirm(
        'reject',
        '  Missing the signed agreement ',
      );

      expect(request.request.body).toEqual({
        reason: 'Missing the signed agreement',
      });
      expect(reasonField()?.readOnly).toBe(true);
      dialogButton('Reject agreement')?.click();
      await settle();
      expect(backend.match(isReview('reject'))).toHaveLength(0);

      request.flush(rejected);
      await settle();
      expect(notice()?.dataset['notice']).toBe('rejected');
      expect(statusTag()).toBe('Rejected');
      expect(section('review')).toMatchObject({
        Reason: 'Missing the signed agreement',
      });
      expect(section('review')['Rejected']).toMatch(/2026/);
      expect(pageButton('Reject')).toBeUndefined();
    });

    it.each([
      ['a 400 naming the reason', 400, undefined, { Reason: ['too long'] }],
      [
        'Verification.ReasonRequired',
        400,
        'Verification.ReasonRequired',
        undefined,
      ],
      ['Agreement.ReasonInvalid', 422, 'Agreement.ReasonInvalid', undefined],
    ])(
      'keeps the dialog open on %s, with the error on the field',
      async (_name, status, errorCode, errors) => {
        await openPending();
        (await confirm('reject')).flush(
          { status, errorCode, errors, traceId: 't' },
          { status, statusText: 'Error' },
        );
        await settle();

        expect(dialog()).not.toBeNull();
        expect(reasonField()?.getAttribute('aria-invalid')).toBe('true');
        expect(
          squash(dialog()?.querySelector('fp-ui-field-error')?.textContent),
        ).toBe(
          errorCode === 'Agreement.ReasonInvalid'
            ? 'The reason contains characters that are not allowed.'
            : 'Enter a reason of at most 500 characters.',
        );
        // Nothing changed: no reread, no resend.
        expect(backend.match(() => true)).toHaveLength(0);

        await typeReason('A clean reason');
        expect(reasonField()?.getAttribute('aria-invalid')).toBe('false');
        dialogButton('Reject agreement')?.click();
        await settle();
        (await one(isReview('reject'), 'The explicit resend')).flush(rejected);
        await settle();
        expect(statusTag()).toBe('Rejected');
      },
    );
  });

  describe('refusals', () => {
    it.each([
      [
        403,
        'Verification.SelfVerification',
        'you created it, or you (or an organization you belong to) are a party to it',
      ],
      [404, 'Vehicle.NotFound', 'The vehicle no longer exists.'],
      [404, 'Agreement.NotFound', 'The agreement no longer exists'],
      [409, 'Vehicle.ConcurrentModification', 'changed by another request'],
      [422, 'Agreement.NotPending', 'no longer pending verification'],
      [422, 'Agreement.OwnerChanged', 'verified owner is no longer the party'],
      [422, 'Agreement.AlreadyEnded', 'end date has passed'],
      [422, 'Agreement.Conflict', 'incompatible operating rights'],
      [422, 'Vehicle.Decommissioned', 'decommissioned'],
    ])(
      'a %i %s is explained, never resent, and the agreement read again',
      async (status, errorCode, message) => {
        await openPending();
        refuse(await confirm(), status, errorCode);
        await settle();

        expect(notice()?.dataset['notice']).toBe('refused');
        expect(squash(notice()?.textContent)).toContain(
          'The agreement was not verified.',
        );
        expect(squash(notice()?.textContent)).toContain(message);
        expect(squash(notice()?.textContent)).toContain('trace-3');
        await answerDetail();
        expect(backend.match(isReview('verify'))).toHaveLength(0);
        // Read again: still pending, so it may be reviewed again by choice.
        expect(statusTag()).toBe('Pending verification');
        expect(pageButton('Verify')?.disabled).toBe(false);
      },
    );

    it('shows the status read again after NotPending, never as this review', async () => {
      await openPending();
      refuse(await confirm('reject'), 422, 'Agreement.NotPending');
      await settle();
      await answerDetail(withItem({ ...verified, verifiedByUserId: OWNER }));

      expect(notice()?.dataset['notice']).toBe('refused');
      expect(squash(notice()?.textContent)).toContain(
        'The agreement was not rejected.',
      );
      expect(statusTag()).toBe('Active');
      expect(pageButton('Reject')).toBeUndefined();
    });

    it('a 409 is reconciled with the agreement read again', async () => {
      await openPending();
      refuse(await confirm(), 409, 'Vehicle.ConcurrentModification');
      await settle();
      expect(squash(notice()?.textContent)).toContain('nothing was saved');
      await answerDetail();
      expect(statusTag()).toBe('Pending verification');
      expect(pageButton('Verify')?.disabled).toBe(false);
      expect(backend.match(isReview('verify'))).toHaveLength(0);
    });

    it('a 404 Agreement.NotFound is reported as not found, never as reviewed', async () => {
      await openPending();
      refuse(await confirm(), 404, 'Agreement.NotFound');
      await settle();
      refuse(
        await one(isDetail(), 'The read again'),
        404,
        'Agreement.NotFound',
      );
      await settle();

      expect(notice()?.dataset['notice']).toBe('refused');
      expect(squash(notice()?.textContent)).toContain(
        'The agreement was not verified.',
      );
      expect(text('fp-ui-empty-state h2')).toBe('Agreement not found');
      expect(el().querySelector('[data-notice="verified"]')).toBeNull();
    });

    it('a 429 is explained without reading again', async () => {
      await openPending();
      refuse(await confirm(), 429);
      await settle();
      expect(squash(notice()?.textContent)).toContain('Too many requests.');
      expect(backend.match(() => true)).toHaveLength(0);
      expect(pageButton('Verify')?.disabled).toBe(false);
    });

    it('never shows a server’s technical text', async () => {
      await openPending();
      (await confirm()).flush(
        {
          status: 422,
          errorCode: 'Agreement.Conflict',
          detail: 'System.InvalidOperationException in Vehicle.cs:342',
        },
        { status: 422, statusText: 'Error' },
      );
      await settle();
      expect(el().textContent).not.toContain('InvalidOperationException');
      await answerDetail();
    });
  });

  describe('the session', () => {
    it('a 401: the session is renewed and the request sent once more (the API never took it)', async () => {
      await openPending();
      refuse(await confirm(), 401);
      await respondTo('/api/auth/refresh-token', someTokens(ADMIN));
      const renewed = await one(isReview('verify'), 'The renewed verify');
      renewed.flush(verified);
      await settle();
      expect(notice()?.dataset['notice']).toBe('verified');
      expect(backend.match(() => true)).toHaveLength(0);
    });

    it('a session that cannot be renewed: never sent, nothing checked, may be tried again', async () => {
      await openPending();
      refuse(await confirm(), 401);
      await respondTo(
        '/api/auth/refresh-token',
        { status: 503 },
        { status: 503, statusText: 'Service Unavailable' },
      );
      await settle();
      expect(notice()?.dataset['notice']).toBe('refused');
      expect(backend.match(() => true)).toHaveLength(0);
      expect(pageButton('Verify')?.disabled).toBe(false);
    });
  });

  describe('an unknown outcome', () => {
    it.each([
      ['a network failure', 0],
      ['a 500', 500],
      ['a 503', 503],
      ['an unknown status (418)', 418],
    ])(
      'after %s, reads the agreement once instead of sending again: still pending',
      async (_name, status) => {
        await openPending();
        const request = await confirm();
        if (status === 0) {
          request.error(new ProgressEvent('error'));
        } else {
          refuse(request, status);
        }
        await settle();

        expect(notice()?.dataset['notice']).toBe('checking');
        expect(dialog()).toBeNull();
        expect(pageButton('Verify')?.disabled).toBe(true);
        await answerDetail();

        expect(notice()?.dataset['notice']).toBe('still-pending');
        expect(squash(notice()?.textContent)).toContain('it was not verified');
        expect(statusTag()).toBe('Pending verification');
        expect(pageButton('Verify')?.disabled).toBe(false);
        expect(backend.match(isReview('verify'))).toHaveLength(0);
      },
    );

    it('a lost verify reply, then ACTIVE by this admin: verified', async () => {
      await openPending();
      (await confirm()).error(new ProgressEvent('error'));
      await settle();
      await answerDetail(withItem(verified));

      expect(notice()?.dataset['notice']).toBe('verified');
      expect(squash(notice()?.textContent)).toBe(
        'The reply was lost, but the agreement read again shows your verification: it is now Active.',
      );
      expect(statusTag()).toBe('Active');
      expect(pageButton('Verify')).toBeUndefined();
      expect(backend.match(() => true)).toHaveLength(0);
    });

    it('a lost reject reply, then REJECTED by this admin: rejected', async () => {
      await openPending();
      refuse(await confirm('reject'), 503);
      await settle();
      await answerDetail(withItem(rejected));

      expect(notice()?.dataset['notice']).toBe('rejected');
      expect(squash(notice()?.textContent)).toContain('shows your rejection');
      expect(statusTag()).toBe('Rejected');
      expect(section('review')).toMatchObject({
        Reason: 'Missing the signed agreement',
      });
      // The reason is not kept for another try.
      expect(pageButton('Reject')).toBeUndefined();
      expect(backend.match(() => true)).toHaveLength(0);
    });

    it.each([
      ['verify', 'REJECTED', ADMIN.id, 'Rejected'],
      ['verify', 'TERMINATED', ADMIN.id, 'Terminated'],
      ['verify', 'ACTIVE', OWNER, 'Active'],
      ['reject', 'ACTIVE', ADMIN.id, 'Active'],
      ['reject', 'REJECTED', OWNER, 'Rejected'],
    ] as const)(
      'a lost %s reply, then %s (reviewer %s): never shown as a success',
      async (action, status, reviewer, label) => {
        await openPending();
        (await confirm(action)).error(new ProgressEvent('error'));
        await settle();
        await answerDetail(
          withItem({
            status,
            verifiedAt: '2026-12-15T08:00:00+00:00',
            verifiedByUserId: reviewer,
          }),
        );

        expect(notice()?.dataset['notice']).toBe('other-status');
        const name = action === 'verify' ? 'verified' : 'rejected';
        expect(squash(notice()?.textContent)).toContain(
          `The agreement read again is ${label}, not ${name} by you, so this request cannot be confirmed as ${name}.`,
        );
        expect(el().querySelector('[data-notice="verified"]')).toBeNull();
        expect(el().querySelector('[data-notice="rejected"]')).toBeNull();
        expect(statusTag()).toBe(label);
        expect(pageButton('Verify')).toBeUndefined();
        expect(backend.match(() => true)).toHaveLength(0);
      },
    );

    it('a 404 on the read again: not found, never a success', async () => {
      await openPending();
      (await confirm()).error(new ProgressEvent('error'));
      await settle();
      refuse(await one(isDetail(), 'The check'), 404, 'Agreement.NotFound');
      await settle();

      expect(notice()?.dataset['notice']).toBe('not-found');
      expect(text('fp-ui-empty-state h2')).toBe('Agreement not found');
      expect(backend.match(isReview('verify'))).toHaveLength(0);
    });

    it('when even the read fails: unknown; Check again only reads', async () => {
      await openPending();
      (await confirm()).error(new ProgressEvent('error'));
      await settle();
      refuse(await one(isDetail(), 'The check'), 503);
      await settle();

      expect(notice()?.dataset['notice']).toBe('unknown');
      expect(squash(notice()?.textContent)).toContain(
        'may or may not have been verified',
      );
      expect(pageButton('Verify')).toBeUndefined();
      expect(pageButton('Reject')).toBeUndefined();

      pageButton('Check again')?.click();
      await settle();
      // Busy: another click sends nothing more.
      pageButton('Check again')?.click();
      await settle();
      const check = await one(isDetail(), 'The second check');
      expect(check.request.method).toBe('GET');
      expect(backend.match(isReview('verify'))).toHaveLength(0);
      check.error(new ProgressEvent('error'));
      await settle();
      expect(notice()?.dataset['notice']).toBe('unknown');

      pageButton('Check again')?.click();
      await settle();
      await answerDetail(withItem(verified));
      expect(notice()?.dataset['notice']).toBe('verified');
      expect(backend.match(() => true)).toHaveLength(0);
    });
  });

  describe('another agreement or user', () => {
    it('opening another agreement drops the request in flight and its notice', async () => {
      await openPending();
      const request = await confirm();

      await harness.navigateByUrl(
        `/agreement-verifications/${VEHICLE}/${OTHER}`,
      );
      await settle();
      expect(request.cancelled).toBe(true);
      expect(dialog()).toBeNull();
      await answerDetail(otherEntry, OTHER);
      expect(notice()).toBeNull();
      expect(pageButton('Verify')).toBeDefined();
    });

    it('a sign-out drops everything at once', async () => {
      await openPending();
      const request = await confirm('reject');

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();
      expect(request.cancelled).toBe(true);
      expect(el().textContent).not.toContain('51C12345');
      expect(dialog()).toBeNull();
      await respondToLogout();
      await signedOut;
    });

    it('another administrator signing in reads the agreement again, with an empty reason', async () => {
      await openPending();
      pageButton('Reject')?.click();
      await settle();
      await typeReason('Mine');
      const request =
        (dialogButton('Reject agreement')?.click(),
        await settle(),
        await one(isReview('reject'), 'The reject'));

      await signInForTest(
        aPlatformAdmin({ id: '0193a8c0-0000-7000-8000-0000000000a8' }),
      );
      await settle();
      expect(request.cancelled).toBe(true);
      await answerDetail();
      expect(notice()).toBeNull();
      pageButton('Reject')?.click();
      await settle();
      expect(reasonField()?.value).toBe('');
      dialogButton('Cancel')?.click();
      await settle();
    });
  });

  describe('accessibility and layout', () => {
    it('labels the sections, the dialog and the reason', async () => {
      await openPending();
      for (const s of Array.from(
        el().querySelectorAll('section[data-section]'),
      )) {
        const id = s.getAttribute('aria-labelledby');
        expect(id && el().querySelector(`#${id}`)?.tagName).toBe('H2');
      }
      pageButton('Reject')?.click();
      await settle();
      expect(dialog()?.getAttribute('role')).toBe('alertdialog');
      expect(
        document.querySelector('label[for="fpa-rejection-reason"]')
          ?.textContent,
      ).toContain('Reason (required)');
      expect(reasonField()?.getAttribute('aria-describedby')).toBe(
        'fpa-rejection-reason-hint',
      );
      for (const icon of Array.from(el().querySelectorAll('i.pi'))) {
        expect(icon.getAttribute('aria-hidden')).toBe('true');
      }
      dialogButton('Cancel')?.click();
      await settle();
    });

    it('announces notices to assistive technology', async () => {
      await openPending();
      refuse(await confirm(), 409, 'Vehicle.ConcurrentModification');
      await settle();
      expect(notice()?.getAttribute('role')).toBe('alert');
      expect(el().querySelector('.notices')?.getAttribute('aria-live')).toBe(
        'polite',
      );
      await answerDetail();
    });
  });
});

describe('rejectionReasonError', () => {
  it.each([
    ['', true],
    ['   \n\t ', true],
    ['x'.repeat(501), true],
    ['x'.repeat(500), false],
    // Collapsed like the API: surrounding and repeated spaces count once…
    [`  ${'x'.repeat(250)}   ${'y'.repeat(243)}  `, false],
    // …but the raw text is limited too, as [StringLength(500)] checks it.
    [`${'x'.repeat(250)}   ${'y'.repeat(249)}`, true],
    ['Missing papers', false],
  ])('%j refused: %s', (reason, refused) => {
    expect(rejectionReasonError(reason) !== null).toBe(refused);
  });
});

describe('agreementReviewAccess', () => {
  const at = (status: VehicleAgreement['status'], canReview: unknown) =>
    ({ ...entry, item: { ...pending, status }, canReview }) as PendingAgreement;
  it.each([
    ['PENDING_VERIFICATION', true, 'review'],
    ['PENDING_VERIFICATION', false, 'not-allowed'],
    ['PENDING_VERIFICATION', undefined, 'unconfirmed'],
    ['PENDING_VERIFICATION', null, 'unconfirmed'],
    ['PENDING_VERIFICATION', 'true', 'unconfirmed'],
    ['PENDING_VERIFICATION', 1, 'unconfirmed'],
    ['ACTIVE', true, 'not-pending'],
    ['REJECTED', true, 'not-pending'],
    ['DRAFT', true, 'not-pending'],
    ['ACTIVE', undefined, 'not-pending'],
  ] as const)('%s, canReview %j: %s', (status, canReview, access) => {
    expect(agreementReviewAccess(at(status, canReview))).toBe(access);
  });
});

describe('reviewOutcome', () => {
  const by = (status: VehicleAgreement['status'], reviewer: string | null) =>
    ({ ...pending, status, verifiedByUserId: reviewer }) as VehicleAgreement;
  it.each([
    ['verify', by('ACTIVE', ADMIN.id), 'done'],
    ['verify', by('ACTIVE', ADMIN.id.toUpperCase()), 'done'],
    ['reject', by('REJECTED', ADMIN.id), 'done'],
    ['verify', by('PENDING_VERIFICATION', null), 'not-done'],
    ['reject', by('PENDING_VERIFICATION', null), 'not-done'],
    ['verify', by('ACTIVE', OWNER), 'other'],
    ['verify', by('ACTIVE', null), 'other'],
    ['verify', by('REJECTED', ADMIN.id), 'other'],
    ['reject', by('ACTIVE', ADMIN.id), 'other'],
    ['verify', by('EXPIRED', ADMIN.id), 'other'],
    ['verify', by('TERMINATED', ADMIN.id), 'other'],
  ] as const)('%s, then %o: %s', (action, agreement, outcome) => {
    expect(reviewOutcome(action, agreement, ADMIN.id)).toBe(outcome);
  });

  it('is never done without a known reviewer', () => {
    expect(reviewOutcome('verify', by('ACTIVE', ADMIN.id), null)).toBe('other');
  });
});
