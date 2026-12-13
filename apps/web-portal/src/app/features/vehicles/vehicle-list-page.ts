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
  VehiclesApi,
} from '@freight-platform/api';
import { AuthSession } from '@freight-platform/auth';
import {
  PagedResult,
  VehicleStatuses,
  VehicleSummary,
} from '@freight-platform/models';
import {
  EmptyState,
  ErrorState,
  FieldError,
  fieldErrorId,
  LoadingState,
  PageContainer,
  StatusTag,
  StatusSeverity,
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
  formatVehicleDateTime,
  normalizePlateSearch,
  VEHICLE_LIST_ERROR_MESSAGES,
  VEHICLE_RELATION_LABELS,
  VEHICLE_STATUS_LABELS,
  VEHICLE_STATUS_SEVERITIES,
  vehicleLabelOf,
} from './vehicle-labels';
import {
  NO_FILTERS,
  parseVehicleListQuery,
  VEHICLE_LIST_QUERY_STATE,
  VehicleListPageQuery,
  vehicleListQueryParams,
} from './vehicle-list-query';
import {
  vehicleMasterData,
  VehicleMasterDataState,
  vehicleTypeNames,
} from './vehicle-master-data';

/** The API's default page size (`PageRequest.DefaultPageSize`). */
export const VEHICLES_PAGE_SIZE = 20;
type ListState =
  /** Nobody is signed in (e.g. while sign-out finishes): nothing is shown. */
  | { readonly kind: 'signed-out' }
  /**
   * A request is in flight. `previous` is the same user's last result, kept on
   * screen (marked busy) so paging or filtering does not tear down the table
   * and the pager, and keyboard focus stays where it was.
   */
  | {
      readonly kind: 'loading';
      readonly previous: PagedResult<VehicleSummary> | null;
    }
  | { readonly kind: 'loaded'; readonly result: PagedResult<VehicleSummary> }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

interface FilterOption {
  readonly value: string;
  readonly label: string;
}

interface VehicleRow {
  readonly vehicle: VehicleSummary;
  readonly link: readonly string[];
  readonly typeLabel: string;
  readonly bodyLabel: string;
  readonly statusLabel: string;
  readonly statusSeverity: StatusSeverity;
  readonly relationLabel: string;
  readonly updated: string;
}

/** Options of a master data list; a selected code it lacks is kept, as is. */
function optionsOf(
  items: readonly { code: string; name: string; isActive: boolean }[],
  selected: string | null,
): readonly FilterOption[] {
  const options = items.map((item) => ({
    value: item.code,
    label: item.isActive ? item.name : `${item.name} (ngừng sử dụng)`,
  }));
  return selected && !items.some((item) => item.code === selected)
    ? [...options, { value: selected, label: selected }]
    : options;
}

/**
 * The vehicles the signed-in user, or one of their organizations, manages or
 * operates (`GET /api/vehicles`, ordered by licence plate by the API), one
 * server page at a time. Filters and the page live in the URL.
 *
 * Read-only: the API exposes no vehicle permissions to the app, so it offers
 * no action it could not show honestly. Vehicle and body type names come from
 * the API's master data; the list does not wait for them.
 */
