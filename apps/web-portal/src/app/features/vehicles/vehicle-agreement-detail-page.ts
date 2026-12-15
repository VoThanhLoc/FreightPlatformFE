import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { Location } from '@angular/common';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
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
import {
  VEHICLE_AGREEMENT_REASON_MAX_LENGTH,
  Vehicle,
  VehicleAgreement,
} from '@freight-platform/models';
import {
  bindBreadcrumbLabel,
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
  tap,
} from 'rxjs';
import {
  agreementSubmitOutcomeUnknown,
  VEHICLE_AGREEMENT_SUBMIT_ERROR_MESSAGES,
  vehicleAgreementSubmitAllowed,
} from './vehicle-agreement-create';
import {
  MY_VEHICLE_AGREEMENT_QUERY_STATE,
  myVehicleAgreementQueryParams,
  parseMyVehicleAgreementQuery,
  VEHICLE_AGREEMENT_LIST_DATA,
} from './my-vehicle-agreements-query';
import {
  parseVehicleAgreementQuery,
  VEHICLE_AGREEMENT_QUERY_STATE,
  vehicleAgreementQueryParams,
} from './vehicle-agreement-query';
import {
  summarizeVehicleAgreement,
  vehicleAgreementSections,
} from './vehicle-agreement-fields';
import {
  agreementTerminateOutcomeUnknown,
  agreementTerminateReasonError,
  describeAgreementForTermination,
  VEHICLE_AGREEMENT_TERMINATE_ERROR_MESSAGES,
  VEHICLE_AGREEMENT_TERMINATE_REASON_MESSAGE,
  vehicleAgreementTerminateRequest,
} from './vehicle-agreement-terminate';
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

/** The state of one action (submit or terminate). */
type ActionState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'confirming' }
  | { readonly kind: 'sending' }
  /** No answer to the action: the agreement is being read again. */
  | { readonly kind: 'checking' };

/** The two changes this page sends. */
export type AgreementAction = 'submit' | 'terminate';

/** What the last submit or termination came to, shown above the agreement. */
export type SubmitNotice =
  | { readonly kind: 'submitted'; readonly checked: boolean }
  /** The API answered with the terminated agreement (or a check found it so). */
  | { readonly kind: 'terminated'; readonly checked: boolean }
  /** Refused by the API (nothing changed); `message` says why. */
  | {
      readonly kind: 'refused';
      readonly message: string;
      readonly traceId: string | null;
      readonly retryable: boolean;
    }
  /** Unknown answer, and the agreement read again is still a draft. */
  | { readonly kind: 'still-draft'; readonly traceId: string | null }
  /** Unknown termination answer, and the agreement read again is not terminated. */
  | { readonly kind: 'not-terminated'; readonly traceId: string | null }
  /** Unknown answer, and the agreement could not be read again. */
  | {
      readonly kind: 'unknown';
      readonly action: AgreementAction;
      readonly traceId: string | null;
      readonly message: string;
    };

