import { Location } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  ApiErrorDescription,
  describeApiError,
  VehicleVerificationsApi,
} from '@freight-platform/api';
import { AuthSession } from '@freight-platform/auth';
import {
  VEHICLE_AGREEMENT_REASON_MAX_LENGTH,
  VehicleAgreement,
} from '@freight-platform/models';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FieldError,
  fieldErrorId,
  LoadingState,
  PageContainer,
  StatusTag,
} from '@freight-platform/ui';
import { ButtonModule } from 'primeng/button';
import { TextareaModule } from 'primeng/textarea';
import {
  catchError,
  combineLatest,
  distinctUntilChanged,
  EMPTY,
  map,
  Observable,
  of,
  shareReplay,
  startWith,
  Subject,
  Subscription,
  switchMap,
} from 'rxjs';
import {
  AGREEMENT_STATUS_LABELS,
  AGREEMENT_TYPE_LABELS,
  agreementPeriod,
  agreementReviewAccess,
  agreementReviewSections,
  agreementStatusSeverity,
  GUID,
  labelOf,
  PendingAgreement,
  refusedReasonError,
  rejectionReasonError,
  REVIEW_ACCESS_MESSAGES,
  reviewErrorMessage,
  reviewOutcome,
  reviewOutcomeUnknown,
} from './agreement-review';
import { AGREEMENT_QUEUE_PAGE_STATE } from './agreement-queue-page';

export type ReviewAction = 'verify' | 'reject';

type ReviewState =
  /** Nobody is signed in (e.g. while sign-out finishes): nothing is shown. */
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'loading' }
  /**
   * The agreement as the review detail returned it (any status), or as a
   * verify or reject answered with it.
   */
  | { readonly kind: 'loaded'; readonly entry: PendingAgreement }
  /** 404 `Vehicle.NotFound` / `Agreement.NotFound`, or ids that cannot be one. */
  | { readonly kind: 'not-found' }
  | {
      readonly kind: 'failed';
      readonly failure: ApiErrorDescription;
      readonly message: string;
    };

type ActionState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'confirming'; readonly action: ReviewAction }
  | { readonly kind: 'sending'; readonly action: ReviewAction }
  /** No answer: the agreement is being read again to see what happened. */
  | { readonly kind: 'checking'; readonly action: ReviewAction };

/** What the last verify or reject came to, shown above the agreement. */
export type ReviewNotice =
  /**
   * The API answered with the reviewed agreement or, when the answer was lost,
   * the agreement read again shows this user's review (`reconciled`).
   */
  | { readonly kind: 'verified'; readonly reconciled: boolean }
  | { readonly kind: 'rejected'; readonly reconciled: boolean }
  /** Refused by the API (nothing changed); `message` says why. */
  | {
      readonly kind: 'refused';
      readonly action: ReviewAction;
      readonly message: string;
      readonly traceId: string | null;
    }
  /** No answer, and the agreement read again is still pending. */
  | {
      readonly kind: 'still-pending';
      readonly action: ReviewAction;
      readonly traceId: string | null;
    }
  /**
   * No answer, and the agreement read again is in another status, or was
   * reviewed by someone else: this request's result cannot be confirmed.
   * Never shown as a success.
   */
  | {
      readonly kind: 'other-status';
      readonly action: ReviewAction;
      readonly statusLabel: string;
      readonly traceId: string | null;
    }
  /** No answer, and the agreement read again could not be found (404). */
  | {
      readonly kind: 'not-found';
      readonly action: ReviewAction;
      readonly traceId: string | null;
    }
  /** No answer, and the agreement could not be read again. */
  | {
      readonly kind: 'unknown';
      readonly action: ReviewAction;
      readonly traceId: string | null;
    };

const ACTION_NAMES: Readonly<Record<ReviewAction, string>> = {
  verify: 'verified',
  reject: 'rejected',
};

