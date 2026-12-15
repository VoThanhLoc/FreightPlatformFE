import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  ApiErrorDescription,
  describeApiError,
  VehicleVerificationsApi,
} from '@freight-platform/api';
import { AuthSession } from '@freight-platform/auth';
import { PagedResult } from '@freight-platform/models';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageContainer,
  StatusTag,
} from '@freight-platform/ui';
import { ButtonModule } from 'primeng/button';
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
  switchMap,
  tap,
} from 'rxjs';
import {
  AGREEMENT_STATUS_LABELS,
  AGREEMENT_TYPE_LABELS,
  agreementPeriod,
  agreementStatusSeverity,
  formatDateTime,
  labelOf,
  PARTY_TYPE_LABELS,
  agreementReviewAccess,
  PendingAgreement,
  REVIEW_ACCESS_MESSAGES,
  reviewErrorMessage,
} from './agreement-review';

/** The API refuses pages above this (`PageRequest`: 400 `Paging.Invalid`). */
const MAX_PAGE = 100_000;

/** Navigation state key of the queue page a review was opened from. */
export const AGREEMENT_QUEUE_PAGE_STATE = 'agreementQueuePage';

export const AGREEMENT_QUEUE_HEADING = 'Agreement Verification';

/** `?page=` leniently: anything the API would refuse is the first page. */
export function parseQueuePage(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1;
}

type QueueState =
  /** Nobody is signed in (e.g. while sign-out finishes): nothing is shown. */
  | { readonly kind: 'signed-out' }
  /** `previous`: the same user's page, kept (busy) while the next one loads. */
  | {
      readonly kind: 'loading';
      readonly previous: PagedResult<PendingAgreement> | null;
    }
  | { readonly kind: 'loaded'; readonly result: PagedResult<PendingAgreement> }
  | {
      readonly kind: 'failed';
      readonly failure: ApiErrorDescription;
      readonly message: string;
    };

export interface QueueRow {
  readonly id: string;
  readonly vehicleId: string;
  readonly plate: string;
  readonly vehicleCode: string;
  readonly type: string;
  readonly status: string;
  readonly statusLabel: string;
  readonly owner: string;
  readonly operator: string;
  readonly period: string;
  readonly submitted: string;
  readonly link: readonly string[];
  /** "Review" when this reviewer may review it, else "View". */
  readonly linkText: string;
  readonly linkLabel: string;
  /** Whether this reviewer may review it (`agreementReviewAccess`). */
  readonly reviewable: boolean;
  /** Why it is not offered for review, when pending but not reviewable. */
  readonly accessNote: string | null;
}

export function queueRow(entry: PendingAgreement): QueueRow {
  const a = entry.item;
  const type = labelOf(AGREEMENT_TYPE_LABELS, a.agreementType);
  const access = agreementReviewAccess(entry);
  const reviewable = access === 'review';
  return {
    id: a.id,
    vehicleId: entry.vehicleId,
    plate: entry.licensePlate,
    vehicleCode: entry.vehicleCode,
    type,
    status: a.status,
    statusLabel: labelOf(AGREEMENT_STATUS_LABELS, a.status),
    owner: labelOf(PARTY_TYPE_LABELS, a.ownerType),
    operator: labelOf(PARTY_TYPE_LABELS, a.operatorType),
    period: agreementPeriod(a),
    submitted: a.submittedAt ? formatDateTime(a.submittedAt) : '—',
    link: ['/agreement-verifications', entry.vehicleId, a.id],
    linkText: reviewable ? 'Review' : 'View',
    linkLabel: `${reviewable ? 'Review' : 'View'} the ${type.toLowerCase()} agreement of ${entry.licensePlate}`,
    reviewable,
    accessNote:
      access === 'not-allowed' || access === 'unconfirmed'
        ? REVIEW_ACCESS_MESSAGES[access]
        : null,
  };
}