/**
 * One operating agreement of a vehicle
 * (`GET /api/vehicles/{vehicleId}/operating-agreements/{agreementId}`).
 *
 * Whether it may be read is the API's decision (the managing party, or a
 * party of the agreement): the page asks and shows the answer. Parties are
 * shown by type and id: the API returns no names.
 *
 * It is also routed under "my agreements"
 * (`/vehicle-agreements/{vehicleId}/{agreementId}`), for a party who may read
 * the agreement but not the vehicle: there it links back to that list instead
 * of the vehicle. Everything else is the same.
 *
 * Termination (`POST …/operating-agreements/{agreementId}/terminate`) is
 * offered exactly when the agreement answer says `canTerminate` for the
 * signed-in user: never derived from roles, statuses or the vehicle's
 * permissions (the API decides again on the request). It is confirmed, with
 * an optional reason, then sent once; a second click sends nothing, and it
 * never runs together with a submit. On success the agreement and vehicle are
 * read again. A refusal is shown and everything read again; a refused reason
 * keeps the dialog open on it. An unknown outcome is settled like a submit's:
 * read the agreement, never resend; while it stays unknown the action is not
 * offered.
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
    FieldError,
    LoadingState,
    PageContainer,
    ReactiveFormsModule,
    RouterLink,
    StatusTag,
    TextareaModule,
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
  protected readonly submit = signal<ActionState>({ kind: 'idle' });
  protected readonly terminate = signal<ActionState>({ kind: 'idle' });
  protected readonly notice = signal<SubmitNotice | null>(null);
  private readonly retries = new Subject<void>();
  /** The one submit, termination or check in flight (never two at once). */
  private actionRequest: Subscription | null = null;

  protected readonly reasonMaxLength = VEHICLE_AGREEMENT_REASON_MAX_LENGTH;
  protected readonly reasonId = 'fp-agreement-termination-reason';
  /** The optional termination reason, kept while the dialog is reopened. */
  protected readonly reason = new FormControl('', {
    nonNullable: true,
    validators: [Validators.maxLength(VEHICLE_AGREEMENT_REASON_MAX_LENGTH)],
  });
  private readonly reasonValue = toSignal(this.reason.valueChanges, {
    initialValue: '',
  });
  /** The API refused the reason; cleared as soon as it is edited. */
  protected readonly reasonServerError = signal<string | null>(null);
  protected readonly reasonLength = computed(() => this.reasonValue().length);
  private readonly reasonTooLong = computed(
    () => this.reasonLength() > VEHICLE_AGREEMENT_REASON_MAX_LENGTH,
  );
  protected readonly reasonError = computed(
    () =>
      this.reasonServerError() ??
      (this.reasonTooLong()
        ? VEHICLE_AGREEMENT_TERMINATE_REASON_MESSAGE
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

  /**
   * Opened under "my agreements" (`/vehicle-agreements/…`): the way back is
   * that list, never the vehicle, which the reader may not be able to open.
   */
  protected readonly fromMyAgreements =
    this.route.snapshot.data[VEHICLE_AGREEMENT_LIST_DATA] === 'mine';
  /** Back to the vehicle (its agreements tab), or to "my agreements". */
  protected readonly backLink = this.fromMyAgreements
    ? ['/vehicle-agreements']
    : ['/vehicles', this.route.snapshot.paramMap.get('vehicleId') ?? ''];
  /** The same list as the one the agreement was opened from. */
  protected readonly backQueryParams = this.fromMyAgreements
    ? myVehicleAgreementQueryParams(
        parseMyVehicleAgreementQuery(
          convertToParamMap(
            this.openedWith[MY_VEHICLE_AGREEMENT_QUERY_STATE] ?? {},
          ),
        ),
      )
    : vehicleAgreementQueryParams(
        parseVehicleAgreementQuery(
          convertToParamMap(
            this.openedWith[VEHICLE_AGREEMENT_QUERY_STATE] ?? {},
          ),
        ),
      );
  /** The vehicle page keeps its own way back to the vehicle list. */
  protected readonly backState = this.fromMyAgreements
    ? {}
    : {
        [VEHICLE_LIST_QUERY_STATE]: vehicleListQueryParams(
          parseVehicleListQuery(
            convertToParamMap(this.openedWith[VEHICLE_LIST_QUERY_STATE] ?? {}),
          ),
        ),
      };
  protected readonly backLabel = this.fromMyAgreements
    ? 'Về hợp đồng của tôi'
    : 'Về hợp đồng của phương tiện';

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
  protected readonly terminateBusy = computed(() => {
    const kind = this.terminate().kind;
    return kind === 'sending' || kind === 'checking';
  });
  /** Either action is open or in flight: the other one waits. */
  private readonly actionOpen = computed(
    () => this.submit().kind !== 'idle' || this.terminate().kind !== 'idle',
  );
  /**
   * Terminating is offered: the loaded answer says `canTerminate` for this
   * user, and no termination of it has an unknown outcome still to check.
   */
  protected readonly canTerminate = computed(() => {
    const notice = this.notice();
    return (
      this.agreement()?.canTerminate === true &&
      !(notice?.kind === 'unknown' && notice.action === 'terminate')
    );
  });
  protected readonly terminationQuestion = computed(() => {
    const agreement = this.agreement();
    return agreement ? describeAgreementForTermination(agreement) : null;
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
        this.cancelActions();
        this.notice.set(null);
        this.vehicle.set(null);
        this.reason.reset('');
        this.reasonServerError.set(null);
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

    // A refused reason stops being shown as soon as it is edited.
    this.reason.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.reasonServerError.set(null));
  }

  protected retry(): void {
    this.retries.next();
  }

  protected askSubmit(): void {
    if (!this.actionOpen() && this.canSubmit()) {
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
    this.actionRequest = this.api.submitAgreement(vehicleId, id).subscribe({
      next: (submitted) => {
        if (key !== this.key) {
          return;
        }
        this.actionRequest = null;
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
        this.actionRequest = null;
        this.submitFailed(cause, vehicleId, id);
      },
    });
  }

  protected askTerminate(): void {
    if (!this.actionOpen() && this.canTerminate()) {
      this.notice.set(null);
      this.terminate.set({ kind: 'confirming' });
    }
  }

  protected cancelTerminateDialog(): void {
    if (this.terminate().kind === 'confirming') {
      this.terminate.set({ kind: 'idle' });
    }
  }

  /** Sends the confirmed termination once, with the optional reason. */
  protected confirmTerminate(): void {
    const agreement = this.agreement();
    if (this.terminate().kind !== 'confirming' || !agreement) {
      return; // Already sending: a second click sends nothing.
    }
    if (!this.canTerminate()) {
      this.terminate.set({ kind: 'idle' });
      return;
    }
    if (this.reasonError()) {
      return; // Shown under the reason; nothing is sent.
    }
    const key = this.key;
    const { vehicleId, id } = agreement;
    const request = vehicleAgreementTerminateRequest(this.reason.value);
    this.terminate.set({ kind: 'sending' });
    this.actionRequest = this.api
      .terminateAgreement(vehicleId, id, request)
      .subscribe({
        next: (terminated) => {
          if (key !== this.key) {
            return;
          }
          this.actionRequest = null;
          this.terminate.set({ kind: 'idle' });
          this.reason.reset('');
          this.state.set({ kind: 'loaded', agreement: terminated });
          this.notice.set({ kind: 'terminated', checked: false });
          // Read again: the agreement (status, canTerminate) and the vehicle.
          this.retries.next();
        },
        error: (cause: unknown) => {
          if (key !== this.key) {
            return;
          }
          this.actionRequest = null;
          this.terminateFailed(cause, vehicleId, id);
        },
      });
  }

  private terminateFailed(
    cause: unknown,
    vehicleId: string,
    agreementId: string,
  ): void {
    const failure = describeApiError(cause, {
      messages: VEHICLE_AGREEMENT_TERMINATE_ERROR_MESSAGES,
    });
    const traceId = failure.error.traceId ?? null;
    const reasonError = agreementTerminateReasonError(failure);
    if (reasonError) {
      // The reason itself was refused (nothing changed): back to the dialog.
      this.terminate.set({ kind: 'confirming' });
      this.reasonServerError.set(reasonError);
      return;
    }
    switch (failure.kind) {
      case 'session-changed':
      case 'unauthenticated':
        this.terminate.set({ kind: 'idle' });
        return;
      case 'rate-limited':
        this.terminate.set({ kind: 'idle' });
        this.notice.set({
          kind: 'refused',
          message: failure.message,
          traceId,
          retryable: true,
        });
        return;
      case 'unavailable':
        if (!agreementTerminateOutcomeUnknown(failure)) {
          // Never reached the API (the session could not be renewed).
          this.terminate.set({ kind: 'idle' });
          this.notice.set({
            kind: 'refused',
            message: failure.message,
            traceId,
            retryable: true,
          });
          return;
        }
        this.check(vehicleId, agreementId, traceId, 'terminate');
        return;
      case 'validation':
      case 'forbidden':
      case 'not-found':
      case 'conflict':
      case 'business-rule':
        // Refused: nothing changed. Shown, and everything read again.
        this.terminate.set({ kind: 'idle' });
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
        this.check(vehicleId, agreementId, traceId, 'terminate');
    }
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
        this.check(vehicleId, agreementId, traceId, 'submit');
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
        this.check(vehicleId, agreementId, traceId, 'submit');
    }
  }

  /**
   * Reads the agreement again to settle an unknown submit or termination
   * (never resent): its status tells whether the action took effect.
   */
  private check(
    vehicleId: string,
    agreementId: string,
    traceId: string | null,
    action: AgreementAction,
  ): void {
    const key = this.key;
    const actionState = action === 'submit' ? this.submit : this.terminate;
    actionState.set({ kind: 'checking' });
    this.actionRequest = this.api
      .getAgreement(vehicleId, agreementId)
      .subscribe({
        next: (agreement) => {
          if (key !== this.key) {
            return;
          }
          this.actionRequest = null;
          actionState.set({ kind: 'idle' });
          this.state.set({ kind: 'loaded', agreement });
          this.notice.set(
            action === 'submit'
              ? agreement.status === 'DRAFT'
                ? { kind: 'still-draft', traceId }
                : { kind: 'submitted', checked: true }
              : agreement.status === 'TERMINATED'
                ? { kind: 'terminated', checked: true }
                : { kind: 'not-terminated', traceId },
          );
          if (action === 'terminate' && agreement.status === 'TERMINATED') {
            this.reason.reset('');
          }
        },
        error: (cause: unknown) => {
          if (key !== this.key) {
            return;
          }
          this.actionRequest = null;
          const read = describeApiError(cause, {
            messages: VEHICLE_AGREEMENT_READ_MESSAGES,
          });
          actionState.set({ kind: 'idle' });
          if (
            read.kind === 'session-changed' ||
            read.kind === 'unauthenticated'
          ) {
            return;
          }
          this.notice.set({
            kind: 'unknown',
            action,
            traceId,
            message: read.message,
          });
        },
      });
  }

  /** Reads the agreement again after an unknown outcome (a read only). */
  protected checkAgain(): void {
    const agreement = this.agreement();
    const notice = this.notice();
    if (agreement && notice?.kind === 'unknown' && !this.actionOpen()) {
      this.check(
        agreement.vehicleId,
        agreement.id,
        notice.traceId,
        notice.action,
      );
    }
  }

  private cancelActions(): void {
    this.actionRequest?.unsubscribe();
    this.actionRequest = null;
    this.submit.set({ kind: 'idle' });
    this.terminate.set({ kind: 'idle' });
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
