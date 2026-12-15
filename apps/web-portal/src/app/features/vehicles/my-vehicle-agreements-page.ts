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
  VehicleAgreement,
  VehicleAgreementErrorCodes,
  VehicleAgreementStatuses,
} from '@freight-platform/models';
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
  OPEN_ENDED,
  summarizeVehicleAgreement,
  VehicleAgreementField,
  VehicleAgreementSummary,
} from './vehicle-agreement-fields';
import { VEHICLE_AGREEMENT_READ_MESSAGES } from './vehicle-agreements-panel';
import {
  formatVehicleDate,
  VEHICLE_AGREEMENT_STATUS_LABELS,
  VEHICLE_PARTY_TYPE_LABELS,
  vehicleLabelOf,
} from './vehicle-labels';
import {
  MY_VEHICLE_AGREEMENT_QUERY_STATE,
  MY_VEHICLE_AGREEMENT_ROLES,
  myVehicleAgreementQueryParams,
  MyVehicleAgreementPageQuery,
  parseMyVehicleAgreementQuery,
} from './my-vehicle-agreements-query';

export const MY_VEHICLE_AGREEMENTS_HEADING = 'Hợp đồng của tôi';

/** Labels of the `role` filter: the side the reader (or their organization) is on. */
export const MY_VEHICLE_AGREEMENT_ROLE_LABELS = {
  OWNER: 'Bên giao quyền (chủ xe)',
  OPERATOR: 'Bên vận hành',
} as const;

/** Messages of the `errorCode`s this list can answer with. */
export const MY_VEHICLE_AGREEMENT_LIST_MESSAGES: Readonly<
  Record<string, string>
> = {
  ...VEHICLE_AGREEMENT_READ_MESSAGES,
  [VehicleAgreementErrorCodes.RoleInvalid]:
    'Vai trò trong bộ lọc không hợp lệ.',
};

type ListState =
  /** Nobody is signed in (e.g. while sign-out finishes): nothing is shown. */
  | { readonly kind: 'signed-out' }
  /**
   * A request is in flight. `previous` is the same user's last result, kept on
   * screen (marked busy) so paging or filtering does not tear down the list
   * and the pager, and keyboard focus stays where it was.
   */
  | {
      readonly kind: 'loading';
      readonly previous: PagedResult<VehicleAgreement> | null;
    }
  | {
      readonly kind: 'loaded';
      readonly result: PagedResult<VehicleAgreement>;
    }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

export interface MyVehicleAgreementRow {
  readonly id: string;
  readonly status: string;
  readonly agreementType: string;
  readonly summary: VehicleAgreementSummary;
  /** Licence plate, else vehicle code, as the API gives them (never the id). */
  readonly vehicle: string;
  readonly vehicleCode: string | null;
  readonly fields: readonly VehicleAgreementField[];
  readonly canTerminate: boolean;
  readonly link: readonly string[];
  readonly linkLabel: string;
}

/**
 * One row: the vehicle by plate and code, both parties by type (the API
 * returns ids, never names; the ids are on the agreement's page), the period.
 */
export function myVehicleAgreementRow(
  agreement: VehicleAgreement,
): MyVehicleAgreementRow {
  const summary = summarizeVehicleAgreement(agreement);
  const vehicle =
    agreement.licensePlate ?? agreement.vehicleCode ?? 'Phương tiện';
  return {
    id: agreement.id,
    status: agreement.status,
    agreementType: agreement.agreementType,
    summary,
    vehicle,
    vehicleCode: agreement.licensePlate !== null ? agreement.vehicleCode : null,
    fields: [
      {
        label: 'Chủ xe',
        value: vehicleLabelOf(VEHICLE_PARTY_TYPE_LABELS, agreement.ownerType),
      },
      {
        label: 'Bên vận hành',
        value: vehicleLabelOf(
          VEHICLE_PARTY_TYPE_LABELS,
          agreement.operatorType,
        ),
      },
      { label: 'Từ ngày', value: formatVehicleDate(agreement.startDate) },
      {
        label: 'Đến ngày',
        value: agreement.endDate
          ? formatVehicleDate(agreement.endDate)
          : OPEN_ENDED,
      },
    ],
    // Exactly the API's flag for this caller: nothing is derived here.
    canTerminate: agreement.canTerminate === true,
    link: ['/vehicle-agreements', agreement.vehicleId, agreement.id],
    linkLabel: `Xem chi tiết hợp đồng ${summary.type.toLowerCase()} của xe ${vehicle} từ ngày ${formatVehicleDate(
      agreement.startDate,
    )}`,
  };
}

