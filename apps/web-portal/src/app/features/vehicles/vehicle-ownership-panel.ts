import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  model,
  OnDestroy,
  OnInit,
  output,
  signal,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import {
  takeUntilDestroyed,
  toObservable,
  toSignal,
} from '@angular/core/rxjs-interop';
import {
  ApiErrorDescription,
  describeApiError,
  VehiclesApi,
} from '@freight-platform/api';
import { AuthSession } from '@freight-platform/auth';
import {
  PagedResult,
  VehicleOwnership,
  VehicleOwnershipErrorCodes,
} from '@freight-platform/models';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FieldError,
  fieldErrorId,
  LoadingState,
  StatusSeverity,
  StatusTag,
} from '@freight-platform/ui';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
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
  formatVehicleDate,
  formatVehicleDateTime,
  VEHICLE_OWNERSHIP_CLAIM_TYPE_LABELS,
  VEHICLE_OWNERSHIP_STATUS_LABELS,
  VEHICLE_OWNERSHIP_STATUS_SEVERITIES,
  VEHICLE_PARTY_TYPE_LABELS,
  vehicleLabelOf,
} from './vehicle-labels';
import {
  ownershipClaimOutcomeUnknown,
  toClaimOwnershipRequest,
  validateOwnershipClaimDate,
  VEHICLE_OWNERSHIP_CLAIM_ERROR_MESSAGES,
  VehicleOwnershipClaimNotice,
  VehicleOwnershipClaimOutcome,
} from './vehicle-ownership-claim';
import {
  ownershipWithdrawOutcomeUnknown,
  ownershipWithdrawSummary,
  VEHICLE_OWNERSHIP_WITHDRAW_ERROR_MESSAGES,
} from './vehicle-ownership-withdrawal';
import { utcToday } from './vehicle-specification';

/** Messages of the codes these reads can answer (others: the built-in ones). */
export const VEHICLE_OWNERSHIP_READ_MESSAGES: Readonly<Record<string, string>> =
  {
    'Vehicle.NotFound':
      'Không tìm thấy phương tiện hoặc bạn không còn quyền truy cập.',
    'Vehicle.Forbidden': 'Bạn không có quyền xem thông tin sở hữu phương tiện.',
    [VehicleOwnershipErrorCodes.PagingInvalid]:
      'Trang lịch sử sở hữu được yêu cầu không hợp lệ.',
  };

