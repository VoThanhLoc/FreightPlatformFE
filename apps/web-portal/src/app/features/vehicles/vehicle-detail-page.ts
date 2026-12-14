import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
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
import { Vehicle, VehiclePermissions } from '@freight-platform/models';
import { vehicleAllows } from '@freight-platform/permissions';
import {
  bindBreadcrumbLabel,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  PageContainer,
  StatusSeverity,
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
  formatMeasure,
  formatVehicleDateTime,
  SPECIAL_VEHICLE_TYPE_LABELS,
  TRAILER_TYPE_LABELS,
  TRANSMISSION_TYPE_LABELS,
  VEHICLE_OWNERSHIP_STATE_LABELS,
  VEHICLE_OWNERSHIP_STATE_SEVERITIES,
  VEHICLE_RELATION_LABELS,
  VEHICLE_STATUS_LABELS,
  VEHICLE_STATUS_SEVERITIES,
  vehicleLabelOf,
} from './vehicle-labels';
import {
  parseVehicleAgreementQuery,
  parseVehicleDetailTab,
  VEHICLE_AGREEMENT_QUERY_STATE,
  VehicleAgreementPageQuery,
  vehicleAgreementQueryParams,
} from './vehicle-agreement-query';
import { vehicleAgreementCreateAllowed } from './vehicle-agreement-create';
import { VehicleAgreementsPanel } from './vehicle-agreements-panel';
import {
  parseVehicleListQuery,
  VEHICLE_LIST_QUERY_STATE,
  vehicleListQueryParams,
} from './vehicle-list-query';
import {
  vehicleMasterData,
  VehicleMasterDataState,
  vehicleTypeNames,
} from './vehicle-master-data';
import {
  vehicleOwnershipClaimAllowed,
  VehicleOwnershipClaimNotice,
  VehicleOwnershipClaimOutcome,
} from './vehicle-ownership-claim';
import { VehicleOwnershipPanel } from './vehicle-ownership-panel';
import { vehicleOwnershipWithdrawAllowed } from './vehicle-ownership-withdrawal';
import { vehicleOwnershipTransferAllowed } from './vehicle-ownership-transfer';
import { VehicleSavedNotice } from './vehicle-saved-notice';
import {
  VEHICLE_STATUS_ERROR_MESSAGES,
  VehicleStatusAction,
  vehicleStatusActions,
  vehicleStatusChangeSummary,
  vehicleStatusOutcomeUnknown,
} from './vehicle-status-actions';

/** Static heading while the vehicle is not (yet) known. */
export const VEHICLE_DETAIL_HEADING = 'Chi tiết phương tiện';

/** The API routes `{vehicleId:guid}`: anything else can never be a vehicle. */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type DetailState =
  /** Nobody is signed in (e.g. while sign-out finishes): nothing is shown. */
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'loaded'; readonly vehicle: Vehicle }
  /** 404 (or an id that is not a GUID): no such vehicle, or no relation to it. */
  | { readonly kind: 'not-found' }
  /** 403: related to the vehicle, but without the permission to read it. */
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

/** The status change being confirmed or sent, if any. */
type StatusMutation =
  | { readonly kind: 'idle' }
  | { readonly kind: 'confirming'; readonly action: VehicleStatusAction }
  | { readonly kind: 'running'; readonly action: VehicleStatusAction }
  /**
   * Refused before it was applied (429, or the session could not be renewed
   * before sending): the dialog stays open and the user may confirm again.
   */
  | {
      readonly kind: 'failed';
      readonly action: VehicleStatusAction;
      readonly failure: ApiErrorDescription;
    };

/** What the last status change came to, shown above the vehicle. */
type StatusNotice =
  | { readonly kind: 'changed'; readonly target: VehicleStatusAction }
  /** The API refused it (403, 409, 422, 400): the vehicle was reloaded. */
  | {
      readonly kind: 'rejected';
      readonly message: string;
      readonly traceId: string | null;
    }
  /** No answer says whether it was applied: never sent again; reload to see. */
  | { readonly kind: 'unknown'; readonly traceId: string | null };

interface DetailField {
  readonly label: string;
  /** `null`: not recorded. */
  readonly value: string | null;
  readonly code?: boolean;
  readonly status?: {
    readonly code: string;
    readonly severity: StatusSeverity;
  };
}

/** Types a section's fields (each field may leave out the optional ones). */
const fields = (list: DetailField[]): readonly DetailField[] => list;

