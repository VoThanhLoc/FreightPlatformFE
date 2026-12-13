import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  model,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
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
  EmptyState,
  ErrorState,
  LoadingState,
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
 */
@Component({
  selector: 'fp-vehicle-ownership-panel',
  imports: [ButtonModule, EmptyState, ErrorState, LoadingState, StatusTag],
  templateUrl: './vehicle-ownership-panel.html',
  styleUrl: './vehicle-ownership-panel.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VehicleOwnershipPanel {
  private readonly api = inject(VehiclesApi);

  readonly vehicleId = input.required<string>();
  /** The history page shown (kept by the detail page across reloads). */
  readonly historyPage = model(1);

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
  protected readonly historyRecords = computed(() =>
    (this.historyResult()?.items ?? []).map((ownership) => ({
      id: ownership.id,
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
      .subscribe((state) => this.current.set(state));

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
      .subscribe((state) => this.history.set(state));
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
