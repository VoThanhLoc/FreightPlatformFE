import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Location } from '@angular/common';
import {
  ActivatedRoute,
  convertToParamMap,
  Router,
  RouterLink,
} from '@angular/router';
import {
  ApiErrorDescription,
  describeApiError,
  VehiclesApi,
} from '@freight-platform/api';
import { AuthSession } from '@freight-platform/auth';
import { Vehicle, VehicleAgreement } from '@freight-platform/models';
import {
  bindBreadcrumbLabel,
  ConfirmDialog,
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
  Subscription,
  switchMap,
  tap,
} from 'rxjs';
import {
  agreementSubmitOutcomeUnknown,
  VEHICLE_AGREEMENT_SUBMIT_ERROR_MESSAGES,
  vehicleAgreementSubmitAllowed,
} from './vehicle-agreement-create';
import {
  parseVehicleAgreementQuery,
  VEHICLE_AGREEMENT_QUERY_STATE,
  vehicleAgreementQueryParams,
} from './vehicle-agreement-query';
import {
  summarizeVehicleAgreement,
  vehicleAgreementSections,
} from './vehicle-agreement-fields';
import { VEHICLE_AGREEMENT_READ_MESSAGES } from './vehicle-agreements-panel';
import {
  parseVehicleListQuery,
  VEHICLE_LIST_QUERY_STATE,
  vehicleListQueryParams,
} from './vehicle-list-query';

/** Static heading while the agreement is not (yet) known. */
export const VEHICLE_AGREEMENT_DETAIL_HEADING = 'Chi tiết hợp đồng khai thác';

/** The API routes `{id:guid}`: anything else can never be an agreement. */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type DetailState =
  /** Nobody is signed in (e.g. while sign-out finishes): nothing is shown. */
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'loaded'; readonly agreement: VehicleAgreement }
  /**
   * 404 (or an id that is not a GUID): no such vehicle or agreement, or no
   * relation to it; deliberately not told apart.
   */
  | { readonly kind: 'not-found' }
  /** 403: related, but not allowed to read this agreement. */
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

type SubmitState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'confirming' }
  | { readonly kind: 'sending' }
  /** No answer to the submit: the agreement is being read again. */
  | { readonly kind: 'checking' };

/** What the last submit came to, shown above the agreement. */
export type SubmitNotice =
  | { readonly kind: 'submitted'; readonly checked: boolean }
  /** Refused by the API (nothing changed); `message` says why. */
  | {
      readonly kind: 'refused';
      readonly message: string;
      readonly traceId: string | null;
      readonly retryable: boolean;
    }
  /** Unknown answer, and the agreement read again is still a draft. */
  | { readonly kind: 'still-draft'; readonly traceId: string | null }
  /** Unknown answer, and the agreement could not be read again. */
  | {
      readonly kind: 'unknown';
      readonly traceId: string | null;
      readonly message: string;
    };

/**
 * One operating agreement of a vehicle
 * (`GET /api/vehicles/{vehicleId}/operating-agreements/{agreementId}`).
 *
 * Whether it may be read is the API's decision (the managing party, or a
 * party of the agreement): the page asks and shows the answer. Parties are
 * shown by type and id: the API returns no names. `canTerminate` is shown as
 * the API computed it for the signed-in user; termination is not offered
 * here.
 *
 * A DRAFT can be submitted for verification
 * (`POST …/operating-agreements/{agreementId}/submit`) when the vehicle
 * answer (`GET /api/vehicles/{id}`, read alongside) allows it
 * (`vehicleAgreementSubmitAllowed`: VEHICLES.AGREEMENT.MANAGE, not
 * decommissioned). It is confirmed, then sent once; a second click sends
 * nothing. On success the agreement is read again. A refusal (owner changed,
 * ended, conflicting agreement, not a draft any more…) is shown and the
 * agreement read again. When the outcome is unknown (network, 5xx), the
 * submit is **not** sent again: the agreement is read again and its status
 * tells what happened; when even that read fails the user is asked to check.
 * Sending it again later is the user's explicit choice, and harmless: the API
 * refuses a second submit of an agreement that is no longer a draft.
 *
 * A new id, user or retry cancels the requests in flight, and the previous
 * agreement is cleared at once, so another agreement (or another user's)
 * can never show under this URL.
 */