@Component({
  selector: 'fp-vehicle-list-page',
  imports: [
    ButtonModule,
    EmptyState,
    ErrorState,
    FieldError,
    LoadingState,
    PageContainer,
    RouterLink,
    StatusTag,
  ],
  templateUrl: './vehicle-list-page.html',
  styleUrl: './vehicle-list-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VehicleListPage {
  private readonly api = inject(VehiclesApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly fieldErrorId = fieldErrorId;
  protected readonly statusOptions: readonly FilterOption[] =
    VehicleStatuses.map((status) => ({
      value: status,
      label: VEHICLE_STATUS_LABELS[status],
    }));

  protected readonly query = signal<VehicleListPageQuery>({
    ...NO_FILTERS,
    page: 1,
  });
  protected readonly state = signal<ListState>({
    kind: 'loading',
    previous: null,
  });
  protected readonly masterData = signal<VehicleMasterDataState>({
    kind: 'loading',
  });
  /** The plate search as typed, until it is submitted. */
  protected readonly plateDraft = signal('');
  protected readonly plateError = signal<string | null>(null);
  private readonly retries = new Subject<void>();
  private readonly masterDataRetries = new Subject<void>();
  /** The user whose list the state belongs to. */
  private shownFor: string | null = null;

  /** The result on screen: the loaded one, or the previous one while loading. */
  protected readonly result = computed(() => {
    const state = this.state();
    return state.kind === 'loaded'
      ? state.result
      : state.kind === 'loading'
        ? state.previous
        : null;
  });
  /** A newer page or filter is loading over the result on screen. */
  protected readonly busy = computed(() => {
    const state = this.state();
    return state.kind === 'loading' && state.previous !== null;
  });
  protected readonly failure = computed(() => {
    const state = this.state();
    return state.kind === 'failed' ? state.failure : null;
  });
  protected readonly masterDataFailure = computed(() => {
    const state = this.masterData();
    return state.kind === 'failed' ? state.failure : null;
  });
  protected readonly filtered = computed(() => {
    const { status, licensePlate, vehicleType, bodyType } = this.query();
    return !!(status || licensePlate || vehicleType || bodyType);
  });
  /** Filtering is pointless for a user with no vehicles at all. */
  protected readonly showFilters = computed(
    () => this.filtered() || (this.result()?.totalCount ?? 1) > 0,
  );
  /** The page asked for lies beyond the last one (e.g. an old link). */
  protected readonly pastLastPage = computed(() => {
    const result = this.result();
    return !!result && result.items.length === 0 && result.totalCount > 0;
  });

  private readonly loadedMasterData = computed(() => {
    const state = this.masterData();
    return state.kind === 'loaded' ? state.data : null;
  });
  protected readonly typeOptions = computed(() =>
    optionsOf(
      this.loadedMasterData()?.vehicleTypes ?? [],
      this.query().vehicleType,
    ),
  );
  protected readonly bodyOptions = computed(() =>
    optionsOf(this.loadedMasterData()?.bodyTypes ?? [], this.query().bodyType),
  );
  /** The navigation state given to the detail pages: this list's query. */
  protected readonly detailState = computed(() => ({
    [VEHICLE_LIST_QUERY_STATE]: vehicleListQueryParams(this.query()),
  }));
  protected readonly rows = computed<readonly VehicleRow[]>(() => {
    const names = vehicleTypeNames(this.loadedMasterData());
    return (this.result()?.items ?? []).map((vehicle) => ({
      vehicle,
      // The vehicle's id from the API, never its plate or code.
      link: ['/vehicles', vehicle.id],
      typeLabel: names.vehicleType(vehicle.vehicleType),
      bodyLabel: vehicle.bodyType ? names.bodyType(vehicle.bodyType) : '—',
      statusLabel: vehicleLabelOf(VEHICLE_STATUS_LABELS, vehicle.status),
      statusSeverity: VEHICLE_STATUS_SEVERITIES[vehicle.status] ?? 'secondary',
      relationLabel: vehicleLabelOf(VEHICLE_RELATION_LABELS, vehicle.relation),
      updated: formatVehicleDateTime(vehicle.updatedAt),
    }));
  });

  constructor() {
    const userId$ = inject(AuthSession).userChanges.pipe(
      map((user) => user?.id ?? null),
      distinctUntilChanged(),
      shareReplay({ bufferSize: 1, refCount: true }),
    );

    combineLatest([
      this.route.queryParamMap.pipe(
        map(parseVehicleListQuery),
        tap((query) => {
          this.query.set(query);
          this.plateDraft.set(query.licensePlate ?? '');
          this.plateError.set(null);
        }),
      ),
      userId$,
      this.retries.pipe(startWith(undefined)),
    ])
      .pipe(
        // A new query, user or retry cancels the request in flight, so an
        // older answer (or the previous user's) can never replace a newer one.
        switchMap(([query, userId]) => {
          // Only the same user's result may stay on screen while loading.
          const previous =
            userId !== null && userId === this.shownFor ? this.result() : null;
          this.shownFor = userId;
          // Signed out: clear at once, without waiting for the logout request.
          return userId
            ? this.load(query, previous)
            : of<ListState>({ kind: 'signed-out' });
        }),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.state.set(state));

    // Master data is the same for everyone, but is only requested signed in.
    vehicleMasterData(this.api, userId$, this.masterDataRetries)
      .pipe(takeUntilDestroyed())
      .subscribe((state) => this.masterData.set(state));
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

  protected changeFilter(
    name: 'status' | 'vehicleType' | 'bodyType',
    event: Event,
  ): void {
    const value = (event.target as HTMLSelectElement).value;
    this.navigate({ [name]: value || null, page: null });
  }

  /**
   * A click anywhere on a row opens the vehicle, like its plate link (which
   * keyboard and screen reader users use). Clicks on the link itself, and
   * clicks that end a text selection, are left alone.
   */
  protected openRow(row: VehicleRow, event: MouseEvent): void {
    if (
      (event.target as HTMLElement).closest('a') ||
      (globalThis.getSelection?.()?.toString() ?? '') !== ''
    ) {
      return;
    }
    void this.router.navigate(row.link, { state: this.detailState() });
  }

  protected editPlate(event: Event): void {
    this.plateDraft.set((event.target as HTMLInputElement).value);
    this.plateError.set(null);
  }

  protected searchPlate(event: Event): void {
    event.preventDefault();
    const typed = this.plateDraft().trim();
    if (!typed) {
      this.navigate({ licensePlate: null, page: null });
      return;
    }
    const plate = normalizePlateSearch(typed);
    if (!plate) {
      this.plateError.set(
        'Biển số chỉ gồm chữ cái và chữ số (tối đa 12 ký tự, bỏ qua dấu cách, “-”, “.”, “_”).',
      );
      return;
    }
    this.navigate({ licensePlate: plate, page: null });
  }

  protected clearFilters(): void {
    this.navigate({ ...NO_FILTERS, page: null });
  }

  protected goToPage(page: number): void {
    // The pager stays focusable while busy (aria-disabled), so ignore it here.
    if (this.busy()) {
      return;
    }
    this.navigate({ page: page > 1 ? page : null });
  }

  private navigate(queryParams: Record<string, string | number | null>) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
    });
  }

  private load(
    query: VehicleListPageQuery,
    previous: PagedResult<VehicleSummary> | null,
  ): Observable<ListState> {
    return this.api
      .list({
        status: query.status,
        licensePlate: query.licensePlate,
        vehicleType: query.vehicleType,
        bodyType: query.bodyType,
        page: query.page,
        pageSize: VEHICLES_PAGE_SIZE,
      })
      .pipe(
        map((result): ListState => ({ kind: 'loaded', result })),
        catchError((cause: unknown) => {
          const failure = describeApiError(cause, {
            messages: VEHICLE_LIST_ERROR_MESSAGES,
          });
          // The session moved on: the new user's list is loaded (or the app
          // goes to the login page); never show this answer.
          return failure.kind === 'session-changed' ||
            failure.kind === 'unauthenticated'
            ? EMPTY
            : of<ListState>({ kind: 'failed', failure });
        }),
        startWith<ListState>({ kind: 'loading', previous }),
      );
  }
}