/**
 * Review of one operating agreement pending verification, by a platform
 * administrator (`PLATFORM_ADMIN`, required by the layout guard and by the
 * API on every request).
 *
 * The agreement is read with the review detail (`GET …/vehicles/{vehicleId}/
 * operating-agreements/{agreementId}`), in whatever status it is; verify and
 * reject are offered only while it is pending verification **and** the API's
 * `canReview` for this reviewer is exactly `true` (`agreementReviewAccess`).
 * Otherwise the page says why; a missing or non-boolean `canReview` offers
 * nothing. It only decides what is offered: the API checks again on verify
 * and reject, and outcomes are read from the agreement, never from it.
 *
 * Verify (`POST …/verify`) and reject (`POST …/reject`, with a required
 * reason of at most 500 characters) are confirmed first, then sent once:
 * another click sends nothing, and only one runs at a time. The answer (200,
 * the agreement) is shown as the new state; nothing is assumed before it. A
 * refusal is explained and the agreement read again (a refused reason keeps
 * the dialog open on it). When there is no answer (network, 5xx, an unknown
 * status) the request is **never** sent again: the agreement is read again
 * (`reviewOutcome`): reviewed by this user as asked means it was done; still
 * pending means it was not (and may be tried again); anything else is shown
 * as it is, never as a success. When even that read fails, the user is asked
 * to check again (a read only), and no action is offered meanwhile.
 *
 * Another agreement or user cancels everything in flight and clears the page.
 */