@Component({
  selector: 'fp-vehicle-agreement-detail-page',
  imports: [
    ButtonModule,
    ConfirmDialog,
    EmptyState,
    ErrorState,
    LoadingState,
    PageContainer,
    RouterLink,
    StatusTag,
  ],
  templateUrl: './vehicle-agreement-detail-page.html',
  styleUrl: './vehicle-agreement-detail-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VehicleAgreementDetailPage {
  private readonly api = inject(VehiclesApi);
  private readonly route = inject(ActivatedRoute);

  protected readonly state = signal<DetailState>({ kind: 'loading' });
  /** The vehicle answer, for its permissions; null until read, or unreadable. */
  protected readonly vehicle = signal<Vehicle | null>(null);
  protected readonly submit = signal<SubmitState>({ kind: 'idle' });
  protected readonly notice = signal<SubmitNotice | null>(null);
  private readonly retries = new Subject<void>();
  private submitRequest: Subscription | null = null;
  /** The ids and user the page shows: an answer for others is dropped. */
  private key = '';

  /**
   * The navigation state this page was opened with (in-app), else the one of
   * its history entry (reload): the vehicle list and the agreement list to
   * link back to, each re-read through its own parser.
   */
  private readonly openedWith = (inject(Router).currentNavigation()?.extras
    .state ??
    inject(Location).getState() ??
    {}) as Record<string, unknown>;

  /** Back to the vehicle, on its agreements tab with the same list. */
  protected readonly backQueryParams = vehicleAgreementQueryParams(
    parseVehicleAgreementQuery(
      convertToParamMap(this.openedWith[VEHICLE_AGREEMENT_QUERY_STATE] ?? {}),
    ),
  );
  /** The vehicle page keeps its own way back to the vehicle list. */
  protected readonly backState = {
    [VEHICLE_LIST_QUERY_STATE]: vehicleListQueryParams(
      parseVehicleListQuery(
        convertToParamMap(this.openedWith[VEHICLE_LIST_QUERY_STATE] ?? {}),
      ),
    ),
  };
  protected readonly vehicleLink = [
    '/vehicles',
    this.route.snapshot.paramMap.get('vehicleId') ?? '',
  ];

  protected readonly agreement = computed(() => {
    const state = this.state();
    return state.kind === 'loaded' ? state.agreement : null;
  });
  protected readonly failure = computed(() => {
    const state = this.state();
    return state.kind === 'failed' ? state.failure : null;
  });
  protected readonly view = computed(() => {
    const agreement = this.agreement();
    return agreement
      ? {
          agreement,
          summary: summarizeVehicleAgreement(agreement),
          sections: vehicleAgreementSections(agreement),
        }
      : null;
  });
  protected readonly heading = computed(() => {
    const view = this.view();
    return view
      ? `Hợp đồng ${view.summary.type.toLowerCase()}`
      : VEHICLE_AGREEMENT_DETAIL_HEADING;
  });
  /** Submitting is offered (see `vehicleAgreementSubmitAllowed`). */
  protected readonly canSubmit = computed(() =>
    vehicleAgreementSubmitAllowed(this.vehicle(), this.agreement()),
  );
  protected readonly submitBusy = computed(() => {
    const kind = this.submit().kind;
    return kind === 'sending' || kind === 'checking';
  });

  constructor() {
    bindBreadcrumbLabel(() => this.view()?.summary.type);

    const userId$ = inject(AuthSession).userChanges.pipe(
      map((user) => user?.id ?? null),
      distinctUntilChanged(),
    );
    const context$ = combineLatest([
      this.route.paramMap.pipe(
        map((params) => ({
          vehicleId: params.get('vehicleId') ?? '',
          agreementId: params.get('agreementId') ?? '',
        })),
        distinctUntilChanged(
          (a, b) =>
            a.vehicleId === b.vehicleId && a.agreementId === b.agreementId,
        ),
      ),
      userId$,
    ]).pipe(
      tap(([{ vehicleId, agreementId }, userId]) => {
        // Another agreement or user: nothing of the previous one stays.
        this.key = `${userId}|${vehicleId}|${agreementId}`;
        this.state.set({ kind: 'loading' });
        this.cancelSubmit();
        this.notice.set(null);
        this.vehicle.set(null);
      }),
      // One subscription for both reads below: the reset runs once, and the
      // second read still gets the current ids and user.
      shareReplay({ bufferSize: 1, refCount: true }),
    );

    combineLatest([context$, this.retries.pipe(startWith(undefined))])
      .pipe(
        switchMap(([[{ vehicleId, agreementId }, userId]]) =>
          !userId
            ? of<DetailState>({ kind: 'signed-out' })
            : GUID.test(vehicleId) && GUID.test(agreementId)
              ? this.load(vehicleId, agreementId)
              : of<DetailState>({ kind: 'not-found' }),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.state.set(state));

    // The vehicle answer, only for its permissions: unreadable means no
    // action is offered (the agreement itself may still be readable).
    combineLatest([context$, this.retries.pipe(startWith(undefined))])
      .pipe(
        switchMap(([[{ vehicleId, agreementId }, userId]]) =>
          !userId || !GUID.test(vehicleId) || !GUID.test(agreementId)
            ? of(null)
            : this.api.get(vehicleId).pipe(catchError(() => of(null))),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((vehicle) => this.vehicle.set(vehicle));
  }

  protected retry(): void {
    this.retries.next();
  }

  protected askSubmit(): void {
    if (this.submit().kind === 'idle' && this.canSubmit()) {
      this.notice.set(null);
      this.submit.set({ kind: 'confirming' });
    }
  }

  protected cancelSubmitDialog(): void {
    if (this.submit().kind === 'confirming') {
      this.submit.set({ kind: 'idle' });
    }
  }

  /** Sends the confirmed submit once. */
  protected confirmSubmit(): void {
    const agreement = this.agreement();
    if (this.submit().kind !== 'confirming' || !agreement) {
      return; // Already sending: a second click sends nothing.
    }
    if (!this.canSubmit()) {
      this.submit.set({ kind: 'idle' });
      return;
    }
    const key = this.key;
    const { vehicleId, id } = agreement;
    this.submit.set({ kind: 'sending' });
    this.submitRequest = this.api.submitAgreement(vehicleId, id).subscribe({
      next: (submitted) => {
        if (key !== this.key) {
          return;
        }
        this.submitRequest = null;
        this.submit.set({ kind: 'idle' });
        this.state.set({ kind: 'loaded', agreement: submitted });
        this.notice.set({ kind: 'submitted', checked: false });
        // Read again: the agreement, and the vehicle's permissions.
        this.retries.next();
      },
      error: (cause: unknown) => {
        if (key !== this.key) {
          return;
        }
        this.submitRequest = null;
        this.submitFailed(cause, vehicleId, id);
      },
    });
  }

  private submitFailed(
    cause: unknown,
    vehicleId: string,
    agreementId: string,
  ): void {
    const failure = describeApiError(cause, {
      messages: VEHICLE_AGREEMENT_SUBMIT_ERROR_MESSAGES,
    });
    const traceId = failure.error.traceId ?? null;
    switch (failure.kind) {
      // The session moved on: the page follows the session.
      case 'session-changed':
      case 'unauthenticated':
        this.submit.set({ kind: 'idle' });
        return;
      case 'rate-limited':
        this.submit.set({ kind: 'idle' });
        this.notice.set({
          kind: 'refused',
          message: failure.message,
          traceId,
          retryable: true,
        });
        return;
      case 'unavailable':
        if (!agreementSubmitOutcomeUnknown(failure)) {
          this.submit.set({ kind: 'idle' });
          this.notice.set({
            kind: 'refused',
            message: failure.message,
            traceId,
            retryable: true,
          });
          return;
        }
        this.check(vehicleId, agreementId, traceId);
        return;
      case 'validation':
      case 'forbidden':
      case 'not-found':
      case 'conflict':
      case 'business-rule':
        // Refused: nothing changed. Shown, and everything read again.
        this.submit.set({ kind: 'idle' });
        this.notice.set({
          kind: 'refused',
          message: failure.message,
          traceId,
          retryable: false,
        });
        this.retries.next();
        return;
      default:
        // An answer this page does not know: the outcome is unknown.
        this.check(vehicleId, agreementId, traceId);
    }
  }

  /** Reads the agreement again to settle an unknown submit (never resent). */
  private check(
    vehicleId: string,
    agreementId: string,
    traceId: string | null,
  ): void {
    const key = this.key;
    this.submit.set({ kind: 'checking' });
    this.submitRequest = this.api
      .getAgreement(vehicleId, agreementId)
      .subscribe({
        next: (agreement) => {
          if (key !== this.key) {
            return;
          }
          this.submitRequest = null;
          this.submit.set({ kind: 'idle' });
          this.state.set({ kind: 'loaded', agreement });
          this.notice.set(
            agreement.status === 'DRAFT'
              ? { kind: 'still-draft', traceId }
              : { kind: 'submitted', checked: true },
          );
        },
        error: (cause: unknown) => {
          if (key !== this.key) {
            return;
          }
          this.submitRequest = null;
          const read = describeApiError(cause, {
            messages: VEHICLE_AGREEMENT_READ_MESSAGES,
          });
          this.submit.set({ kind: 'idle' });
          if (
            read.kind === 'session-changed' ||
            read.kind === 'unauthenticated'
          ) {
            return;
          }
          this.notice.set({ kind: 'unknown', traceId, message: read.message });
        },
      });
  }

  /** Reads the agreement again after an unknown outcome (a read only). */
  protected checkAgain(): void {
    const agreement = this.agreement();
    const notice = this.notice();
    if (agreement && notice?.kind === 'unknown' && !this.submitBusy()) {
      this.check(agreement.vehicleId, agreement.id, notice.traceId);
    }
  }

  private cancelSubmit(): void {
    this.submitRequest?.unsubscribe();
    this.submitRequest = null;
    this.submit.set({ kind: 'idle' });
  }

  private load(
    vehicleId: string,
    agreementId: string,
  ): Observable<DetailState> {
    const shown = this.agreement();
    const same = shown?.id === agreementId;
    return this.api.getAgreement(vehicleId, agreementId).pipe(
      map((agreement): DetailState => ({ kind: 'loaded', agreement })),
      catchError((cause: unknown) => {
        const failure = describeApiError(cause, {
          messages: VEHICLE_AGREEMENT_READ_MESSAGES,
        });
        switch (failure.kind) {
          // The session moved on: the new user's answer is read (or the app
          // goes to the login page); never show this one.
          case 'session-changed':
          case 'unauthenticated':
            return EMPTY;
          case 'not-found':
            return of<DetailState>({ kind: 'not-found' });
          case 'forbidden':
            return of<DetailState>({ kind: 'forbidden' });
          default:
            return of<DetailState>({ kind: 'failed', failure });
        }
      }),
      // Reading the same agreement again keeps it on screen meanwhile; any
      // other agreement starts from nothing.
      startWith<DetailState>(
        same && shown
          ? { kind: 'loaded', agreement: shown }
          : { kind: 'loading' },
      ),
    );
  }
}
