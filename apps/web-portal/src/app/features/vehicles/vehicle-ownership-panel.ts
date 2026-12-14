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
  TransferVehicleOwnershipRequest,
  VehicleOwnership,
  VehicleOwnershipErrorCodes,
  VehiclePartyType,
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
  filter,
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
import {
  OWNERSHIP_TRANSFER_ERROR_FIELDS,
  ownershipTransferOutcomeUnknown,
  toTransferOwnershipRequest,
  transferDateRange,
  validateOwnershipTransferDate,
  validateOwnershipTransferOwner,
  VEHICLE_OWNERSHIP_TRANSFER_ERROR_MESSAGES,
} from './vehicle-ownership-transfer';
import {
  OWNERSHIP_HISTORY_SCAN_MAX_PAGES,
  OWNERSHIP_HISTORY_SCAN_PAGE_SIZE,
  ownershipHistoryPageConclusion,
  OwnershipHistoryScanResult,
  scanOwnershipHistory,
} from './vehicle-ownership-history-scan';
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
  /** `key`: whose history it is (`user|vehicle`). */
  | {
      readonly kind: 'loaded';
      readonly key: string;
      readonly result: PagedResult<VehicleOwnership>;
    }
  /** 403: only the managing party reads the history; an expected restriction. */
  | { readonly kind: 'hidden' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

/**
 * Whether the whole history holds a pending record, for one `key`
 * (`user|vehicle|attempt`): being read, its answer, or a failed read.
 */
type HistoryScanState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'done'; readonly result: OwnershipHistoryScanResult }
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

/**
 * The transfer request: being filled in, confirmed, or sent (once).
 */
type TransferState =
  | { readonly kind: 'closed' }
  /**
   * `failure`: refused before anything was created (400 without a field, 429,
   * a session that could not be renewed before sending); may be sent again.
   */
  | {
      readonly kind: 'editing';
      readonly failure: ApiErrorDescription | null;
    }
  | {
      readonly kind: 'confirming';
      readonly request: TransferVehicleOwnershipRequest;
    }
  | {
      readonly kind: 'sending';
      readonly request: TransferVehicleOwnershipRequest;
    };

