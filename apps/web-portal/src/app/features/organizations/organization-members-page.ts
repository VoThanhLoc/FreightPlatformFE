import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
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
import { AuthSession } from '@freight-platform/auth';
import {
  Organization,
  OrganizationMember,
  OrganizationMemberStatus,
  OrganizationMemberStatuses,
  OrganizationPermissions,
  OrganizationRoles,
  PagedResult,
} from '@freight-platform/models';
import { AccessControl } from '@freight-platform/permissions';
import {
  bindBreadcrumbLabel,
  EmptyState,
  ErrorState,
  LoadingState,
  PageContainer,
  StatusTag,
} from '@freight-platform/ui';
import { ButtonModule } from 'primeng/button';
import {
  BehaviorSubject,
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
  formatMemberDate,
  labelOf,
  MEMBER_STATUS_LABELS,
  memberNameOf,
  ORGANIZATION_ROLE_LABELS,
  sameId,
  UNKNOWN_MEMBER_NAME,
} from './organization-labels';
import { organizationRouteOf } from './organization-route';
import { OrganizationTabs } from './organization-tabs';

export { UNKNOWN_MEMBER_NAME };

/** The API's default page size (`PageRequest.DefaultPageSize`; at most 100). */
export const MEMBERS_PAGE_SIZE = 20;
/** The API refuses pages above this (`PageRequest`: 400 `Paging.Invalid`). */
const MAX_PAGE = 100_000;

export const MEMBERS_HEADING = 'Thành viên tổ chức';

/** Role filter options: the default roles, highest rank first. */
const ROLE_CODES: readonly string[] = Object.values(OrganizationRoles);

export interface MemberListFilter {
  readonly page: number;
  /** `null`: current members (the API's default: ACTIVE and SUSPENDED). */
  readonly status: OrganizationMemberStatus | null;
  readonly role: string | null;
}

/**
 * Reads `?status=&role=&page=` leniently: anything invalid falls back to the
 * default, so the API is never sent a value it would refuse. Codes are trimmed
 * and matched case-insensitively, as the API does.
 */
export function parseMemberFilter(params: ParamMap): MemberListFilter {
  const page = Number(params.get('page'));
  const status = params.get('status')?.trim().toUpperCase();
  const role = params.get('role')?.trim().toUpperCase();
  return {
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
    status: OrganizationMemberStatuses.find((s) => s === status) ?? null,
    role: ROLE_CODES.find((r) => r === role) ?? null,
  };
}

/** The members list's date format (shared with the member detail page). */
export const formatJoinedDate = formatMemberDate;

