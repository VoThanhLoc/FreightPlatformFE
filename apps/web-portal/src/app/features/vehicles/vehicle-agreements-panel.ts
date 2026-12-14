import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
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
  VEHICLE_AGREEMENT_QUERY_STATE,
  VehicleAgreementPageQuery,
  vehicleAgreementQueryParams,
} from './vehicle-agreement-query';
import {
  summarizeVehicleAgreement,
  vehicleAgreementListFields,
} from './vehicle-agreement-fields';
import {
  formatVehicleDate,
  VEHICLE_AGREEMENT_STATUS_LABELS,
  vehicleLabelOf,
} from './vehicle-labels';

/** Messages of the `errorCode`s the agreement reads can answer with. */
export const VEHICLE_AGREEMENT_READ_MESSAGES: Readonly<Record<string, string>> =
  {
    'Vehicle.NotFound':
      'Không tìm thấy phương tiện hoặc bạn không còn quyền truy cập.',
    [VehicleAgreementErrorCodes.NotFound]:
      'Không tìm thấy hợp đồng khai thác hoặc bạn không có quyền xem.',
    [VehicleAgreementErrorCodes.StatusInvalid]:
      'Trạng thái trong bộ lọc không hợp lệ.',
    [VehicleAgreementErrorCodes.PagingInvalid]:
      'Trang danh sách hợp đồng được yêu cầu không hợp lệ.',
  };

type ListState =
  /** `previous`: the page shown while another page of the same list loads. */
  | {
      readonly kind: 'loading';
      readonly previous: PagedResult<VehicleAgreement> | null;
    }
  /** `key`: whose list it is (`user|vehicle|status`). */
  | {
      readonly kind: 'loaded';
      readonly key: string;
      readonly result: PagedResult<VehicleAgreement>;
    }
  /** 403 `Vehicle.Forbidden`: related, but none of its agreements is readable. */
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

/**
 * The operating agreements of one vehicle, read-only
 * (`GET /api/vehicles/{id}/operating-agreements`): a status filter, the
 * API's pages (newest start date first) and a link to each agreement.
 *
 * Shown by the detail page only when the vehicle answer grants
 * `VEHICLES.AGREEMENT.READ`. Which agreements are listed is the API's
 * decision (all of them for the managing party, its own for an operator);
 * nothing here is inferred from roles, the relation or an agreement's status.
 * The API returns party ids, never names: none is shown or made up.
 *
 * The filter and page are the detail page's (its URL): this panel reports a
 * change (`queryChange`) and shows what it is given. Another vehicle, user,
 * filter or page cancels the read in flight, and only another page of the
 * same list stays on screen while the next one loads.
 */