@Component({
  selector: 'fpa-agreement-review-page',
  imports: [
    ButtonModule,
    ConfirmDialog,
    EmptyState,
    ErrorState,
    FieldError,
    LoadingState,
    PageContainer,
    ReactiveFormsModule,
    RouterLink,
    StatusTag,
    TextareaModule,
  ],
  templateUrl: './agreement-review-page.html',
  styleUrl: './agreement-review-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgreementReviewPage {
  private readonly api = inject(VehicleVerificationsApi);
  private readonly route = inject(ActivatedRoute);

  protected readonly state = signal<ReviewState>({ kind: 'loading' });
  protected readonly action = signal<ActionState>({ kind: 'idle' });
  protected readonly notice = signal<ReviewNotice | null>(null);
  private readonly reloads = new Subject<void>();
  /** The one verify, reject or check in flight (never two at once). */
  private actionRequest: Subscription | null = null;
  /** The ids and user the page shows: an answer for others is dropped. */
  private key = '';
  /** The signed-in user: the reviewer a reconciled outcome must name. */
  private userId: string | null = null;

  protected readonly reasonMaxLength = VEHICLE_AGREEMENT_REASON_MAX_LENGTH;
  protected readonly reasonId = 'fpa-rejection-reason';
  /** The rejection reason, kept while the dialog is reopened. */
  protected readonly reason = new FormControl('', { nonNullable: true });
  private readonly reasonValue = toSignal(this.reason.valueChanges, {
    initialValue: '',
  });
  /** Confirm was pressed with a reason the API would refuse. */
  private readonly reasonAttempted = signal(false);
  /** The API refused the reason; cleared as soon as it is edited. */
  protected readonly reasonServerError = signal<string | null>(null);
  protected readonly reasonLength = computed(() => this.reasonValue().length);
  protected readonly reasonError = computed(
    () =>
      this.reasonServerError() ??
      (this.reasonAttempted()
        ? rejectionReasonError(this.reasonValue())
        : null),
  );
  protected readonly reasonDescribedBy = computed(() =>
    [
      `${this.reasonId}-hint`,
      this.reasonError() ? fieldErrorId(this.reasonId) : null,
    ]
      .filter(Boolean)
      .join(' '),
  );

  /** Back to the queue, on the page the review was opened from. */
  protected readonly backQueryParams = (() => {
    const state = (inject(Router).currentNavigation()?.extras.state ??
      inject(Location).getState() ??
      {}) as Record<string, unknown>;
    const page = Number(state[AGREEMENT_QUEUE_PAGE_STATE]);
    return Number.isInteger(page) && page > 1 ? { page } : {};
  })();

  /** The agreement on screen, as the API last returned it. */
  protected readonly entry = computed(() => {
    const state = this.state();
    return state.kind === 'loaded' ? state.entry : null;
  });
  protected readonly view = computed(() => {
    const entry = this.entry();
    if (!entry) {
      return null;
    }
    const type = labelOf(AGREEMENT_TYPE_LABELS, entry.item.agreementType);
    const access = agreementReviewAccess(entry);
    return {
      entry,
      access,
      accessNote:
        access === 'not-allowed' || access === 'unconfirmed'
          ? REVIEW_ACCESS_MESSAGES[access]
          : null,
      type,
      status: entry.item.status,
      statusLabel: labelOf(AGREEMENT_STATUS_LABELS, entry.item.status),
      pending: entry.item.status === 'PENDING_VERIFICATION',
      severity: agreementStatusSeverity(entry.item.status),
      sections: agreementReviewSections(entry),
      question: `the ${type.toLowerCase()} agreement of ${entry.licensePlate} (${agreementPeriod(entry.item)})`,
    };
  });
  protected readonly heading = computed(() => {
    const view = this.view();
    return view
      ? `${view.type} agreement · ${view.entry.licensePlate}`
      : 'Agreement review';
  });
  protected readonly failure = computed(() => {
    const state = this.state();
    return state.kind === 'failed'
      ? { ...state.failure, message: state.message }
      : null;
  });
  protected readonly busy = computed(() => this.action().kind !== 'idle');
  protected readonly checking = computed(() => {
    const action = this.action();
    return action.kind === 'checking' ? action.action : null;
  });
  protected readonly sending = computed(() => {
    const action = this.action();
    return action.kind === 'sending' ? action.action : null;
  });
  /**
   * Verify and reject are offered for an agreement pending verification that
   * the API lets this reviewer review (`canReview` exactly `true`), with no
   * unknown outcome left to check.
   */
  protected readonly canReview = computed(
    () => this.view()?.access === 'review' && this.notice()?.kind !== 'unknown',
  );
  protected readonly dialog = computed(() => {
    const action = this.action();
    return action.kind === 'confirming' || action.kind === 'sending'
      ? action.action
      : null;
  });
  protected readonly actionNames = ACTION_NAMES;

  constructor() {
    const userId$ = inject(AuthSession).userChanges.pipe(
      map((user) => user?.id ?? null),
      distinctUntilChanged(),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    const ids$ = this.route.paramMap.pipe(
      map((params) => ({
        vehicleId: params.get('vehicleId') ?? '',
        agreementId: params.get('agreementId') ?? '',
      })),
      distinctUntilChanged(
        (a, b) =>
          a.vehicleId === b.vehicleId && a.agreementId === b.agreementId,
      ),
    );
    combineLatest([ids$, userId$])
      .pipe(
        switchMap(([ids, userId]) => {
          // Another agreement or user: nothing of the previous one stays.
          this.key = `${userId}|${ids.vehicleId}|${ids.agreementId}`;
          this.userId = userId;
          this.resetActions();
          if (!userId) {
            return of<ReviewState>({ kind: 'signed-out' });
          }
          return this.reloads.pipe(
            startWith(undefined),
            switchMap(() => this.read(ids.vehicleId, ids.agreementId)),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.state.set(state));

    this.reason.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.reasonServerError.set(null));
  }

  protected retry(): void {
    if (this.state().kind === 'failed') {
      this.reloads.next();
    }
  }

  protected ask(action: ReviewAction): void {
    if (this.canReview() && !this.busy()) {
      this.reasonAttempted.set(false);
      this.action.set({ kind: 'confirming', action });
    }
  }

  protected cancelDialog(): void {
    // Nothing to cancel once sent: the dialog stays until the answer.
    if (this.action().kind === 'confirming') {
      this.action.set({ kind: 'idle' });
    }
  }

  protected confirm(): void {
    const action = this.action();
    const entry = this.entry();
    if (action.kind !== 'confirming' || !entry || !this.canReview()) {
      return;
    }
    let request: Observable<VehicleAgreement>;
    if (action.action === 'reject') {
      this.reasonAttempted.set(true);
      if (this.reasonError() || rejectionReasonError(this.reason.value)) {
        return;
      }
      request = this.api.rejectAgreement(entry.vehicleId, entry.item.id, {
        reason: this.reason.value.trim(),
      });
    } else {
      request = this.api.verifyAgreement(entry.vehicleId, entry.item.id);
    }
    const key = this.key;
    this.action.set({ kind: 'sending', action: action.action });
    this.notice.set(null);
    this.actionRequest?.unsubscribe();
    this.actionRequest = request.subscribe({
      next: (agreement) => {
        if (key !== this.key) {
          return;
        }
        this.action.set({ kind: 'idle' });
        this.reason.reset('');
        this.reasonAttempted.set(false);
        this.state.set({
          kind: 'loaded',
          entry: { ...entry, item: agreement },
        });
        this.notice.set({
          kind: action.action === 'verify' ? 'verified' : 'rejected',
          reconciled: false,
        });
      },
      error: (cause: unknown) => {
        if (key === this.key) {
          this.failed(action.action, entry, describeApiError(cause));
        }
      },
    });
  }

  /** Reads the agreement again after an unknown outcome (never resends). */
  protected checkAgain(): void {
    const notice = this.notice();
    const entry = this.entry();
    if (notice?.kind === 'unknown' && entry && !this.busy()) {
      this.check(notice.action, entry, notice.traceId);
    }
  }

  private failed(
    action: ReviewAction,
    entry: PendingAgreement,
    failure: ApiErrorDescription,
  ): void {
    const traceId = failure.error.traceId;
    if (
      failure.kind === 'session-changed' ||
      failure.kind === 'unauthenticated'
    ) {
      // The session moved on: the app takes the user where they belong.
      this.action.set({ kind: 'idle' });
      return;
    }
    const reasonError =
      action === 'reject' ? refusedReasonError(failure) : null;
    if (reasonError) {
      // The reason itself was refused (nothing changed): back to the dialog.
      this.reasonServerError.set(reasonError);
      this.action.set({ kind: 'confirming', action });
      return;
    }
    if (reviewOutcomeUnknown(failure) || failure.kind === 'unexpected') {
      this.check(action, entry, traceId);
      return;
    }
    const refused: ReviewNotice = {
      kind: 'refused',
      action,
      message: reviewErrorMessage(failure),
      traceId,
    };
    this.action.set({ kind: 'idle' });
    this.notice.set(refused);
    // Answered (nothing changed): read the agreement again, except when the
    // request never left (session not renewed) or the API asked to wait.
    if (failure.kind !== 'unavailable' && failure.kind !== 'rate-limited') {
      this.reloads.next();
    }
  }

  /**
   * After a verify or reject without an answer: one read of the agreement
   * (never the request again), and what it shows.
   */
  private check(
    action: ReviewAction,
    entry: PendingAgreement,
    traceId: string | null,
  ): void {
    const key = this.key;
    this.action.set({ kind: 'checking', action });
    this.actionRequest?.unsubscribe();
    this.actionRequest = this.api
      .getAgreement(entry.vehicleId, entry.item.id)
      .subscribe({
        next: (current) => {
          if (key !== this.key) {
            return;
          }
          this.action.set({ kind: 'idle' });
          this.state.set({ kind: 'loaded', entry: current });
          const outcome = reviewOutcome(action, current.item, this.userId);
          if (outcome === 'done') {
            this.reason.reset('');
            this.reasonAttempted.set(false);
            this.notice.set({
              kind: action === 'verify' ? 'verified' : 'rejected',
              reconciled: true,
            });
          } else if (outcome === 'not-done') {
            this.notice.set({ kind: 'still-pending', action, traceId });
          } else {
            this.notice.set({
              kind: 'other-status',
              action,
              statusLabel: labelOf(
                AGREEMENT_STATUS_LABELS,
                current.item.status,
              ),
              traceId,
            });
          }
        },
        error: (cause: unknown) => {
          if (key !== this.key) {
            return;
          }
          this.action.set({ kind: 'idle' });
          if (describeApiError(cause).kind === 'not-found') {
            this.state.set({ kind: 'not-found' });
            this.notice.set({ kind: 'not-found', action, traceId });
          } else {
            this.notice.set({ kind: 'unknown', action, traceId });
          }
        },
      });
  }

  private read(
    vehicleId: string,
    agreementId: string,
  ): Observable<ReviewState> {
    if (!GUID.test(vehicleId) || !GUID.test(agreementId)) {
      return of<ReviewState>({ kind: 'not-found' });
    }
    return this.api.getAgreement(vehicleId, agreementId).pipe(
      map((entry): ReviewState => ({ kind: 'loaded', entry })),
      catchError((cause: unknown) => {
        const failure = describeApiError(cause);
        if (
          failure.kind === 'session-changed' ||
          failure.kind === 'unauthenticated'
        ) {
          return EMPTY;
        }
        return of<ReviewState>(
          failure.kind === 'not-found'
            ? { kind: 'not-found' }
            : {
                kind: 'failed',
                failure,
                message: reviewErrorMessage(failure),
              },
        );
      }),
      startWith<ReviewState>({ kind: 'loading' }),
    );
  }

  private resetActions(): void {
    this.actionRequest?.unsubscribe();
    this.actionRequest = null;
    this.action.set({ kind: 'idle' });
    this.notice.set(null);
    this.reason.reset('');
    this.reasonAttempted.set(false);
    this.reasonServerError.set(null);
  }
}