/** Ids of the transfer form's inputs. */
export const OWNERSHIP_TRANSFER_IDS = {
  type: 'fp-vehicle-ownership-transfer-type',
  owner: 'fp-vehicle-ownership-transfer-owner',
  date: 'fp-vehicle-ownership-transfer-date',
} as const;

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
 * covers every change: one ownership change at a time, and no status change
 * alongside.
 *
 * A transfer (`POST …/ownerships/transfers`) is offered when the vehicle
 * answer allows it (`transferAllowed`, see `vehicleOwnershipTransferAllowed`),
 * a verified owner was read and the whole history was read without a pending
 * record (a pending transfer leaves the vehicle VERIFIED, so only the history
 * tells). The new owner is given by type and id (the API offers no lookup);
 * the date is checked against the current ownership and today in UTC. It is
 * confirmed, then sent once; its outcome goes the same way as a claim's.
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
   * The vehicle answer allows requesting a transfer
   * (`vehicleOwnershipTransferAllowed`).
   */
  readonly transferAllowed = input(false);
  /** The vehicle's licence plate, named in the transfer's confirmation. */
  readonly vehicleLabel = input<string | null>(null);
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

  protected readonly transfer = signal<TransferState>({ kind: 'closed' });
  protected readonly transferForm = new FormGroup({
    ownerType: new FormControl<VehiclePartyType>('USER', { nonNullable: true }),
    ownerId: new FormControl('', { nonNullable: true }),
    transferDate: new FormControl('', { nonNullable: true }),
  });
  private readonly transferOwnerType = toSignal(
    this.transferForm.controls.ownerType.valueChanges,
    { initialValue: 'USER' as VehiclePartyType },
  );
  private readonly transferOwnerId = toSignal(
    this.transferForm.controls.ownerId.valueChanges,
    { initialValue: '' },
  );
  private readonly transferDate = toSignal(
    this.transferForm.controls.transferDate.valueChanges,
    { initialValue: '' },
  );
  /** Sending was tried: the local checks are shown from then on. */
  private readonly transferSubmitted = signal(false);
  /** The API's errors on a field: cleared as soon as the field changes. */
  private readonly transferOwnerServerError = signal<string | null>(null);
  private readonly transferDateServerError = signal<string | null>(null);
  private transferRequest: Subscription | null = null;
  protected readonly transferIds = OWNERSHIP_TRANSFER_IDS;
  protected readonly transferOwnerErrorId = fieldErrorId(
    OWNERSHIP_TRANSFER_IDS.owner,
  );
  protected readonly transferDateErrorId = fieldErrorId(
    OWNERSHIP_TRANSFER_IDS.date,
  );

  protected readonly current = signal<CurrentState>({ kind: 'loading' });
  protected readonly history = signal<HistoryState>({
    kind: 'loading',
    previous: null,
  });
  private readonly currentRetries = new Subject<void>();
  private readonly historyRetries = new Subject<void>();
  /** Whose history is on screen: another page of it may stay while loading. */
  private historyKey = '';
  /** The signed-in user's id (null: signed out). */
  private readonly userId = signal<string | null>(null);
  /** Raised by "Kiểm tra lại": the whole history is read again. */
  private readonly historyScanAttempt = signal(0);
  /** Whether the whole history holds a pending record (see `canTransfer`). */
  private readonly historyScan = signal<{
    readonly key: string;
    readonly state: HistoryScanState;
  } | null>(null);
  /** The history shown, when it is this user's and this vehicle's. */
  private readonly historyHere = computed(() => {
    const state = this.history();
    return state.kind === 'loaded' &&
      state.key === `${this.userId()}|${this.vehicleId()}`
      ? state.result
      : null;
  });
  /** What is needed to tell whether the whole history holds a pending record. */
  private readonly historyScanTarget = computed(() => {
    const userId = this.userId();
    if (!this.transferAllowed() || !userId) {
      return null;
    }
    const vehicleId = this.vehicleId();
    return {
      key: `${userId}|${vehicleId}|${this.historyScanAttempt()}`,
      vehicleId,
      // Null while the page shown is loading, failed or another vehicle's.
      result: this.historyHere(),
    };
  });
  /** The whole history's answer for this user, vehicle and attempt, if any. */
  private readonly historyScanHere = computed(() => {
    const scan = this.historyScan();
    const target = this.historyScanTarget();
    return scan && target && scan.key === target.key ? scan.state : null;
  });
  /**
   * The pending record of the whole history, if one is known: on the page
   * shown, or read with the other pages.
   */
  private readonly pendingOwnership = computed(() => {
    const shown = this.historyHere()?.items.find(
      (o) => o.status === 'PENDING_VERIFICATION',
    );
    if (shown) {
      return shown;
    }
    const scan = this.historyScanHere();
    return scan?.kind === 'done' && scan.result.kind === 'pending'
      ? scan.result.ownership
      : null;
  });
  /**
   * A pending transfer, while the owner read is verified: the owner stays
   * until the platform verifies it, so it is told next to the owner.
   */
  protected readonly pendingTransfer = computed(() => {
    const pending = this.pendingOwnership();
    if (
      !pending ||
      pending.claimType !== 'TRANSFER' ||
      this.current().kind !== 'loaded'
    ) {
      return null;
    }
    return {
      ownerType: vehicleLabelOf(VEHICLE_PARTY_TYPE_LABELS, pending.ownerType),
      ownerId: pending.ownerUserId ?? pending.ownerOrganizationId,
      date: formatVehicleDate(pending.ownershipStartDate),
    };
  });
  /**
   * Why a transfer cannot be offered yet although everything else allows it:
   * the whole history is being read, could not be read, changed while read,
   * or is too long to read. Null otherwise.
   */
  protected readonly historyScanNotice = computed(() => {
    if (
      !this.transferAllowed() ||
      this.current().kind !== 'loaded' ||
      !this.historyHere() ||
      this.pendingOwnership()
    ) {
      return null;
    }
    const scan = this.historyScanHere();
    if (!scan) {
      return null;
    }
    switch (scan.kind) {
      case 'loading':
        return { kind: 'loading' as const };
      case 'failed':
        return { kind: 'failed' as const, failure: scan.failure };
      case 'done':
        return scan.result.kind === 'inconsistent' ||
          scan.result.kind === 'too-long'
          ? { kind: scan.result.kind }
          : null;
    }
  });
  protected readonly historyScanMaxRecords =
    OWNERSHIP_HISTORY_SCAN_PAGE_SIZE * OWNERSHIP_HISTORY_SCAN_MAX_PAGES;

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
      this.transfer().kind === 'closed' &&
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
      claimTypeCode: ownership.claimType,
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
      this.transfer().kind === 'closed' &&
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
  /** The verified owner read, if any. */
  protected readonly currentOwnership = computed(() => {
    const state = this.current();
    return state.kind === 'loaded' ? state.ownership : null;
  });
  /**
   * A transfer may be requested now: the vehicle answer allows it, no other
   * ownership change is open, under way or of unknown outcome, a verified
   * owner was read, the history page shown is this vehicle's latest answer
   * (not hidden, failed or loading) without a pending record, and the whole
   * history was read without one: the page shown when it holds every record,
   * else every page (`scanOwnershipHistory`). A history that could not be
   * read whole (failed, changed while read, too long) offers no transfer.
   */
  protected readonly canTransfer = computed(() => {
    const shown = this.historyHere();
    const scan = this.historyScanHere();
    return (
      this.transferAllowed() &&
      this.claimNotice()?.kind !== 'unknown' &&
      this.claim().kind === 'closed' &&
      this.withdrawal().kind === 'closed' &&
      this.current().kind === 'loaded' &&
      this.history().kind === 'loaded' &&
      shown !== null &&
      !shown.items.some((o) => o.status === 'PENDING_VERIFICATION') &&
      scan?.kind === 'done' &&
      scan.result.kind === 'none'
    );
  });
  protected readonly transferSending = computed(
    () => this.transfer().kind === 'sending',
  );
  /** The form is shown: open and still allowed, or being confirmed or sent. */
  protected readonly transferFormShown = computed(() => {
    const kind = this.transfer().kind;
    return (
      kind === 'confirming' ||
      kind === 'sending' ||
      (kind === 'editing' && this.canTransfer())
    );
  });
  protected readonly transferFailure = computed(() => {
    const state = this.transfer();
    return state.kind === 'editing' ? state.failure : null;
  });
  protected readonly transferIsOrganization = computed(
    () => this.transferOwnerType() === 'ORGANIZATION',
  );
  /** The dates the API accepts, from the verified owner read. */
  protected readonly transferRange = computed(() => {
    const current = this.currentOwnership();
    return current
      ? transferDateRange(current.ownershipStartDate, this.today())
      : null;
  });
  protected readonly transferOwnerError = computed(() => {
    const local = this.transferSubmitted()
      ? validateOwnershipTransferOwner(
          this.transferOwnerType(),
          this.transferOwnerId(),
          this.currentOwnership(),
        )
      : null;
    return local ?? this.transferOwnerServerError();
  });
  protected readonly transferDateError = computed(() => {
    const range = this.transferRange();
    const local =
      this.transferSubmitted() && range
        ? validateOwnershipTransferDate(this.transferDate(), range)
        : null;
    return local ?? this.transferDateServerError();
  });
  /** The confirmation shown, if any: what is about to be sent. */
  protected readonly transferDialog = computed(() => {
    const state = this.transfer();
    if (state.kind !== 'confirming' && state.kind !== 'sending') {
      return null;
    }
    const request = state.request;
    const current = this.currentOwnership();
    return {
      sending: state.kind === 'sending',
      vehicle: this.vehicleLabel(),
      current: current
        ? {
            type: vehicleLabelOf(VEHICLE_PARTY_TYPE_LABELS, current.ownerType),
            id: current.ownerUserId ?? current.ownerOrganizationId,
          }
        : null,
      newType: vehicleLabelOf(VEHICLE_PARTY_TYPE_LABELS, request.newOwnerType),
      newId: request.newOwnerUserId ?? request.newOwnerOrganizationId,
      date: formatVehicleDate(request.transferDate),
    };
  });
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
    userId$
      .pipe(takeUntilDestroyed())
      .subscribe((userId) => this.userId.set(userId));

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

    // The whole history, once per user, vehicle and attempt (not again for
    // another page shown): from the page shown when it settles it, else read
    // page by page. Another user or vehicle cancels the reading; an answer
    // is only used for the key it was read for.
    toObservable(this.historyScanTarget)
      .pipe(
        filter(
          (target): target is NonNullable<typeof target> =>
            target !== null && target.key !== this.historyScan()?.key,
        ),
        switchMap((target) => {
          const shown = target.result;
          if (!shown) {
            // Wait for this vehicle's page (and stop reading another's).
            return EMPTY;
          }
          const settled = ownershipHistoryPageConclusion(shown);
          return settled
            ? of({
                key: target.key,
                state: { kind: 'done', result: settled } as HistoryScanState,
              })
            : this.loadHistoryScan(target.vehicleId).pipe(
                map((state) => ({ key: target.key, state })),
              );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((scan) => this.historyScan.set(scan));

    // Another vehicle or user: a claim of the one before must not reach it.
    combineLatest([vehicleId$, userId$])
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        this.closeClaim(true);
        this.closeWithdrawal(true);
        this.closeTransfer(true);
      });
    this.claimForm.controls.ownershipStartDate.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.claimDateServerError.set(null));
    // Another owner type or id: the API's owner error was about the previous.
    this.transferForm.controls.ownerType.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.transferOwnerServerError.set(null));
    this.transferForm.controls.ownerId.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.transferOwnerServerError.set(null));
    this.transferForm.controls.transferDate.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.transferDateServerError.set(null));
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
    } else if (this.transfer().kind === 'sending') {
      this.claimSettled.emit({
        kind: 'unknown',
        operation: 'transfer',
        traceId: null,
      });
    }
    this.closeClaim(true);
    this.closeWithdrawal(true);
    this.closeTransfer(true);
  }

  /** Opens the claim form; nothing is sent yet. */
  protected openClaim(): void {
    if (
      this.claim().kind !== 'closed' ||
      this.withdrawal().kind !== 'closed' ||
      this.transfer().kind !== 'closed' ||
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

  /** Opens the transfer form; nothing is sent yet. */
  protected openTransfer(): void {
    if (this.transfer().kind !== 'closed' || !this.canTransfer()) {
      return;
    }
    this.today.set(utcToday());
    this.transferForm.reset({
      ownerType: 'USER',
      ownerId: '',
      transferDate: '',
    });
    this.transferSubmitted.set(false);
    this.transferOwnerServerError.set(null);
    this.transferDateServerError.set(null);
    this.setTransfer({ kind: 'editing', failure: null });
  }

  protected cancelTransfer(): void {
    if (this.transfer().kind === 'editing') {
      this.closeTransfer(false);
    }
  }

  /** Checks the form and asks to confirm; nothing is sent yet. */
  protected reviewTransfer(): void {
    if (this.transfer().kind !== 'editing') {
      return;
    }
    if (!this.canTransfer()) {
      this.closeTransfer(false);
      return;
    }
    const today = utcToday();
    this.today.set(today);
    this.transferSubmitted.set(true);
    const current = this.currentOwnership();
    const { ownerType, ownerId, transferDate } =
      this.transferForm.getRawValue();
    if (
      !current ||
      validateOwnershipTransferOwner(ownerType, ownerId, current) ||
      validateOwnershipTransferDate(
        transferDate,
        transferDateRange(current.ownershipStartDate, today),
      )
    ) {
      return; // Shown on the fields.
    }
    this.setTransfer({
      kind: 'confirming',
      request: toTransferOwnershipRequest(ownerType, ownerId, transferDate),
    });
  }

  /** "Quay lại" in the confirmation: back to the form, nothing sent. */
  protected backToTransferForm(): void {
    if (this.transfer().kind === 'confirming') {
      this.setTransfer({ kind: 'editing', failure: null });
    }
  }

  /** Sends the confirmed transfer once, if it is still allowed. */
  protected confirmTransfer(): void {
    const state = this.transfer();
    if (state.kind !== 'confirming') {
      return; // Already sending: a second click sends nothing.
    }
    if (!this.canTransfer()) {
      this.closeTransfer(false);
      return;
    }
    const request = state.request;
    this.setTransfer({ kind: 'sending', request });
    this.transferRequest = this.api
      .transferOwnership(this.vehicleId(), request)
      .subscribe({
        next: (ownership) => {
          this.closeTransfer(false);
          this.claimSettled.emit({ kind: 'transferred', ownership });
        },
        error: (cause: unknown) => this.transferFailed(cause),
      });
  }

  private transferFailed(cause: unknown): void {
    const failure = describeApiError(cause, {
      messages: VEHICLE_OWNERSHIP_TRANSFER_ERROR_MESSAGES,
    });
    const traceId = failure.error.traceId;
    const field =
      OWNERSHIP_TRANSFER_ERROR_FIELDS[failure.error.errorCode ?? ''];
    switch (failure.kind) {
      // The session moved on (or ended): the page follows the session.
      case 'session-changed':
      case 'unauthenticated':
        this.closeTransfer(false);
        return;
      case 'not-found':
        this.closeTransfer(false);
        this.claimSettled.emit({ kind: 'not-found' });
        return;
      // Refused before anything was created: fixed, then sent again.
      case 'validation': {
        if (field) {
          this.transferFieldError(field, failure.message);
          return;
        }
        const errors = failure.fieldErrors;
        const owner =
          errors['newOwnerUserId'] ??
          errors['newOwnerOrganizationId'] ??
          errors['newOwnerType'] ??
          null;
        const date = errors['transferDate'] ?? null;
        this.transferOwnerServerError.set(owner);
        this.transferDateServerError.set(date);
        this.setTransfer({
          kind: 'editing',
          failure: owner || date ? null : failure,
        });
        return;
      }
      case 'rate-limited':
        this.setTransfer({ kind: 'editing', failure });
        return;
      case 'unavailable':
        if (!ownershipTransferOutcomeUnknown(failure)) {
          this.setTransfer({ kind: 'editing', failure });
          return;
        }
        this.closeTransfer(false);
        this.claimSettled.emit({
          kind: 'unknown',
          operation: 'transfer',
          traceId,
        });
        return;
      case 'business-rule':
        // The owner or the date (the current owner, or today in UTC, moved
        // on the server's side): fixed on its field, then sent again.
        if (field) {
          this.transferFieldError(field, failure.message);
          return;
        }
        break;
      case 'forbidden':
      case 'conflict':
        break;
      default:
        // An answer this panel does not know: the outcome is unknown.
        this.closeTransfer(false);
        this.claimSettled.emit({
          kind: 'unknown',
          operation: 'transfer',
          traceId,
        });
        return;
    }
    // Refused by a rule or the permissions: show why; the page reloads.
    this.closeTransfer(false);
    this.claimSettled.emit({
      kind: 'rejected',
      operation: 'transfer',
      message: failure.message,
      traceId,
    });
  }

  private transferFieldError(field: 'owner' | 'date', message: string): void {
    (field === 'owner'
      ? this.transferOwnerServerError
      : this.transferDateServerError
    ).set(message);
    this.setTransfer({ kind: 'editing', failure: null });
  }

  /** Closes the form; `cancel`: drops a request in flight (its answer too). */
  private closeTransfer(cancel: boolean): void {
    if (cancel) {
      this.transferRequest?.unsubscribe();
    }
    this.transferRequest = null;
    this.setTransfer({ kind: 'closed' });
    this.transferSubmitted.set(false);
    this.transferOwnerServerError.set(null);
    this.transferDateServerError.set(null);
  }

  private setTransfer(state: TransferState): void {
    this.transfer.set(state);
    this.syncBusy();
  }

  /** Tells the page when an ownership change starts or stops being sent. */
  private syncBusy(): void {
    const busy =
      this.claim().kind === 'sending' ||
      this.withdrawal().kind === 'sending' ||
      this.transfer().kind === 'sending';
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

  /** Reads the whole history again, after it could not be read whole. */
  protected retryHistoryScan(): void {
    const notice = this.historyScanNotice();
    if (notice && notice.kind !== 'loading' && notice.kind !== 'too-long') {
      this.historyScanAttempt.update((attempt) => attempt + 1);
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

  /** Reads the whole history (see `scanOwnershipHistory`): reads only. */
  private loadHistoryScan(vehicleId: string): Observable<HistoryScanState> {
    return scanOwnershipHistory(this.api, vehicleId).pipe(
      map((result): HistoryScanState => ({ kind: 'done', result })),
      catchError((cause: unknown) => {
        const failure = describeApiError(cause, {
          messages: VEHICLE_OWNERSHIP_READ_MESSAGES,
        });
        return failure.kind === 'session-changed' ||
          failure.kind === 'unauthenticated'
          ? EMPTY
          : of<HistoryScanState>({ kind: 'failed', failure });
      }),
      startWith<HistoryScanState>({ kind: 'loading' }),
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
      map((result): HistoryState => ({ kind: 'loaded', key, result })),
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

/**
 * The fields of one ownership record, in display order; unset ones left out.
 * In the history a TRANSFER names its owner as the new one and its start as
 * the transfer date, and a CANCELLED record (withdrawn, or the vehicle
 * decommissioned) shows when it was cancelled: its last change
 * (`updatedAt`), as nothing changes a cancelled record afterwards.
 */
function fieldsOf(
  ownership: VehicleOwnership,
  current: boolean,
): readonly OwnershipField[] {
  const transfer = !current && ownership.claimType === 'TRANSFER';
  const fields: OwnershipField[] = [
    {
      label: transfer ? 'Loại chủ sở hữu mới' : 'Loại chủ sở hữu',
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
    label: current
      ? 'Sở hữu từ ngày'
      : transfer
        ? 'Ngày chuyển nhượng'
        : 'Từ ngày',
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
  if (!current && ownership.status === 'CANCELLED') {
    fields.push({
      label: 'Hủy lúc',
      value: formatVehicleDateTime(ownership.updatedAt),
    });
  }
  return fields;
}