const SEVERITY_OF_STATUS: Readonly<Record<string, StatusSeverity>> =
  VEHICLE_STATUS_SEVERITIES;
const SEVERITY_OF_OWNERSHIP: Readonly<Record<string, StatusSeverity>> =
  VEHICLE_OWNERSHIP_STATE_SEVERITIES;

/**
 * One vehicle (`GET /api/vehicles/{id}`). The changes offered are Edit and
 * the status changes, each only when the vehicle's own `permissions`
 * (computed by the API for the caller) allow it and it is not decommissioned
 * (see `vehicleStatusActions`); never from the relation or a role. The API
 * still decides on every request. It names no owner: the vehicle DTO has none.
 *
 * A status change is confirmed first and sent once. After it the vehicle is
 * read again from the API, so its status and permissions are the server's;
 * when its outcome is unknown (network failure, 5xx) it is never resent: the
 * user reloads the vehicle instead.
 *
 * A new id, user or retry cancels the request in flight, and the previous
 * vehicle is cleared at once, so another vehicle's (or another user's) data
 * can never show under this URL.
 */
@Component({
  selector: 'fp-vehicle-detail-page',
  imports: [
    ButtonModule,
    ConfirmDialog,
    EmptyState,
    ErrorState,
    LoadingState,
    PageContainer,
    RouterLink,
    StatusTag,
    VehicleAgreementsPanel,
    VehicleOwnershipPanel,
  ],
  templateUrl: './vehicle-detail-page.html',
  styleUrl: './vehicle-detail-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VehicleDetailPage {
  private readonly api = inject(VehiclesApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  /**
   * The tab and the agreement list, as kept in the URL (`?tab=agreements`
   * with `agreementStatus` and `agreementPage`): Back and a link from an
   * agreement come back to the same list.
   */
  private readonly queryParams = toSignal(this.route.queryParamMap, {
    requireSync: true,
  });
  protected readonly agreementQuery = computed(
    () => parseVehicleAgreementQuery(this.queryParams()),
    { equal: (a, b) => a.status === b.status && a.page === b.page },
  );

  protected readonly statusMutation = signal<StatusMutation>({ kind: 'idle' });
  protected readonly statusNotice = signal<StatusNotice | null>(null);
  /** Bumped when the vehicle or user changes: answers from before are dropped. */
  private statusEpoch = 0;
  private statusRequest: Subscription | null = null;
  /**
   * The ownership history page shown: kept while this vehicle reloads (after
   * a status change), back to 1 for another vehicle or user.
   */
  protected readonly ownershipHistoryPage = signal(1);
  /**
   * What the last ownership change (a claim or a withdrawal) came to: kept
   * here because the vehicle is read again after it, which recreates the
   * ownership panel.
   */
  protected readonly ownershipClaimNotice =
    signal<VehicleOwnershipClaimNotice | null>(null);
  /**
   * An ownership claim or withdrawal is being sent: no status change may start meanwhile
   * (its reload would remove the panel and lose the claim's answer). Cleared
   * for another vehicle or user.
   */
  protected readonly ownershipClaimBusy = signal(false);
  /**
   * The user asked to reconcile an unknown claim outcome and the vehicle is
   * being read again: the panel created after it reports when its reads
   * establish the state (`ownershipReconciled`). Until then the outcome stays
   * unknown and no claim is offered; an automatic reload never clears it.
   */
  protected readonly ownershipReconciling = signal(false);

  protected readonly state = signal<DetailState>({ kind: 'loading' });
  protected readonly masterData = signal<VehicleMasterDataState>({
    kind: 'loading',
  });
  private readonly retries = new Subject<void>();
  private readonly masterDataRetries = new Subject<void>();

  /**
   * The list this page was opened from (its query, from the navigation
   * state), re-read through the list's own parser so nothing else gets in.
   */
  protected readonly listQueryParams = vehicleListQueryParams(
    parseVehicleListQuery(
      convertToParamMap(
        // The navigation under way (in-app), else the history entry (reload).
        (
          (inject(Router).currentNavigation()?.extras.state ??
            inject(Location).getState()) as Record<string, unknown> | null
        )?.[VEHICLE_LIST_QUERY_STATE] ?? {},
      ),
    ),
  );

  protected readonly vehicle = computed(() => {
    const state = this.state();
    return state.kind === 'loaded' ? state.vehicle : null;
  });
  protected readonly failure = computed(() => {
    const state = this.state();
    return state.kind === 'failed' ? state.failure : null;
  });
  protected readonly masterDataFailure = computed(() => {
    const state = this.masterData();
    return state.kind === 'failed' ? state.failure : null;
  });
  /**
   * The agreements tab is offered: this answer grants VEHICLES.AGREEMENT.READ
   * (never inferred from the relation, roles or agreements). Which agreements
   * are listed is still the API's decision.
   */
  protected readonly canReadAgreements = computed(() => {
    const vehicle = this.vehicle();
    return (
      !!vehicle && vehicleAllows(vehicle, VehiclePermissions.AgreementRead)
    );
  });
  /** The agreements tab is shown (asked for in the URL, and offered). */
  protected readonly agreementsShown = computed(
    () =>
      this.canReadAgreements() &&
      parseVehicleDetailTab(this.queryParams()) === 'agreements',
  );
  /** The agreements tab's link: the list in the URL, if any. */
  protected readonly agreementsTabParams = computed(() =>
    vehicleAgreementQueryParams(this.agreementQuery()),
  );
  /**
   * Creating an agreement is offered: this answer grants
   * VEHICLES.AGREEMENT.MANAGE, the vehicle is not decommissioned and its
   * ownership is VERIFIED (see `vehicleAgreementCreateAllowed`). The create
   * page reads the verified owner itself; the API decides again.
   */
  protected readonly canCreateAgreement = computed(() =>
    vehicleAgreementCreateAllowed(this.vehicle()),
  );
  /** The create page's way back: this list, and the vehicle list. */
  protected readonly createAgreementState = computed(() => ({
    ...this.editState,
    [VEHICLE_AGREEMENT_QUERY_STATE]: this.agreementsTabParams(),
  }));
  /** The caller may edit this vehicle now (from this answer's permissions). */
  protected readonly canEdit = computed(() => {
    const vehicle = this.vehicle();
    return (
      !!vehicle &&
      vehicle.status !== 'DECOMMISSIONED' &&
      vehicleAllows(vehicle, VehiclePermissions.VehicleManage)
    );
  });
  /**
   * The status changes offered (from this answer's status and permissions);
   * none while a change's outcome is unknown, until the vehicle is reloaded.
   */
  protected readonly statusActions = computed(() => {
    const vehicle = this.vehicle();
    return !vehicle || this.statusNotice()?.kind === 'unknown'
      ? []
      : vehicleStatusActions(vehicle);
  });
  /**
   * The vehicle answer allows filing an ownership claim (permissions, status,
   * ownership status), and no status change is under way or of unknown
   * outcome (until the vehicle is reloaded); the panel adds what its own
   * reads show.
   */
  protected readonly canClaimOwnership = computed(
    () =>
      this.statusMutation().kind === 'idle' &&
      this.statusNotice()?.kind !== 'unknown' &&
      vehicleOwnershipClaimAllowed(this.vehicle()),
  );
  /**
   * The vehicle answer allows withdrawing a pending ownership record
   * (permissions, status), and no status change is under way or of unknown
   * outcome; the panel adds what its history shows.
   */
  protected readonly canWithdrawOwnership = computed(
    () =>
      this.statusMutation().kind === 'idle' &&
      this.statusNotice()?.kind !== 'unknown' &&
      vehicleOwnershipWithdrawAllowed(this.vehicle()),
  );
  /**
   * The vehicle answer allows requesting an ownership transfer (permissions,
   * status, a verified owner), and no status change is under way or of
   * unknown outcome; the panel adds what its reads show (the owner, no
   * pending record).
   */
  protected readonly canTransferOwnership = computed(
    () =>
      this.statusMutation().kind === 'idle' &&
      this.statusNotice()?.kind !== 'unknown' &&
      vehicleOwnershipTransferAllowed(this.vehicle()),
  );
  /** The dialog's action, while one is being confirmed or sent. */
  protected readonly statusDialog = computed(() => {
    const mutation = this.statusMutation();
    const vehicle = this.vehicle();
    return mutation.kind === 'idle' || !vehicle
      ? null
      : {
          action: mutation.action,
          summary: vehicleStatusChangeSummary(
            vehicle.status,
            mutation.action.target,
          ),
          running: mutation.kind === 'running',
          failure: mutation.kind === 'failed' ? mutation.failure : null,
        };
  });
  /** The navigation state for the edit page: the list to come back to. */
  protected readonly editState = {
    [VEHICLE_LIST_QUERY_STATE]: this.listQueryParams,
  };
  /** The edit page just saved this vehicle (shown once, in memory only). */
  protected readonly saved = signal(
    inject(VehicleSavedNotice).take(
      this.route.snapshot.paramMap.get('vehicleId') ?? '',
    ),
  );

  protected readonly heading = computed(
    () => this.vehicle()?.licensePlate ?? VEHICLE_DETAIL_HEADING,
  );

  protected readonly view = computed(() => {
    const vehicle = this.vehicle();
    if (!vehicle) {
      return null;
    }
    const masterData = this.masterData();
    const names = vehicleTypeNames(
      masterData.kind === 'loaded' ? masterData.data : null,
    );
    const label = (
      labels: Readonly<Record<string, string>>,
      code: string | null,
    ) => (code === null ? null : vehicleLabelOf(labels, code));
    const measure = (value: number | null, unit: string) =>
      value === null ? null : formatMeasure(value, unit);
    return {
      general: fields([
        { label: 'Mã xe', value: vehicle.vehicleCode, code: true },
        { label: 'Biển số', value: vehicle.licensePlate },
        { label: 'Loại xe', value: names.vehicleType(vehicle.vehicleType) },
        {
          label: 'Loại thùng',
          value: vehicle.bodyType ? names.bodyType(vehicle.bodyType) : null,
        },
        {
          label: 'Trạng thái',
          value: vehicleLabelOf(VEHICLE_STATUS_LABELS, vehicle.status),
          status: {
            code: vehicle.status,
            severity: SEVERITY_OF_STATUS[vehicle.status] ?? 'secondary',
          },
        },
        {
          label: 'Xác minh sở hữu',
          value: vehicleLabelOf(
            VEHICLE_OWNERSHIP_STATE_LABELS,
            vehicle.ownershipStatus,
          ),
          status: {
            code: vehicle.ownershipStatus,
            severity:
              SEVERITY_OF_OWNERSHIP[vehicle.ownershipStatus] ?? 'secondary',
          },
        },
        {
          label: 'Quan hệ của bạn',
          value: vehicleLabelOf(VEHICLE_RELATION_LABELS, vehicle.relation),
        },
        { label: 'Ngày tạo', value: formatVehicleDateTime(vehicle.createdAt) },
        {
          label: 'Cập nhật lần cuối',
          value: formatVehicleDateTime(vehicle.updatedAt),
        },
      ]),
      specification: fields([
        { label: 'Hãng sản xuất', value: vehicle.manufacturer },
        { label: 'Mẫu xe', value: vehicle.model },
        {
          label: 'Năm sản xuất',
          value:
            vehicle.manufactureYear === null
              ? null
              : String(vehicle.manufactureYear),
        },
        { label: 'Màu sơn', value: vehicle.color },
        {
          label: 'Hộp số',
          value: label(TRANSMISSION_TYPE_LABELS, vehicle.transmissionType),
        },
        {
          label: 'Loại xe chuyên dùng',
          value: label(SPECIAL_VEHICLE_TYPE_LABELS, vehicle.specialVehicleType),
        },
      ]),
      dimensions: fields([
        {
          label: 'Khối lượng toàn bộ thiết kế',
          value: measure(vehicle.designGrossWeight, 'kg'),
        },
        { label: 'Tải trọng', value: measure(vehicle.payloadCapacity, 'kg') },
        { label: 'Chiều dài', value: measure(vehicle.length, 'm') },
        { label: 'Chiều rộng', value: measure(vehicle.width, 'm') },
        { label: 'Chiều cao', value: measure(vehicle.height, 'm') },
        { label: 'Thể tích thùng', value: measure(vehicle.volume, 'm³') },
      ]),
      trailer: fields([
        { label: 'Có rơ moóc', value: vehicle.hasTrailer ? 'Có' : 'Không' },
        // Only meaningful with a trailer (the API requires both then).
        ...(vehicle.hasTrailer
          ? [
              {
                label: 'Loại rơ moóc',
                value: label(TRAILER_TYPE_LABELS, vehicle.trailerType),
              },
              {
                label: 'Khối lượng rơ moóc',
                value: measure(vehicle.trailerGrossWeight, 'kg'),
              },
            ]
          : []),
      ]),
    };
  });

  /** The page's four sections, in order. */
  protected readonly sections = computed(() => {
    const view = this.view();
    return view
      ? [
          { id: 'general', title: 'Thông tin chung', fields: view.general },
          {
            id: 'specification',
            title: 'Thông số xe',
            fields: view.specification,
          },
          {
            id: 'dimensions',
            title: 'Khối lượng và kích thước',
            fields: view.dimensions,
          },
          { id: 'trailer', title: 'Rơ moóc', fields: view.trailer },
        ]
      : [];
  });

  constructor() {
    bindBreadcrumbLabel(() => this.vehicle()?.licensePlate);

    const userId$ = inject(AuthSession).userChanges.pipe(
      map((user) => user?.id ?? null),
      distinctUntilChanged(),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    let loads = 0;
    let shown = '';
    inject(DestroyRef).onDestroy(() => this.statusRequest?.unsubscribe());
    combineLatest([
      this.route.paramMap.pipe(
        map((params) => params.get('vehicleId') ?? ''),
        distinctUntilChanged(),
      ),
      userId$,
      this.retries.pipe(startWith(undefined)),
    ])
      .pipe(
        // Another vehicle, user or reload: the saved notice was for before.
        tap(([vehicleId, userId]) => {
          if (loads++ > 0) {
            this.saved.set(false);
          }
          // Another vehicle or user (not a reload): a status change of the
          // one before must not reach this page.
          const key = `${userId ?? ''}|${vehicleId}`;
          if (key !== shown) {
            shown = key;
            this.cancelStatusChange();
            this.ownershipHistoryPage.set(1);
            this.ownershipClaimNotice.set(null);
            this.ownershipClaimBusy.set(false);
            this.ownershipReconciling.set(false);
          }
        }),
        switchMap(([vehicleId, userId]) =>
          !userId
            ? of<DetailState>({ kind: 'signed-out' })
            : GUID.test(vehicleId)
              ? this.load(vehicleId)
              : of<DetailState>({ kind: 'not-found' }),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.state.set(state));

    vehicleMasterData(this.api, userId$, this.masterDataRetries)
      .pipe(takeUntilDestroyed())
      .subscribe((state) => this.masterData.set(state));
  }

  /** Another agreement status or page: kept in the URL (a history entry). */
  protected changeAgreementQuery(query: VehicleAgreementPageQuery): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: vehicleAgreementQueryParams(query),
      // The vehicle list this page links back to stays with the entry.
      state: this.editState,
    });
  }

  protected retry(): void {
    // Only from the error shown: a second click on "Thử lại" (the page is
    // loading again by then) must not send the request twice.
    if (this.state().kind === 'failed') {
      this.retries.next();
    }
  }

  protected retryMasterData(): void {
    this.masterDataRetries.next();
  }

  /** Opens the confirmation of a status change; nothing is sent yet. */
  protected askStatusChange(action: VehicleStatusAction): void {
    if (this.statusMutation().kind !== 'idle' || this.ownershipClaimBusy()) {
      return;
    }
    this.statusNotice.set(null);
    this.clearOwnershipClaimNotice();
    this.statusMutation.set({ kind: 'confirming', action });
  }

  /**
   * An ownership claim, withdrawal or transfer was answered (or may have
   * been): read the vehicle again (its ownership status and permissions are
   * the API's), which reads the current ownership and the history again too.
   * Never resends it.
   */
  protected ownershipClaimSettled(outcome: VehicleOwnershipClaimOutcome): void {
    const loaded = this.state().kind === 'loaded';
    // Not loaded: the panel went away while sending (this vehicle is being
    // read again). Kept only while the claim is still this page's: another
    // vehicle or user cleared the busy state first.
    if (!loaded && !(outcome.kind === 'unknown' && this.ownershipClaimBusy())) {
      return;
    }
    this.statusNotice.set(null);
    if (outcome.kind === 'not-found') {
      this.ownershipClaimNotice.set(null);
      this.state.set({ kind: 'not-found' });
      return;
    }
    this.ownershipClaimNotice.set(outcome);
    this.ownershipReconciling.set(false);
    if (loaded) {
      this.retries.next();
    }
  }

  /** "Tải lại thông tin sở hữu": reads the vehicle and its ownership again. */
  protected reconcileOwnershipClaim(): void {
    if (
      this.ownershipClaimNotice()?.kind === 'unknown' &&
      this.state().kind === 'loaded'
    ) {
      this.ownershipReconciling.set(true);
      this.retries.next();
    }
  }

  /**
   * The reads after the requested reload establish the state: the outcome is
   * no longer unknown. Whether a claim is offered again is then decided by
   * those answers alone (no pending or verified claim, still allowed).
   */
  protected ownershipReconciled(): void {
    if (
      this.ownershipReconciling() &&
      this.ownershipClaimNotice()?.kind === 'unknown'
    ) {
      this.ownershipReconciling.set(false);
      this.ownershipClaimNotice.set(null);
    }
  }

  /** Clears a claim's notice, except an unknown outcome (only reconciled). */
  private clearOwnershipClaimNotice(): void {
    if (this.ownershipClaimNotice()?.kind !== 'unknown') {
      this.ownershipClaimNotice.set(null);
    }
  }

  protected ownershipClaimBusyChanged(busy: boolean): void {
    this.ownershipClaimBusy.set(busy);
  }

  protected closeStatusDialog(): void {
    if (this.statusMutation().kind !== 'running') {
      this.statusMutation.set({ kind: 'idle' });
    }
  }

  /** Sends the confirmed status change, once. */
  protected confirmStatusChange(): void {
    const mutation = this.statusMutation();
    const vehicle = this.vehicle();
    if (
      (mutation.kind !== 'confirming' && mutation.kind !== 'failed') ||
      !vehicle ||
      this.ownershipClaimBusy()
    ) {
      return;
    }
    const action = mutation.action;
    // Still offered by the answer on screen (status and permissions).
    if (!this.statusActions().some((a) => a.target === action.target)) {
      this.statusMutation.set({ kind: 'idle' });
      return;
    }
    const epoch = this.statusEpoch;
    this.statusMutation.set({ kind: 'running', action });
    this.statusRequest = this.api
      .changeStatus(vehicle.id, { status: action.target })
      .subscribe({
        next: () => {
          if (epoch !== this.statusEpoch) {
            return;
          }
          this.statusMutation.set({ kind: 'idle' });
          this.statusNotice.set({ kind: 'changed', target: action });
          this.clearOwnershipClaimNotice();
          // Read the vehicle again: its status and permissions are the API's.
          this.retries.next();
        },
        error: (cause: unknown) => {
          if (epoch !== this.statusEpoch) {
            return;
          }
          this.statusFailed(action, cause);
        },
      });
  }

  /** After an unknown outcome: read the vehicle again (never resend). */
  protected reloadAfterStatusChange(): void {
    if (
      this.statusNotice()?.kind === 'unknown' &&
      this.state().kind === 'loaded'
    ) {
      this.statusNotice.set(null);
      this.retries.next();
    }
  }

  private statusFailed(action: VehicleStatusAction, cause: unknown): void {
    const failure = describeApiError(cause, {
      messages: VEHICLE_STATUS_ERROR_MESSAGES,
    });
    const traceId = failure.error.traceId;
    switch (failure.kind) {
      // The session moved on (or ended): the page follows the session.
      case 'session-changed':
      case 'unauthenticated':
        this.statusMutation.set({ kind: 'idle' });
        return;
      case 'not-found':
        this.statusMutation.set({ kind: 'idle' });
        this.state.set({ kind: 'not-found' });
        return;
      // Refused before anything was applied: may be confirmed again.
      case 'rate-limited':
        this.statusMutation.set({ kind: 'failed', action, failure });
        return;
      case 'unavailable':
        if (!vehicleStatusOutcomeUnknown(failure)) {
          this.statusMutation.set({ kind: 'failed', action, failure });
          return;
        }
        this.statusMutation.set({ kind: 'idle' });
        this.statusNotice.set({ kind: 'unknown', traceId });
        return;
      case 'forbidden':
      case 'conflict':
      case 'business-rule':
      case 'validation':
        // Refused: show why, and read the vehicle (status, permissions) again.
        this.statusMutation.set({ kind: 'idle' });
        this.statusNotice.set({
          kind: 'rejected',
          message: failure.message,
          traceId,
        });
        this.retries.next();
        return;
      default:
        // An answer this page does not know: treat the outcome as unknown.
        this.statusMutation.set({ kind: 'idle' });
        this.statusNotice.set({ kind: 'unknown', traceId });
    }
  }

  private cancelStatusChange(): void {
    this.statusEpoch++;
    this.statusRequest?.unsubscribe();
    this.statusRequest = null;
    this.statusMutation.set({ kind: 'idle' });
    this.statusNotice.set(null);
  }

  private load(vehicleId: string): Observable<DetailState> {
    return this.api.get(vehicleId).pipe(
      map((vehicle): DetailState => ({ kind: 'loaded', vehicle })),
      catchError((cause: unknown) => {
        const failure = describeApiError(cause);
        switch (failure.kind) {
          // The session moved on: the new user's vehicle is loaded (or the
          // app goes to the login page); never show this answer.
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
      startWith<DetailState>({ kind: 'loading' }),
    );
  }
}