/**
 * The operating agreements across vehicles that the signed-in user, or an
 * organization where they hold `VEHICLES.AGREEMENT.READ`, granted (owner) or
 * holds (operator): `GET /api/vehicle-operating-agreements`, newest first, one
 * server page at a time. The role and status filters and the page live in
 * the URL.
 *
 * The way in for a party that cannot open the vehicle itself. Each agreement
 * opens under this list (`/vehicle-agreements/{vehicleId}/{agreementId}`):
 * the agreement endpoint accepts the same party grant as this list, so every
 * row is readable there without the vehicle, and that page links back here.
 * Termination stays on that page (one workflow), offered from the agreement's
 * own `canTerminate`; this list only shows the API's flag for each row.
 *
 * Another filter, page, user or a retry cancels the read in flight; only the
 * same user's previous result stays on screen while the next one loads.
 */
@Component({
  selector: 'fp-my-vehicle-agreements-page',
  imports: [
    ButtonModule,
    EmptyState,
    ErrorState,
    LoadingState,
    PageContainer,
    RouterLink,
    StatusTag,
  ],
  templateUrl: './my-vehicle-agreements-page.html',
  styleUrl: './my-vehicle-agreements-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MyVehicleAgreementsPage {
  private readonly api = inject(VehiclesApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly heading = MY_VEHICLE_AGREEMENTS_HEADING;
  protected readonly roleOptions = MY_VEHICLE_AGREEMENT_ROLES.map((role) => ({
    value: role,
    label: MY_VEHICLE_AGREEMENT_ROLE_LABELS[role],
  }));
  protected readonly statusOptions = VehicleAgreementStatuses.map((status) => ({
    value: status,
    label: vehicleLabelOf(VEHICLE_AGREEMENT_STATUS_LABELS, status),
  }));

  protected readonly query = signal<MyVehicleAgreementPageQuery>({
    role: null,
    status: null,
    page: 1,
  });
  protected readonly state = signal<ListState>({
    kind: 'loading',
    previous: null,
  });
  private readonly retries = new Subject<void>();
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
  protected readonly filtered = computed(() => {
    const { role, status } = this.query();
    return role !== null || status !== null;
  });
  /** The page asked for lies beyond the last one (e.g. an old link). */
  protected readonly pastLastPage = computed(() => {
    const result = this.result();
    return !!result && result.items.length === 0 && result.totalCount > 0;
  });
  /** The navigation state given to the agreement pages: this list's query. */
  protected readonly detailState = computed(() => ({
    [MY_VEHICLE_AGREEMENT_QUERY_STATE]: myVehicleAgreementQueryParams(
      this.query(),
    ),
  }));
  protected readonly rows = computed(() =>
    (this.result()?.items ?? []).map(myVehicleAgreementRow),
  );

  constructor() {
    const userId$ = inject(AuthSession).userChanges.pipe(
      map((user) => user?.id ?? null),
      distinctUntilChanged(),
      shareReplay({ bufferSize: 1, refCount: true }),
    );

    combineLatest([
      this.route.queryParamMap.pipe(
        map(parseMyVehicleAgreementQuery),
        distinctUntilChanged(
          (a, b) =>
            a.role === b.role && a.status === b.status && a.page === b.page,
        ),
        tap((query) => this.query.set(query)),
      ),
      userId$,
      this.retries.pipe(startWith(undefined)),
    ])
      .pipe(
        switchMap(([query, userId]) => {
          const previous =
            userId !== null && userId === this.shownFor ? this.result() : null;
          this.shownFor = userId;
          return userId
            ? this.load(query, previous)
            : of<ListState>({ kind: 'signed-out' });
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

  protected changeFilter(name: 'role' | 'status', event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    // Another filter: its first page.
    this.navigate({ [name]: value || null, page: null });
  }

  protected clearFilters(): void {
    this.navigate({ role: null, status: null, page: null });
  }

  protected goToPage(page: number): void {
    // The pager stays focusable while busy (aria-disabled), so ignore it here.
    if (this.busy() || page === this.query().page) {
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
    query: MyVehicleAgreementPageQuery,
    previous: PagedResult<VehicleAgreement> | null,
  ): Observable<ListState> {
    return this.api
      .listMyAgreements({
        role: query.role ?? undefined,
        status: query.status ?? undefined,
        page: query.page > 1 ? query.page : undefined,
      })
      .pipe(
        map((result): ListState => ({ kind: 'loaded', result })),
        catchError((cause: unknown) => {
          const failure = describeApiError(cause, {
            messages: MY_VEHICLE_AGREEMENT_LIST_MESSAGES,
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
