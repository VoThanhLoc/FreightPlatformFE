import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import {
  ApiErrorDescription,
  describeApiError,
  OrganizationsApi,
} from '@freight-platform/api';
import { AuthSession, OrganizationContext } from '@freight-platform/auth';
import {
  Organization,
  OrganizationPermissions,
  OrganizationType,
  OrganizationTypes,
  PagedResult,
} from '@freight-platform/models';
import { AccessControl } from '@freight-platform/permissions';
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
  startWith,
  Subject,
  switchMap,
  tap,
} from 'rxjs';
import {
  labelOf,
  ORGANIZATION_ROLE_LABELS,
  ORGANIZATION_STATUS_LABELS,
  ORGANIZATION_TYPE_LABELS,
} from './organization-labels';

/** The API's default page size (`PageRequest.DefaultPageSize`). */
export const ORGANIZATIONS_PAGE_SIZE = 20;
/** The API refuses pages above this (`PageRequest`: 400 `Paging.Invalid`). */
const MAX_PAGE = 100_000;

export interface OrganizationListQuery {
  readonly page: number;
  readonly type: OrganizationType | null;
}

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
      readonly previous: PagedResult<Organization> | null;
    }
  | { readonly kind: 'loaded'; readonly result: PagedResult<Organization> }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

interface OrganizationRow {
  readonly organization: Organization;
  readonly typeLabel: string;
  readonly statusLabel: string;
  readonly roleLabels: readonly string[];
  readonly canView: boolean;
  readonly isActive: boolean;
}

/**
 * Reads `?page=&type=` leniently: anything invalid falls back to the default.
 * The type is trimmed and matched case-insensitively, as the API does.
 */
export function parseListQuery(params: ParamMap): OrganizationListQuery {
  const page = Number(params.get('page'));
  const type = params.get('type')?.trim().toUpperCase();
  return {
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
    type: OrganizationTypes.find((t) => t === type) ?? null,
  };
}

/**
 * The signed-in user's organizations (`GET /api/organizations`, active
 * memberships only, sorted by name by the API), one server page at a time.
 * The page and the type filter live in the URL.
 *
 * Every row is authorized against its own `membership`, never the active
 * organization (decision B1); opening the list never changes the active one.
 */
@Component({
  selector: 'fp-organization-list-page',
  imports: [
    ButtonModule,
    EmptyState,
    ErrorState,
    LoadingState,
    PageContainer,
    RouterLink,
    StatusTag,
  ],
  templateUrl: './organization-list-page.html',
  styleUrl: './organization-list-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrganizationListPage {
  private readonly api = inject(OrganizationsApi);
  private readonly access = inject(AccessControl);
  private readonly organizationContext = inject(OrganizationContext);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly typeOptions = OrganizationTypes.map((type) => ({
    value: type,
    label: ORGANIZATION_TYPE_LABELS[type],
  }));

  protected readonly query = signal<OrganizationListQuery>({
    page: 1,
    type: null,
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
  protected readonly rows = computed<readonly OrganizationRow[]>(() => {
    const activeId = this.organizationContext.activeOrganization()?.id;
    return (this.result()?.items ?? []).map((organization) => ({
      organization,
      typeLabel: labelOf(
        ORGANIZATION_TYPE_LABELS,
        organization.organizationType,
      ),
      statusLabel: labelOf(ORGANIZATION_STATUS_LABELS, organization.status),
      roleLabels: organization.membership.roles.map((role) =>
        labelOf(ORGANIZATION_ROLE_LABELS, role),
      ),
      // The permission GET /api/organizations/{id} requires, in this organization.
      canView: this.access.canFor(organization, {
        organizationPermissions: [OrganizationPermissions.OrganizationRead],
      }),
      isActive: organization.id === activeId,
    }));
  });
  /** Filtering is pointless for a user with no organizations at all. */
  protected readonly showFilter = computed(
    () => !!this.query().type || (this.result()?.totalCount ?? 1) > 0,
  );
  /** The page asked for lies beyond the last one (e.g. an old link). */
  protected readonly pastLastPage = computed(() => {
    const result = this.result();
    return !!result && result.items.length === 0 && result.totalCount > 0;
  });

  constructor() {
    const userId$ = inject(AuthSession).userChanges.pipe(
      map((user) => user?.id ?? null),
      distinctUntilChanged(),
    );
    combineLatest([
      this.route.queryParamMap.pipe(
        map(parseListQuery),
        tap((query) => this.query.set(query)),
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
  }

  protected retry(): void {
    this.retries.next();
  }

  protected changeType(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.navigate({ type: value || null, page: null });
  }

  protected clearFilter(): void {
    this.navigate({ type: null, page: null });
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
    query: OrganizationListQuery,
    previous: PagedResult<Organization> | null,
  ): Observable<ListState> {
    return this.api
      .listMine(query.page, ORGANIZATIONS_PAGE_SIZE, {
        type: query.type ?? undefined,
      })
      .pipe(
        map((result): ListState => ({ kind: 'loaded', result })),
        catchError((cause: unknown) => {
          const failure = describeApiError(cause);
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