type ProfileState =
  /** Nobody is signed in (e.g. while sign-out finishes): nothing is shown. */
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'loaded'; readonly organization: Organization }
  /** 404: no such organization, or no active membership (indistinguishable). */
  | { readonly kind: 'not-found' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

type MembersState =
  /** No list is wanted (no organization yet, or no MEMBER.READ). */
  | { readonly kind: 'idle' }
  /**
   * A request is in flight. `previous` is the same organization's last result
   * (same user), kept on screen (marked busy) so paging or filtering does not
   * tear down the table and the pager.
   */
  | {
      readonly kind: 'loading';
      readonly previous: PagedResult<OrganizationMember> | null;
    }
  | {
      readonly kind: 'loaded';
      readonly result: PagedResult<OrganizationMember>;
    }
  /** 403: the API refused; the permissions shown were out of date. */
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

interface MemberRow {
  readonly member: OrganizationMember;
  readonly name: string;
  readonly unknownName: boolean;
  readonly roleLabels: readonly string[];
  readonly statusLabel: string;
  readonly joined: string;
  readonly isMe: boolean;
  readonly link: readonly string[];
}

/**
 * Members of one organization (`GET /api/organizations/{id}/members`), one
 * server page at a time in the API's order (joined date, then id). Status,
 * role and page live in the URL.
 *
 * The organization's profile is loaded first: its own `membership` decides
 * whether the list is asked for at all (ORGANIZATIONS.MEMBER.READ, decision
 * B1). After a 403 the profile is read again, so the tabs and this page show
 * the current permissions; the list is not asked for again automatically.
 *
 * A new organization or user clears the list at once and cancels requests in
 * flight; the active organization is never changed.
 */
@Component({
  selector: 'fp-organization-members-page',
  imports: [
    ButtonModule,
    EmptyState,
    ErrorState,
    LoadingState,
    OrganizationTabs,
    PageContainer,
    RouterLink,
    StatusTag,
  ],
  templateUrl: './organization-members-page.html',
  styleUrl: './organization-members-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrganizationMembersPage {
  private readonly api = inject(OrganizationsApi);
  private readonly access = inject(AccessControl);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly statusOptions = OrganizationMemberStatuses.map(
    (status) => ({ value: status, label: MEMBER_STATUS_LABELS[status] }),
  );
  protected readonly roleOptions = ROLE_CODES.map((role) => ({
    value: role,
    label: labelOf(ORGANIZATION_ROLE_LABELS, role),
  }));

  protected readonly filter = signal<MemberListFilter>({
    page: 1,
    status: null,
    role: null,
  });
  protected readonly profile = signal<ProfileState>({ kind: 'loading' });
  protected readonly members = signal<MembersState>({ kind: 'idle' });

  private readonly profileRetries = new Subject<void>();
  private readonly memberRetries = new Subject<void>();
  /** The organization whose list is wanted; `null` clears the list. */
  private readonly viewed = new BehaviorSubject<Organization | null>(null);
  /** Bumped by every new organization or user: older answers are ignored. */
  private loads = 0;
  /** The organization (for the current user) whose list is on screen. */
  private shownFor: string | null = null;

  protected readonly organization = computed(() => {
    const state = this.profile();
    return state.kind === 'loaded' ? state.organization : null;
  });
  protected readonly profileFailure = computed(() => {
    const state = this.profile();
    return state.kind === 'failed' ? state.failure : null;
  });
  protected readonly heading = computed(
    () => this.organization()?.organizationName ?? MEMBERS_HEADING,
  );
  /** From this organization's own membership, never the active one. */
  protected readonly canRead = computed(() => {
    const organization = this.organization();
    return (
      !!organization &&
      this.access.canFor(organization, {
        organizationPermissions: [OrganizationPermissions.MemberRead],
      })
    );
  });
  /** No MEMBER.READ here, or the API refused the list (403). */
  protected readonly denied = computed(
    () =>
      !!this.organization() &&
      (!this.canRead() || this.members().kind === 'forbidden'),
  );
  /** The result on screen: the loaded one, or the previous one while loading. */
  protected readonly result = computed(() => {
    const state = this.members();
    return state.kind === 'loaded'
      ? state.result
      : state.kind === 'loading'
        ? state.previous
        : null;
  });
  protected readonly busy = computed(() => {
    const state = this.members();
    return state.kind === 'loading' && state.previous !== null;
  });
  protected readonly membersFailure = computed(() => {
    const state = this.members();
    return state.kind === 'failed' ? state.failure : null;
  });
  protected readonly filtered = computed(
    () => !!this.filter().status || !!this.filter().role,
  );
  protected readonly pastLastPage = computed(() => {
    const result = this.result();
    return !!result && result.items.length === 0 && result.totalCount > 0;
  });
  protected readonly rows = computed<readonly MemberRow[]>(() => {
    const organization = this.organization();
    const me = organization?.membership.memberId ?? '';
    return (this.result()?.items ?? []).map((member) => {
      const name = memberNameOf(member);
      return {
        member,
        name: name ?? UNKNOWN_MEMBER_NAME,
        unknownName: !name,
        roleLabels: member.roles.map((role) =>
          labelOf(ORGANIZATION_ROLE_LABELS, role),
        ),
        statusLabel: labelOf(MEMBER_STATUS_LABELS, member.status),
        joined: formatJoinedDate(member.joinedAt),
        isMe: sameId(member.id, me),
        link: [
          '/organizations',
          organization?.id ?? member.organizationId,
          'members',
          member.id,
        ],
      };
    });
  });

  constructor() {
    // The organization's breadcrumb item shows its name.
    bindBreadcrumbLabel(
      () => this.organization()?.organizationName,
      organizationRouteOf(this.route),
    );

    const userId$ = inject(AuthSession).userChanges.pipe(
      map((user) => user?.id ?? null),
      distinctUntilChanged(),
    );
    combineLatest([
      this.route.paramMap.pipe(
        map((params) => params.get('organizationId') ?? ''),
        distinctUntilChanged(),
      ),
      userId$,
      this.profileRetries.pipe(startWith(undefined)),
    ])
      .pipe(
        // A new organization or user (or a retry): answers to older requests
        // are ignored. The list is cleared (and its request cancelled) by the
        // `loading` or `signed-out` state below, which empties `viewed`.
        tap(() => this.loads++),
        switchMap(([organizationId, userId]) =>
          userId
            ? this.loadProfile(organizationId)
            : of<ProfileState>({ kind: 'signed-out' }),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((state) => {
        this.profile.set(state);
        this.viewed.next(state.kind === 'loaded' ? state.organization : null);
      });

    combineLatest([
      this.viewed,
      this.route.queryParamMap.pipe(
        map(parseMemberFilter),
        tap((filter) => this.filter.set(filter)),
      ),
      this.memberRetries.pipe(startWith(undefined)),
    ])
      .pipe(
        // A new organization, filter, page or retry cancels the request in
        // flight, so an older answer can never replace a newer one.
        switchMap(([organization, filter]) => {
          if (!organization || !this.mayRead(organization)) {
            this.shownFor = null;
            return of<MembersState>({ kind: 'idle' }); // No request at all.
          }
          const previous =
            organization.id === this.shownFor ? this.result() : null;
          this.shownFor = organization.id;
          return this.loadMembers(organization, filter, previous);
        }),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.members.set(state));
  }

  protected retryProfile(): void {
    this.profileRetries.next();
  }

  protected retryMembers(): void {
    this.memberRetries.next();
  }

  protected changeStatus(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.navigate({ status: value || null, page: null });
  }

  protected changeRole(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.navigate({ role: value || null, page: null });
  }

  protected clearFilters(): void {
    this.navigate({ status: null, role: null, page: null });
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

  private mayRead(organization: Organization): boolean {
    return this.access.canFor(organization, {
      organizationPermissions: [OrganizationPermissions.MemberRead],
    });
  }

  private loadProfile(organizationId: string): Observable<ProfileState> {
    return this.api.get(organizationId).pipe(
      map((organization): ProfileState => ({ kind: 'loaded', organization })),
      catchError((cause: unknown) => {
        const failure = describeApiError(cause);
        switch (failure.kind) {
          // The session moved on: the new user's page is loaded (or the app
          // goes to the login page); never show this answer.
          case 'session-changed':
          case 'unauthenticated':
            return EMPTY;
          case 'not-found':
            return of<ProfileState>({ kind: 'not-found' });
          default:
            return of<ProfileState>({ kind: 'failed', failure });
        }
      }),
      startWith<ProfileState>({ kind: 'loading' }),
    );
  }

  private loadMembers(
    organization: Organization,
    filter: MemberListFilter,
    previous: PagedResult<OrganizationMember> | null,
  ): Observable<MembersState> {
    return this.api
      .listMembers(organization.id, {
        status: filter.status ?? undefined,
        role: filter.role ?? undefined,
        page: filter.page,
        pageSize: MEMBERS_PAGE_SIZE,
      })
      .pipe(
        map((result): MembersState => ({ kind: 'loaded', result })),
        catchError((cause: unknown) => {
          const failure = describeApiError(cause);
          switch (failure.kind) {
            case 'session-changed':
            case 'unauthenticated':
              return EMPTY;
            case 'forbidden':
              this.refreshPermissions(organization.id);
              return of<MembersState>({ kind: 'forbidden' });
            case 'not-found':
              // Removed from the organization (or it is gone): the page
              // shows what the profile shows for that case.
              this.profile.set({ kind: 'not-found' });
              this.leave();
              return of<MembersState>({ kind: 'idle' });
            default:
              return of<MembersState>({ kind: 'failed', failure });
          }
        }),
        startWith<MembersState>({ kind: 'loading', previous }),
      );
  }

  /** Stops asking for this organization's list (after it answered 404). */
  private leave(): void {
    const load = this.loads;
    // After the current emission: `viewed` feeds the pipeline running now.
    queueMicrotask(() => {
      if (load === this.loads) {
        this.viewed.next(null);
      }
    });
  }

  /**
   * After a 403, reads the profile again so the tabs and this page reflect the
   * membership as it is now. The list itself is not asked for again (no loop):
   * the user retries by navigating. Cancelled if the page goes away.
   */
  private refreshPermissions(organizationId: string): void {
    const load = this.loads;
    this.api
      .get(organizationId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (organization) => {
          if (load === this.loads) {
            this.profile.set({ kind: 'loaded', organization });
          }
        },
        error: (cause: unknown) => {
          if (
            load === this.loads &&
            describeApiError(cause).kind === 'not-found'
          ) {
            this.profile.set({ kind: 'not-found' });
            this.leave();
          }
        },
      });
  }
}