@Component({
  selector: 'fp-vehicle-agreements-panel',
  imports: [
    ButtonModule,
    EmptyState,
    ErrorState,
    LoadingState,
    RouterLink,
    StatusTag,
  ],
  templateUrl: './vehicle-agreements-panel.html',
  styleUrl: './vehicle-agreements-panel.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VehicleAgreementsPanel {
  private readonly api = inject(VehiclesApi);

  readonly vehicleId = input.required<string>();
  /** The list asked for (from the detail page's URL). */
  readonly query = input.required<VehicleAgreementPageQuery>();
  /** Navigation state the detail page keeps (its own way back), passed on. */
  readonly navigationState = input<Record<string, unknown>>({});
  /** The user picked another status or page. */
  readonly queryChange = output<VehicleAgreementPageQuery>();

  protected readonly statusOptions = VehicleAgreementStatuses.map((status) => ({
    value: status,
    label: vehicleLabelOf(VEHICLE_AGREEMENT_STATUS_LABELS, status),
  }));

  protected readonly state = signal<ListState>({
    kind: 'loading',
    previous: null,
  });
  private readonly retries = new Subject<void>();
  /** Whose list is on screen: only another page of it may stay while loading. */
  private shownKey = '';

  protected readonly failure = computed(() => {
    const state = this.state();
    return state.kind === 'failed' ? state.failure : null;
  });
  /** The page on screen: the answer, or the previous page while loading. */
  protected readonly result = computed(() => {
    const state = this.state();
    return state.kind === 'loaded'
      ? state.result
      : state.kind === 'loading'
        ? state.previous
        : null;
  });
  protected readonly busy = computed(() => this.state().kind === 'loading');
  /** A page after the last one (the list got shorter, or a stale URL). */
  protected readonly pastLastPage = computed(() => {
    const state = this.state();
    return (
      state.kind === 'loaded' &&
      state.result.items.length === 0 &&
      state.result.page > 1
    );
  });
  protected readonly filtered = computed(() => this.query().status !== null);
  protected readonly rows = computed(() => {
    const state = this.navigationState();
    const back = {
      ...state,
      [VEHICLE_AGREEMENT_QUERY_STATE]: vehicleAgreementQueryParams(
        this.query(),
      ),
    };
    return (this.result()?.items ?? []).map((agreement) => {
      const summary = summarizeVehicleAgreement(agreement);
      return {
        id: agreement.id,
        status: agreement.status,
        agreementType: agreement.agreementType,
        summary,
        fields: vehicleAgreementListFields(agreement),
        link: ['agreements', agreement.id],
        state: back,
        linkLabel: `Xem chi tiết hợp đồng ${summary.type.toLowerCase()} từ ngày ${formatVehicleDate(
          agreement.startDate,
        )}`,
      };
    });
  });

  constructor() {
    const userId$ = inject(AuthSession).userChanges.pipe(
      map((user) => user?.id ?? null),
      distinctUntilChanged(),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    combineLatest([
      toObservable(this.vehicleId).pipe(distinctUntilChanged()),
      userId$,
      toObservable(this.query).pipe(
        distinctUntilChanged(
          (a, b) => a.status === b.status && a.page === b.page,
        ),
      ),
      this.retries.pipe(startWith(undefined)),
    ])
      .pipe(
        switchMap(([vehicleId, userId, query]) =>
          // Signed out: nothing of the previous user stays on screen.
          userId
            ? this.load(vehicleId, userId, query)
            : of<ListState>({ kind: 'loading', previous: null }),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.state.set(state));
  }

  protected changeStatus(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    const status = VehicleAgreementStatuses.find((s) => s === value) ?? null;
    if (status !== this.query().status) {
      // Another filter: its first page.
      this.queryChange.emit({ status, page: 1 });
    }
  }

  protected goToPage(page: number): void {
    // The pager stays focusable while busy (aria-disabled), so ignore it here.
    if (this.busy() || page === this.query().page) {
      return;
    }
    this.queryChange.emit({ status: this.query().status, page });
  }

  protected clearFilter(): void {
    this.queryChange.emit({ status: null, page: 1 });
  }

  protected retry(): void {
    this.retries.next();
  }

  private load(
    vehicleId: string,
    userId: string,
    query: VehicleAgreementPageQuery,
  ): Observable<ListState> {
    // Only another page of the same list stays shown while loading; never
    // another vehicle's, user's or filter's.
    const key = `${userId}|${vehicleId}|${query.status ?? ''}`;
    const previous = key === this.shownKey ? this.result() : null;
    this.shownKey = key;
    return this.api
      .listAgreements(vehicleId, {
        status: query.status ?? undefined,
        page: query.page > 1 ? query.page : undefined,
      })
      .pipe(
        map((result): ListState => ({ kind: 'loaded', key, result })),
        catchError((cause: unknown) => {
          const failure = describeApiError(cause, {
            messages: VEHICLE_AGREEMENT_READ_MESSAGES,
          });
          switch (failure.kind) {
            // The session moved on: the new user's list is read (or the app
            // goes to the login page); never show this answer.
            case 'session-changed':
            case 'unauthenticated':
              return EMPTY;
            case 'forbidden':
              return of<ListState>({ kind: 'forbidden' });
            default:
              return of<ListState>({ kind: 'failed', failure });
          }
        }),
        startWith<ListState>({ kind: 'loading', previous }),
      );
  }
}