/**
 * The operating agreements waiting for platform verification
 * (`GET /api/platform/vehicle-verifications/operating-agreements`), oldest
 * submission first, one server page at a time; the page lives in the URL.
 * Exactly what the API returns is listed: nothing is filtered or added here.
 * Each entry opens its review page; it says "Review" only when the API's
 * `canReview` lets this reviewer review it (else "View", with why).
 *
 * Another page, user or a retry cancels the read in flight; only the same
 * user's previous page stays on screen while the next one loads. The queue is
 * read again every time the page is opened, so a review is never shown stale.
 */
@Component({
  selector: 'fpa-agreement-queue-page',
  imports: [
    ButtonModule,
    EmptyState,
    ErrorState,
    LoadingState,
    PageContainer,
    RouterLink,
    StatusTag,
  ],
  templateUrl: './agreement-queue-page.html',
  styleUrl: './agreement-queue-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgreementQueuePage {
  private readonly api = inject(VehicleVerificationsApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly heading = AGREEMENT_QUEUE_HEADING;
  protected readonly page = signal(1);
  protected readonly state = signal<QueueState>({
    kind: 'loading',
    previous: null,
  });
  private readonly retries = new Subject<void>();
  private shownFor: string | null = null;

  protected readonly result = computed(() => {
    const state = this.state();
    return state.kind === 'loaded'
      ? state.result
      : state.kind === 'loading'
        ? state.previous
        : null;
  });
  protected readonly busy = computed(() => {
    const state = this.state();
    return state.kind === 'loading' && state.previous !== null;
  });
  protected readonly failure = computed(() => {
    const state = this.state();
    return state.kind === 'failed'
      ? { ...state.failure, message: state.message }
      : null;
  });
  protected readonly pastLastPage = computed(() => {
    const result = this.result();
    return !!result && result.items.length === 0 && result.totalCount > 0;
  });
  protected readonly rows = computed(() =>
    (this.result()?.items ?? []).map(queueRow),
  );
  protected readonly reviewState = computed(() => ({
    [AGREEMENT_QUEUE_PAGE_STATE]: this.page(),
  }));
  protected readonly severity = agreementStatusSeverity;

  constructor() {
    const userId$ = inject(AuthSession).userChanges.pipe(
      map((user) => user?.id ?? null),
      distinctUntilChanged(),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    combineLatest([
      this.route.queryParamMap.pipe(
        map((params) => parseQueuePage(params.get('page'))),
        distinctUntilChanged(),
        tap((page) => this.page.set(page)),
      ),
      userId$,
      this.retries.pipe(startWith(undefined)),
    ])
      .pipe(
        switchMap(([page, userId]) => {
          const previous =
            userId !== null && userId === this.shownFor ? this.result() : null;
          this.shownFor = userId;
          return userId
            ? this.load(page, previous)
            : of<QueueState>({ kind: 'signed-out' });
        }),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.state.set(state));
  }

  protected retry(): void {
    if (this.state().kind === 'failed') {
      this.retries.next();
    }
  }

  protected goToPage(page: number): void {
    // The pager stays focusable while busy (aria-disabled), so ignore it here.
    if (this.busy() || page === this.page()) {
      return;
    }
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { page: page > 1 ? page : null },
      queryParamsHandling: 'merge',
    });
  }

  private load(
    page: number,
    previous: PagedResult<PendingAgreement> | null,
  ): Observable<QueueState> {
    return this.api
      .listPendingAgreements({ page: page > 1 ? page : undefined })
      .pipe(
        map((result): QueueState => ({ kind: 'loaded', result })),
        catchError((cause: unknown) => {
          const failure = describeApiError(cause);
          // The session moved on: the next user's queue is read (or the app
          // goes to the login page); never show this answer.
          return failure.kind === 'session-changed' ||
            failure.kind === 'unauthenticated'
            ? EMPTY
            : of<QueueState>({
                kind: 'failed',
                failure,
                message: reviewErrorMessage(failure),
              });
        }),
        startWith<QueueState>({ kind: 'loading', previous }),
      );
  }
}