type CurrentState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'loaded'; readonly ownership: VehicleOwnership }
  /** 404 `Ownership.NoVerifiedOwner`, and only that. */
  | { readonly kind: 'none' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

type HistoryState =
  /** `previous`: the page shown while another one loads. */
  | {
      readonly kind: 'loading';
      readonly previous: PagedResult<VehicleOwnership> | null;
    }
  | { readonly kind: 'loaded'; readonly result: PagedResult<VehicleOwnership> }
  /** 403: only the managing party reads the history; an expected restriction. */
  | { readonly kind: 'hidden' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

/** The claim form: closed, being filled in, or being sent (once). */
type ClaimState =
  | { readonly kind: 'closed' }
  /**
   * `failure`: refused before anything was created (400, 429, a session that
   * could not be renewed before sending); the user may send it again.
   */
  | {
      readonly kind: 'editing';
      readonly failure: ApiErrorDescription | null;
    }
  | { readonly kind: 'sending' };

/** The withdrawal of one pending record: being confirmed, or sent (once). */
type WithdrawState =
  | { readonly kind: 'closed' }
  /**
   * `failure`: refused before anything was applied (429, a session that could
   * not be renewed before sending); the user may confirm again.
   */
  | {
      readonly kind: 'confirming';
      readonly ownership: VehicleOwnership;
      readonly failure: ApiErrorDescription | null;
    }
  | { readonly kind: 'sending'; readonly ownership: VehicleOwnership };

/** Id of the claim form's date input. */
export const OWNERSHIP_CLAIM_DATE_ID = 'fp-vehicle-ownership-claim-date';

interface OwnershipField {
  readonly label: string;
  readonly value: string;
  /** An id: shown as code, wrapping anywhere. */
  readonly code?: boolean;
}

const SEVERITY_OF: Readonly<Record<string, StatusSeverity>> =
  VEHICLE_OWNERSHIP_STATUS_SEVERITIES;

/**
 * The vehicle's ownership, read-only: the verified ownership
 * (`GET …/ownerships/current`) and the ownership history
 * (`GET …/ownerships`), loaded independently of each other.
 *
 * The history is always asked for: the API reads it to the managing party only
 * and nothing in `Vehicle.permissions` tells that apart from an operator's
 * read, so a 403 simply hides it. The API returns ids, not names: owners are
 * shown by type and id. A new vehicle, user, page or retry cancels the request
 * in flight.
 *
 * Filing an ownership claim (`POST …/ownerships`) is offered only when the
 * vehicle answer allows it (`claimAllowed`, see
 * `vehicleOwnershipClaimAllowed`) and both reads confirm it: no verified owner
 * (404 `Ownership.NoVerifiedOwner`) and a loaded history without a pending or
 * verified record. A failed or refused history read never counts as "no
 * pending claim". The claim is sent once; its outcome goes to the detail page
 * (`claimSettled`), which reads the vehicle again, and with it this panel's
 * reads. An unknown outcome (network, 5xx) is never resent. While it is being
 * sent the page is told (`claimBusy`), so no status change runs alongside it;
 * a panel removed while sending reports the outcome as unknown, since
 * cancelling the request does not undo it on the server.
 *
 * A pending record of the history (a REGISTRATION claim or a TRANSFER) can be
 * withdrawn (`POST …/ownerships/{id}/withdraw`) when the vehicle answer allows
 * it (`withdrawAllowed`, see `vehicleOwnershipWithdrawAllowed`), after a
 * confirmation, once. Its outcome goes the same way as a claim's: to the page
 * (`claimSettled`), which reads the vehicle again; an unknown outcome is never
 * resent and blocks every ownership change until reconciled. `claimBusy`
 * covers both: one ownership change at a time, and no status change alongside.
 */
@Component({
  selector: 'fp-vehicle-ownership-panel',
  imports: [
    ButtonModule,
    EmptyState,
    ErrorState,
    FieldError,
    InputTextModule,
    ConfirmDialog,
    LoadingState,
    ReactiveFormsModule,
    StatusTag,
  ],
  templateUrl: './vehicle-ownership-panel.html',
  styleUrl: './vehicle-ownership-panel.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VehicleOwnershipPanel implements OnInit, OnDestroy {
  private readonly api = inject(VehiclesApi);

  readonly vehicleId = input.required<string>();
  /** The history page shown (kept by the detail page across reloads). */
  readonly historyPage = model(1);
  /** The vehicle answer allows a claim (`vehicleOwnershipClaimAllowed`). */
  readonly claimAllowed = input(false);
  /** The last claim's outcome, kept by the detail page across reloads. */
  readonly claimNotice = input<VehicleOwnershipClaimNotice | null>(null);
  /**
   * The vehicle answer allows withdrawing a pending record
   * (`vehicleOwnershipWithdrawAllowed`).
   */
  readonly withdrawAllowed = input(false);
  /**
   * A claim or a withdrawal was answered (or may have been): the detail page
   * reloads.
   */
  readonly claimSettled = output<VehicleOwnershipClaimOutcome>();
  /**
   * A claim or a withdrawal is being sent (`true`) or no longer is (`false`).
   */
  readonly claimBusy = output<boolean>();
  /** What `claimBusy` last told the page. */
  private busySent = false;
  /**
   * The user asked to reconcile an unknown claim outcome: this panel was
   * created by the reload that followed, so its reads are the latest.
   */
  readonly reconciling = input(false);
  /** "Tải lại thông tin sở hữu" was pressed on an unknown claim outcome. */
  readonly reconcileRequested = output<void>();
  /**
   * While reconciling: the current ownership and the history were both read
   * successfully (the vehicle already was, before this panel was created).
   */
  readonly reconciled = output<void>();
  /** `reconciling` when created: an earlier panel's reads never count. */
  private reconcileOnLoad = false;
  private reconciledSent = false;

  protected readonly claim = signal<ClaimState>({ kind: 'closed' });
  protected readonly claimForm = new FormGroup({
    ownershipStartDate: new FormControl('', { nonNullable: true }),
  });
  /** Today in UTC, the latest date the API accepts (refreshed on open). */
  protected readonly today = signal(utcToday());
  private readonly claimDateValue = toSignal(
    this.claimForm.controls.ownershipStartDate.valueChanges,
    { initialValue: '' },
  );
  /** Sending was tried: the local check is shown from then on. */
  private readonly claimSubmitted = signal(false);
  /** The API's 400/422 date error: cleared as soon as the date changes. */
  private readonly claimDateServerError = signal<string | null>(null);
  /** The date's error: the local check after a send attempt, else the API's. */
  protected readonly claimDateError = computed(() => {
    const local = this.claimSubmitted()
      ? validateOwnershipClaimDate(this.claimDateValue(), this.today())
      : null;
    return local ?? this.claimDateServerError();
  });
  protected readonly claimDateId = OWNERSHIP_CLAIM_DATE_ID;
  protected readonly claimDateErrorId = fieldErrorId(OWNERSHIP_CLAIM_DATE_ID);
  private claimRequest: Subscription | null = null;

  protected readonly withdrawal = signal<WithdrawState>({ kind: 'closed' });
  private withdrawRequest: Subscription | null = null;

  protected readonly current = signal<CurrentState>({ kind: 'loading' });
  protected readonly history = signal<HistoryState>({
    kind: 'loading',
    previous: null,
  });
  private readonly currentRetries = new Subject<void>();
  private readonly historyRetries = new Subject<void>();
  /** Whose history is on screen: another page of it may stay while loading. */
  private historyKey = '';

  protected readonly currentFailure = computed(() => {
    const state = this.current();
    return state.kind === 'failed' ? state.failure : null;
  });
  protected readonly currentFields = computed(() => {
    const state = this.current();
    return state.kind === 'loaded' ? fieldsOf(state.ownership, true) : null;
  });

  protected readonly historyFailure = computed(() => {
    const state = this.history();
    return state.kind === 'failed' ? state.failure : null;
  });
  /** The page on screen: the answer, or the previous one while loading. */
  protected readonly historyResult = computed(() => {
    const state = this.history();
    return state.kind === 'loaded'
      ? state.result
      : state.kind === 'loading'
        ? state.previous
        : null;
  });
  protected readonly historyBusy = computed(
    () => this.history().kind === 'loading',
  );
  /**
   * A pending record may be withdrawn now: the vehicle answer allows it, no
   * ownership change is open, under way or of unknown outcome, and the
   * history on screen is the latest answer (not a page still loading).
   */
  private readonly canWithdraw = computed(
    () =>
      this.withdrawAllowed() &&
      this.claimNotice()?.kind !== 'unknown' &&
      this.claim().kind === 'closed' &&
      this.history().kind === 'loaded',
  );
  protected readonly historyRecords = computed(() =>
    (this.historyResult()?.items ?? []).map((ownership) => ({
      id: ownership.id,
      ownership,
      withdrawable:
        ownership.status === 'PENDING_VERIFICATION' &&
        (this.canWithdraw() || this.withdrawingId() === ownership.id),
      withdrawing: this.withdrawingId() === ownership.id,
      withdrawLabel: `Thu hồi yêu cầu ${vehicleLabelOf(
        VEHICLE_OWNERSHIP_CLAIM_TYPE_LABELS,
        ownership.claimType,
      ).toLowerCase()} từ ngày ${formatVehicleDate(ownership.ownershipStartDate)}`,
      status: ownership.status,
      statusLabel: vehicleLabelOf(
        VEHICLE_OWNERSHIP_STATUS_LABELS,
        ownership.status,
      ),
      severity: SEVERITY_OF[ownership.status] ?? 'secondary',
      claimType: vehicleLabelOf(
        VEHICLE_OWNERSHIP_CLAIM_TYPE_LABELS,
        ownership.claimType,
      ),
      fields: fieldsOf(ownership, false),
    })),
  );
  /**
   * A claim may be filed now: the vehicle answer allows it, no verified owner
   * was read, and the history read (not hidden, not failed, not loading)
   * shows no pending or verified record.
   */
  protected readonly canClaim = computed(() => {
    const history = this.history();
    return (
      this.claimAllowed() &&
      // Created, or not known yet: no new claim until reconciled.
      this.claimNotice()?.kind !== 'created' &&
      this.claimNotice()?.kind !== 'unknown' &&
      // One ownership change at a time.
      this.withdrawal().kind === 'closed' &&
      this.current().kind === 'none' &&
      history.kind === 'loaded' &&
      !history.result.items.some(
        (o) => o.status === 'PENDING_VERIFICATION' || o.status === 'VERIFIED',
      )
    );
  });
  protected readonly claimSending = computed(
    () => this.claim().kind === 'sending',
  );
  /** The record whose withdrawal is being confirmed or sent. */
  private readonly withdrawingId = computed(() => {
    const state = this.withdrawal();
    return state.kind === 'closed' ? null : state.ownership.id;
  });
  /** The confirmation shown, if any. */
  protected readonly withdrawDialog = computed(() => {
    const state = this.withdrawal();
    return state.kind === 'closed'
      ? null
      : {
          summary: ownershipWithdrawSummary(state.ownership),
          sending: state.kind === 'sending',
          failure: state.kind === 'confirming' ? state.failure : null,
        };
  });
  /** The form is shown: open and still allowed, or being sent. */
  protected readonly claimFormShown = computed(() => {
    const kind = this.claim().kind;
    return kind === 'sending' || (kind === 'editing' && this.canClaim());
  });
  protected readonly claimFailure = computed(() => {
    const state = this.claim();
    return state.kind === 'editing' ? state.failure : null;
  });

  /** A page after the last one (the history got shorter, or a stale page). */
  protected readonly pastLastPage = computed(() => {
    const state = this.history();
    return (
      state.kind === 'loaded' &&
      state.result.items.length === 0 &&
      state.result.page > 1
    );
  });

  constructor() {
    const userId$ = inject(AuthSession).userChanges.pipe(
      map((user) => user?.id ?? null),
      distinctUntilChanged(),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    const vehicleId$ = toObservable(this.vehicleId).pipe(
      distinctUntilChanged(),
    );

    combineLatest([
      vehicleId$,
      userId$,
      this.currentRetries.pipe(startWith(undefined)),
    ])
      .pipe(
        switchMap(([vehicleId, userId]) =>
          // Signed out: nothing of the previous user stays on screen.
          userId
            ? this.loadCurrent(vehicleId)
            : of<CurrentState>({ kind: 'loading' }),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((state) => {
        this.current.set(state);
        this.checkReconciled();
      });

    combineLatest([
      vehicleId$,
      userId$,
      toObservable(this.historyPage).pipe(distinctUntilChanged()),
      this.historyRetries.pipe(startWith(undefined)),
    ])
      .pipe(
        switchMap(([vehicleId, userId, page]) =>
          userId
            ? this.loadHistory(vehicleId, userId, page)
            : of<HistoryState>({ kind: 'loading', previous: null }),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((state) => {
        this.history.set(state);
        this.checkReconciled();
      });

    // Another vehicle or user: a claim of the one before must not reach it.
    combineLatest([vehicleId$, userId$])
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        this.closeClaim(true);
        this.closeWithdrawal(true);
      });
    this.claimForm.controls.ownershipStartDate.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.claimDateServerError.set(null));
  }

  /**
   * Removed while a claim is being sent (the page reloaded the vehicle): the
   * request is cancelled here, but the API may have created the claim, so the
   * outcome is reported as unknown, before the page is told it is no longer
   * busy. (`ngOnDestroy` runs before the outputs are torn down.) The page
   * ignores it after another vehicle or user, as it cleared the busy state.
   */
  ngOnInit(): void {
    this.reconcileOnLoad = this.reconciling();
    this.checkReconciled();
  }

  protected requestReconcile(): void {
    if (this.claimNotice()?.kind === 'unknown') {
      this.reconcileRequested.emit();
    }
  }

  /**
   * Reports a reconciliation once both reads answered: an owner or 404
   * `Ownership.NoVerifiedOwner`, and a history page. A refusal (403), a
   * failure or a read still loading proves nothing, so nothing is reported.
   */
  private checkReconciled(): void {
    const current = this.current().kind;
    if (
      this.reconcileOnLoad &&
      !this.reconciledSent &&
      (current === 'loaded' || current === 'none') &&
      this.history().kind === 'loaded'
    ) {
      this.reconciledSent = true;
      this.reconciled.emit();
    }
  }

  ngOnDestroy(): void {
    if (this.claim().kind === 'sending') {
      this.claimSettled.emit({
        kind: 'unknown',
        operation: 'claim',
        traceId: null,
      });
    } else if (this.withdrawal().kind === 'sending') {
      this.claimSettled.emit({
        kind: 'unknown',
        operation: 'withdraw',
        traceId: null,
      });
    }
    this.closeClaim(true);
    this.closeWithdrawal(true);
  }

  /** Opens the claim form; nothing is sent yet. */
  protected openClaim(): void {
    if (
      this.claim().kind !== 'closed' ||
      this.withdrawal().kind !== 'closed' ||
      !this.canClaim()
    ) {
      return;
    }
    this.today.set(utcToday());
    this.claimForm.reset({ ownershipStartDate: '' });
    this.claimSubmitted.set(false);
    this.claimDateServerError.set(null);
    this.setClaim({ kind: 'editing', failure: null });
  }

  protected cancelClaim(): void {
    if (this.claim().kind === 'editing') {
      this.closeClaim(false);
    }
  }

  /** Sends the claim once, if the date is valid and it is still allowed. */
  protected submitClaim(): void {
    if (this.claim().kind !== 'editing') {
      return; // Already sending: a second click sends nothing.
    }
    if (!this.canClaim()) {
      this.closeClaim(false);
      return;
    }
    const today = utcToday();
    this.today.set(today);
    this.claimSubmitted.set(true);
    const date = this.claimForm.controls.ownershipStartDate.value;
    if (validateOwnershipClaimDate(date, today)) {
      return; // Shown on the field (`claimDateError`).
    }
    this.setClaim({ kind: 'sending' });
    this.claimRequest = this.api
      .claimOwnership(this.vehicleId(), toClaimOwnershipRequest(date))
      .subscribe({
        next: (ownership) => {
          this.closeClaim(false);
          this.claimSettled.emit({ kind: 'created', ownership });
        },
        error: (cause: unknown) => this.claimFailed(cause),
      });
  }

  private claimFailed(cause: unknown): void {
    const failure = describeApiError(cause, {
      messages: VEHICLE_OWNERSHIP_CLAIM_ERROR_MESSAGES,
    });
    const traceId = failure.error.traceId;
    switch (failure.kind) {
      // The session moved on (or ended): the page follows the session.
      case 'session-changed':
      case 'unauthenticated':
        this.closeClaim(false);
        return;
      case 'not-found':
        this.closeClaim(false);
        this.claimSettled.emit({ kind: 'not-found' });
        return;
      // Refused before anything was created: may be sent again.
      case 'validation': {
        // On the date when the API names it; the general message otherwise.
        const dateError = failure.fieldErrors['ownershipStartDate'] ?? null;
        this.claimDateServerError.set(dateError);
        this.setClaim({ kind: 'editing', failure: dateError ? null : failure });
        return;
      }
      case 'rate-limited':
        this.setClaim({ kind: 'editing', failure });
        return;
      case 'unavailable':
        if (!ownershipClaimOutcomeUnknown(failure)) {
          this.setClaim({ kind: 'editing', failure });
          return;
        }
        this.closeClaim(false);
        this.claimSettled.emit({
          kind: 'unknown',
          operation: 'claim',
          traceId,
        });
        return;
      case 'business-rule':
        // The date (today in UTC moved on the server's side): fix and resend.
        if (
          failure.error.errorCode === VehicleOwnershipErrorCodes.StartInFuture
        ) {
          this.claimDateServerError.set(failure.message);
          this.setClaim({ kind: 'editing', failure: null });
          return;
        }
        break;
      case 'forbidden':
      case 'conflict':
        break;
      default:
        // An answer this panel does not know: the outcome is unknown.
        this.closeClaim(false);
        this.claimSettled.emit({
          kind: 'unknown',
          operation: 'claim',
          traceId,
        });
        return;
    }
    // Refused by a rule or the permissions: show why; the page reloads.
    this.closeClaim(false);
    this.claimSettled.emit({
      kind: 'rejected',
      operation: 'claim',
      message: failure.message,
      traceId,
    });
  }

  /** Closes the form; `cancel`: drops a request in flight (its answer too). */
  private closeClaim(cancel: boolean): void {
    if (cancel) {
      this.claimRequest?.unsubscribe();
    }
    this.claimRequest = null;
    this.setClaim({ kind: 'closed' });
    this.claimSubmitted.set(false);
    this.claimDateServerError.set(null);
  }

  /** Sets the form's state, telling the page when sending starts or ends. */
  private setClaim(state: ClaimState): void {
    this.claim.set(state);
    this.syncBusy();
  }

  /** Asks to confirm the withdrawal of a pending record; nothing is sent yet. */
  protected askWithdraw(ownership: VehicleOwnership): void {
    if (
      this.withdrawal().kind !== 'closed' ||
      !this.canWithdraw() ||
      ownership.status !== 'PENDING_VERIFICATION'
    ) {
      return;
    }
    this.setWithdrawal({ kind: 'confirming', ownership, failure: null });
  }

  protected cancelWithdraw(): void {
    if (this.withdrawal().kind === 'confirming') {
      this.closeWithdrawal(false);
    }
  }

  /** Sends the confirmed withdrawal once, if it is still allowed. */
  protected confirmWithdraw(): void {
    const state = this.withdrawal();
    if (state.kind !== 'confirming') {
      return; // Already sending: a second click sends nothing.
    }
    const ownership = state.ownership;
    // Still offered by the answers on screen (vehicle, history).
    const history = this.history();
    if (
      !this.canWithdraw() ||
      history.kind !== 'loaded' ||
      !history.result.items.some(
        (o) => o.id === ownership.id && o.status === 'PENDING_VERIFICATION',
      )
    ) {
      this.closeWithdrawal(false);
      return;
    }
    this.setWithdrawal({ kind: 'sending', ownership });
    this.withdrawRequest = this.api
      .withdrawOwnership(this.vehicleId(), ownership.id)
      .subscribe({
        next: (withdrawn) => {
          this.closeWithdrawal(false);
          this.claimSettled.emit({ kind: 'withdrawn', ownership: withdrawn });
        },
        error: (cause: unknown) => this.withdrawFailed(ownership, cause),
      });
  }

  private withdrawFailed(ownership: VehicleOwnership, cause: unknown): void {
    const failure = describeApiError(cause, {
      messages: VEHICLE_OWNERSHIP_WITHDRAW_ERROR_MESSAGES,
    });
    const traceId = failure.error.traceId;
    switch (failure.kind) {
      // The session moved on (or ended): the page follows the session.
      case 'session-changed':
      case 'unauthenticated':
        this.closeWithdrawal(false);
        return;
      case 'not-found':
        // The record is not on this vehicle: refused; the page reloads.
        if (failure.error.errorCode === VehicleOwnershipErrorCodes.NotFound) {
          break;
        }
        this.closeWithdrawal(false);
        this.claimSettled.emit({ kind: 'not-found' });
        return;
      // Refused before anything was applied: may be confirmed again.
      case 'rate-limited':
        this.setWithdrawal({ kind: 'confirming', ownership, failure });
        return;
      case 'unavailable':
        if (!ownershipWithdrawOutcomeUnknown(failure)) {
          this.setWithdrawal({ kind: 'confirming', ownership, failure });
          return;
        }
        this.closeWithdrawal(false);
        this.claimSettled.emit({
          kind: 'unknown',
          operation: 'withdraw',
          traceId,
        });
        return;
      case 'validation':
      case 'forbidden':
      case 'conflict':
      case 'business-rule':
        break;
      default:
        // An answer this panel does not know: the outcome is unknown.
        this.closeWithdrawal(false);
        this.claimSettled.emit({
          kind: 'unknown',
          operation: 'withdraw',
          traceId,
        });
        return;
    }
    // Refused by a rule or the permissions: show why; the page reloads.
    this.closeWithdrawal(false);
    this.claimSettled.emit({
      kind: 'rejected',
      operation: 'withdraw',
      message: failure.message,
      traceId,
    });
  }

  /** Closes the confirmation; `cancel`: drops a request in flight (its answer too). */
  private closeWithdrawal(cancel: boolean): void {
    if (cancel) {
      this.withdrawRequest?.unsubscribe();
    }
    this.withdrawRequest = null;
    this.setWithdrawal({ kind: 'closed' });
  }

  private setWithdrawal(state: WithdrawState): void {
    this.withdrawal.set(state);
    this.syncBusy();
  }

  /** Tells the page when a claim or a withdrawal starts or stops being sent. */
  private syncBusy(): void {
    const busy =
      this.claim().kind === 'sending' || this.withdrawal().kind === 'sending';
    if (busy !== this.busySent) {
      this.busySent = busy;
      this.claimBusy.emit(busy);
    }
  }

  protected retryCurrent(): void {
    // Only from the error shown: a second click must not ask twice.
    if (this.current().kind === 'failed') {
      this.currentRetries.next();
    }
  }

  protected retryHistory(): void {
    if (this.history().kind === 'failed') {
      this.historyRetries.next();
    }
  }

  protected goToPage(page: number): void {
    if (!this.historyBusy() && page >= 1 && page !== this.historyPage()) {
      this.historyPage.set(page);
    }
  }

  private loadCurrent(vehicleId: string): Observable<CurrentState> {
    return this.api.currentOwnership(vehicleId).pipe(
      map((ownership): CurrentState => ({ kind: 'loaded', ownership })),
      catchError((cause: unknown) => {
        const failure = describeApiError(cause, {
          messages: VEHICLE_OWNERSHIP_READ_MESSAGES,
        });
        switch (failure.kind) {
          // The session moved on: the page follows the session.
          case 'session-changed':
          case 'unauthenticated':
            return EMPTY;
          case 'forbidden':
            return of<CurrentState>({ kind: 'forbidden' });
          case 'not-found':
            // No verified owner yet; any other 404 is a failure.
            return failure.error.errorCode ===
              VehicleOwnershipErrorCodes.NoVerifiedOwner
              ? of<CurrentState>({ kind: 'none' })
              : of<CurrentState>({ kind: 'failed', failure });
          default:
            return of<CurrentState>({ kind: 'failed', failure });
        }
      }),
      startWith<CurrentState>({ kind: 'loading' }),
    );
  }

  private loadHistory(
    vehicleId: string,
    userId: string,
    page: number,
  ): Observable<HistoryState> {
    // Only another page of the same history stays shown while loading; never
    // another vehicle’s or user’s.
    const key = `${userId}|${vehicleId}`;
    const previous = key === this.historyKey ? this.historyResult() : null;
    this.historyKey = key;
    return this.api.ownershipHistory(vehicleId, page > 1 ? { page } : {}).pipe(
      map((result): HistoryState => ({ kind: 'loaded', result })),
      catchError((cause: unknown) => {
        const failure = describeApiError(cause, {
          messages: VEHICLE_OWNERSHIP_READ_MESSAGES,
        });
        switch (failure.kind) {
          case 'session-changed':
          case 'unauthenticated':
            return EMPTY;
          case 'forbidden':
            return of<HistoryState>({ kind: 'hidden' });
          default:
            return of<HistoryState>({ kind: 'failed', failure });
        }
      }),
      startWith<HistoryState>({ kind: 'loading', previous }),
    );
  }
}

/** The fields of one ownership record, in display order; unset ones left out. */
function fieldsOf(
  ownership: VehicleOwnership,
  current: boolean,
): readonly OwnershipField[] {
  const fields: OwnershipField[] = [
    {
      label: 'Loại chủ sở hữu',
      value: vehicleLabelOf(VEHICLE_PARTY_TYPE_LABELS, ownership.ownerType),
    },
  ];
  if (ownership.ownerUserId) {
    fields.push({
      label: 'Mã người dùng',
      value: ownership.ownerUserId,
      code: true,
    });
  }
  if (ownership.ownerOrganizationId) {
    fields.push({
      label: 'Mã tổ chức',
      value: ownership.ownerOrganizationId,
      code: true,
    });
  }
  if (current) {
    fields.push({
      label: 'Hình thức',
      value: vehicleLabelOf(
        VEHICLE_OWNERSHIP_CLAIM_TYPE_LABELS,
        ownership.claimType,
      ),
    });
  }
  fields.push({
    label: current ? 'Sở hữu từ ngày' : 'Từ ngày',
    value: formatVehicleDate(ownership.ownershipStartDate),
  });
  if (ownership.ownershipEndDate) {
    fields.push({
      label: 'Đến ngày',
      value: formatVehicleDate(ownership.ownershipEndDate),
    });
  }
  if (ownership.verifiedAt) {
    fields.push({
      label: ownership.status === 'REJECTED' ? 'Từ chối lúc' : 'Xác minh lúc',
      value: formatVehicleDateTime(ownership.verifiedAt),
    });
  }
  if (ownership.rejectionReason) {
    fields.push({ label: 'Lý do từ chối', value: ownership.rejectionReason });
  }
  if (ownership.supportingDocumentId) {
    fields.push({
      label: 'Mã giấy tờ chứng minh',
      value: ownership.supportingDocumentId,
      code: true,
    });
  }
  if (!current) {
    fields.push({
      label: 'Tạo lúc',
      value: formatVehicleDateTime(ownership.createdAt),
    });
  }
  return fields;
}
