import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  ApiErrorDescription,
  describeApiError,
  OrganizationsApi,
} from '@freight-platform/api';
import { AuthSession } from '@freight-platform/auth';
import {
  InvitationStatuses,
  Organization,
  OrganizationErrorCodes as E,
  OrganizationInvitation,
  OrganizationPermissions,
  OrganizationRole,
  PagedResult,
} from '@freight-platform/models';
import {
  bindBreadcrumbLabel,
  ConfirmDialog,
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
  InvitationCreatePanel,
  InvitationCreateRefusal,
} from './invitation-create-panel';
import {
  InvitationListFilter,
  INVITATIONS_PAGE_SIZE,
  mayManageInvitations,
  mayReadInvitations,
  mayRevokeInvitation,
  parseInvitationFilter,
} from './invitation-rules';
import {
  formatDateTime,
  INVITATION_RECIPIENT_TYPE_LABELS,
  INVITATION_STATUS_LABELS,
  labelOf,
  ORGANIZATION_ROLE_LABELS,
} from './organization-labels';
import { organizationRouteOf } from './organization-route';
import { OrganizationTabs } from './organization-tabs';

export const INVITATIONS_HEADING = 'Lời mời tổ chức';

type ProfileState =
  /** Nobody is signed in (e.g. while sign-out finishes): nothing is shown. */
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'loaded'; readonly organization: Organization }
  /** 404: no such organization, or no active membership (indistinguishable). */
  | { readonly kind: 'not-found' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

type ListState =
  /** No list is wanted (no organization yet, or no INVITATION.READ). */
  | { readonly kind: 'idle' }
  /** In flight; `previous` (same organization and user) stays on screen. */
  | {
      readonly kind: 'loading';
      readonly previous: PagedResult<OrganizationInvitation> | null;
    }
  | {
      readonly kind: 'loaded';
      readonly result: PagedResult<OrganizationInvitation>;
    }
  /** 403: the API refused; the permissions shown were out of date. */
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

type RolesState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loaded'; readonly roles: readonly OrganizationRole[] }
  | { readonly kind: 'failed' };

type RevokeState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running' }
  /** The outcome is not known: shown in the dialog, which stays open. */
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

interface Notice {
  readonly tone: 'success' | 'error';
  readonly text: string;
}

interface InvitationRow {
  readonly invitation: OrganizationInvitation;
  readonly recipientType: string;
  readonly roleLabels: readonly string[];
  readonly statusLabel: string;
  readonly expires: string;
  readonly created: string;
  readonly revocable: boolean;
}

/** Shown after the server's message when the list was read again. */
const RELOADED = 'Danh sách lời mời đã được tải lại.';

/**
 * Invitations of one organization (`GET /api/organizations/{id}/invitations`,
 * INVITATION.READ), newest first, one server page at a time; status and page
 * live in the URL. With INVITATION.MANAGE in an ACTIVE organization, the
 * viewer may create invitations (in {@link InvitationCreatePanel}, which
 * keeps the one-time token) and revoke pending ones whose roles they could
 * grant. The two permissions are independent.
 *
 * The organization's profile is loaded first: its own `membership` decides
 * what is asked for and offered (decision B1). A new organization or user
 * clears everything at once (the create panel, and its token, included) and
 * cancels requests in flight; the active organization is never changed.
 * Changes are never resent by themselves.
 */
@Component({
  selector: 'fp-organization-invitations-page',
  imports: [
    ButtonModule,
    ConfirmDialog,
    EmptyState,
    ErrorState,
    InvitationCreatePanel,
    LoadingState,
    OrganizationTabs,
    PageContainer,
    RouterLink,
    StatusTag,
  ],
  templateUrl: './organization-invitations-page.html',
  styleUrl: './organization-invitations-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrganizationInvitationsPage {
  private readonly api = inject(OrganizationsApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly statusOptions = InvitationStatuses.map((status) => ({
    value: status,
    label: INVITATION_STATUS_LABELS[status],
  }));

  protected readonly filter = signal<InvitationListFilter>({
    page: 1,
    status: null,
  });
  protected readonly profile = signal<ProfileState>({ kind: 'loading' });
  protected readonly list = signal<ListState>({ kind: 'idle' });
  protected readonly roles = signal<RolesState>({ kind: 'idle' });
  /** The create panel is open (it holds the token while it is). */
  protected readonly creating = signal(false);
  /** The invitation whose revocation is being confirmed. */
  protected readonly confirming = signal<OrganizationInvitation | null>(null);
  protected readonly revoke = signal<RevokeState>({ kind: 'idle' });
  protected readonly notice = signal<Notice | null>(null);

  private readonly profileRetries = new Subject<void>();
  private readonly listRetries = new Subject<void>();
  private readonly roleRetries = new Subject<void>();
  /** The organization whose invitations are wanted; `null` clears them. */
  private readonly viewed = new BehaviorSubject<Organization | null>(null);
  /** Bumped by every new organization or user: older answers are ignored. */
  private loads = 0;
  /** The organization (for the current user) whose list is on screen. */
  private shownFor: string | null = null;
  /** The organization (for the current user) whose roles are loaded. */
  private rolesFor: string | null = null;

  protected readonly organization = computed(() => {
    const state = this.profile();
    return state.kind === 'loaded' ? state.organization : null;
  });
  protected readonly profileFailure = computed(() => {
    const state = this.profile();
    return state.kind === 'failed' ? state.failure : null;
  });
  protected readonly heading = computed(
    () => this.organization()?.organizationName ?? INVITATIONS_HEADING,
  );
  protected readonly canRead = computed(() =>
    mayReadInvitations(this.organization()),
  );
  /** INVITATION.MANAGE here and an ACTIVE organization. */
  protected readonly canManage = computed(() =>
    mayManageInvitations(this.organization()),
  );
  /** INVITATION.MANAGE held, but the organization is not ACTIVE. */
  protected readonly manageBlocked = computed(() => {
    const organization = this.organization();
    return (
      !!organization &&
      organization.status !== 'ACTIVE' &&
      organization.membership.permissions.includes(
        OrganizationPermissions.InvitationManage,
      )
    );
  });
  /** Neither permission: nothing to show here. */
  protected readonly denied = computed(
    () =>
      !!this.organization() &&
      !this.canRead() &&
      !this.canManage() &&
      !this.manageBlocked(),
  );
  protected readonly loadedRoles = computed(() => {
    const state = this.roles();
    return state.kind === 'loaded' ? state.roles : null;
  });
  protected readonly rolesFailed = computed(
    () => this.roles().kind === 'failed' && this.canManage(),
  );
  protected readonly listForbidden = computed(
    () => this.list().kind === 'forbidden',
  );
  protected readonly result = computed(() => {
    const state = this.list();
    return state.kind === 'loaded'
      ? state.result
      : state.kind === 'loading'
        ? state.previous
        : null;
  });
  protected readonly busy = computed(() => {
    const state = this.list();
    return state.kind === 'loading' && state.previous !== null;
  });
  protected readonly listFailure = computed(() => {
    const state = this.list();
    return state.kind === 'failed' ? state.failure : null;
  });
  protected readonly pastLastPage = computed(() => {
    const result = this.result();
    return !!result && result.items.length === 0 && result.totalCount > 0;
  });
  protected readonly rows = computed<readonly InvitationRow[]>(() => {
    const organization = this.organization();
    const roles = this.loadedRoles();
    return (this.result()?.items ?? []).map((invitation) => ({
      invitation,
      recipientType: labelOf(
        INVITATION_RECIPIENT_TYPE_LABELS,
        invitation.recipientType,
      ),
      roleLabels: invitation.roles.map((role) =>
        labelOf(ORGANIZATION_ROLE_LABELS, role),
      ),
      statusLabel: labelOf(INVITATION_STATUS_LABELS, invitation.status),
      expires: formatDateTime(invitation.expiresAt),
      created: formatDateTime(invitation.createdAt),
      revocable: mayRevokeInvitation(organization, invitation, roles),
    }));
  });
  protected readonly anyRevocable = computed(() =>
    this.rows().some((row) => row.revocable),
  );
  protected readonly revoking = computed(
    () => this.revoke().kind === 'running',
  );
  protected readonly revokeFailure = computed(() => {
    const state = this.revoke();
    return state.kind === 'failed' ? state.failure : null;
  });
  protected readonly confirmMessage = computed(() => {
    const invitation = this.confirming();
    return invitation
      ? `Lời mời gửi tới ${invitation.recipient} sẽ không dùng được nữa và không thể khôi phục. Nếu cần, bạn có thể tạo lời mời mới cho người nhận này.`
      : '';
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
        // are ignored, and everything of the previous one is dropped: the
        // create panel (with any token) closes, a revocation is forgotten.
        tap(() => {
          this.loads++;
          this.creating.set(false);
          this.confirming.set(null);
          this.revoke.set({ kind: 'idle' });
          this.notice.set(null);
        }),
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
        map(parseInvitationFilter),
        tap((filter) => this.filter.set(filter)),
      ),
      this.listRetries.pipe(startWith(undefined)),
    ])
      .pipe(
        // A new organization, filter, page or reload cancels the request in
        // flight, so an older answer can never replace a newer one.
        switchMap(([organization, filter]) => {
          if (!organization || !mayReadInvitations(organization)) {
            this.shownFor = null;
            return of<ListState>({ kind: 'idle' }); // No request at all.
          }
          const previous =
            organization.id === this.shownFor ? this.result() : null;
          this.shownFor = organization.id;
          return this.loadInvitations(organization, filter, previous);
        }),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.list.set(state));

    // The roles' ranks decide which roles may be granted on an invitation and
    // which invitations may be revoked; only asked for when that is possible.
    combineLatest([this.viewed, this.roleRetries.pipe(startWith(undefined))])
      .pipe(
        switchMap(([organization]) => {
          if (!organization || !mayManageInvitations(organization)) {
            this.rolesFor = null;
            return of<RolesState>({ kind: 'idle' });
          }
          // A reload keeps the roles on screen (an open create panel stays).
          const keep =
            this.roles().kind === 'loaded' && organization.id === this.rolesFor;
          this.rolesFor = organization.id;
          return this.loadRoles(organization.id, keep);
        }),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.roles.set(state));
  }

  protected retryProfile(): void {
    this.profileRetries.next();
  }

  protected retryList(): void {
    this.listRetries.next();
  }

  protected retryRoles(): void {
    this.roleRetries.next();
  }

  protected changeStatus(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.navigate({ status: value || null, page: null });
  }

  protected clearFilters(): void {
    this.navigate({ status: null, page: null });
  }

  protected goToPage(page: number): void {
    // The pager stays focusable while busy (aria-disabled), so ignore it here.
    if (this.busy()) {
      return;
    }
    this.navigate({ page: page > 1 ? page : null });
  }

  protected openCreate(): void {
    if (!this.canManage() || !this.loadedRoles()) {
      return;
    }
    this.notice.set(null);
    this.creating.set(true);
  }

  protected closeCreate(): void {
    this.creating.set(false);
  }

  protected invitationCreated(): void {
    this.listRetries.next(); // Show it in the list (no token there).
  }

  protected createRefused(refusal: InvitationCreateRefusal): void {
    const organization = this.organization();
    if (!organization) {
      return;
    }
    switch (refusal) {
      case 'list':
        this.listRetries.next();
        return;
      case 'roles':
        this.roleRetries.next();
        return;
      case 'permissions':
        this.refreshPermissions(organization.id);
        return;
      case 'not-found':
        this.creating.set(false);
        this.profile.set({ kind: 'not-found' });
        this.leave();
        return;
    }
  }

  /** Opens the confirmation for revoking `invitation` (only revocable ones). */
  protected askRevoke(row: InvitationRow): void {
    if (this.revoking() || !row.revocable) {
      return;
    }
    this.notice.set(null);
    this.revoke.set({ kind: 'idle' });
    this.confirming.set(row.invitation);
  }

  protected closeDialog(): void {
    if (this.revoking()) {
      return;
    }
    this.confirming.set(null);
    this.revoke.set({ kind: 'idle' });
  }

  /** Sends the confirmed revocation once; a failure is never resent by itself. */
  protected confirmRevoke(): void {
    const invitation = this.confirming();
    const organization = this.organization();
    if (!invitation || !organization || this.revoking()) {
      return;
    }
    if (!mayRevokeInvitation(organization, invitation, this.loadedRoles())) {
      this.confirming.set(null); // No longer allowed: nothing is sent.
      return;
    }
    const load = this.loads;
    this.revoke.set({ kind: 'running' });
    this.api
      .revokeInvitation(organization.id, invitation.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          if (load !== this.loads) {
            return; // Another organization or user since.
          }
          this.closeRevoke({
            tone: 'success',
            text: `Đã thu hồi lời mời gửi tới ${invitation.recipient}.`,
          });
          this.listRetries.next();
        },
        error: (cause: unknown) => {
          if (load === this.loads) {
            this.revokeFailed(organization.id, describeApiError(cause));
          }
        },
      });
  }

  private closeRevoke(notice: Notice | null): void {
    this.revoke.set({ kind: 'idle' });
    this.confirming.set(null);
    this.notice.set(notice);
  }

  private revokeFailed(
    organizationId: string,
    failure: ApiErrorDescription,
  ): void {
    const code = failure.error.errorCode;
    switch (failure.kind) {
      // The session moved on (the page resets) or ended (sign-in page).
      case 'session-changed':
      case 'unauthenticated':
        this.closeRevoke(null);
        return;
      // 403 Organization.Forbidden or OrganizationRole.NotGrantable: the
      // permissions or roles changed. Read the profile and the list again.
      case 'forbidden':
        this.closeRevoke({ tone: 'error', text: failure.message });
        this.refreshPermissions(organizationId);
        this.listRetries.next();
        return;
      case 'not-found':
        if (code === E.NotFound) {
          this.closeRevoke(null);
          this.profile.set({ kind: 'not-found' });
          this.leave();
        } else {
          // Invitation.NotFound (or no code): gone from this organization.
          this.closeRevoke({
            tone: 'error',
            text: `${failure.message} ${RELOADED}`,
          });
          this.listRetries.next();
        }
        return;
      // 409: changed concurrently. 422: no longer pending (expired,
      // accepted, rejected, already revoked, possibly by an earlier attempt)
      // or the organization's status. Show the latest list.
      case 'conflict':
      case 'business-rule':
      case 'validation':
        this.closeRevoke({
          tone: 'error',
          text: `${failure.message} ${RELOADED}`,
        });
        if (code === E.NotActive) {
          this.refreshPermissions(organizationId);
        }
        this.listRetries.next();
        return;
      default:
        // Unknown outcome: the dialog stays open with the error; the user
        // may confirm again (a revocation already made answers 422).
        this.revoke.set({ kind: 'failed', failure });
    }
  }

  private navigate(queryParams: Record<string, string | number | null>) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
    });
  }

  private loadProfile(organizationId: string): Observable<ProfileState> {
    return this.api.get(organizationId).pipe(
      map((organization): ProfileState => ({ kind: 'loaded', organization })),
      catchError((cause: unknown) => {
        const failure = describeApiError(cause);
        switch (failure.kind) {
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

  private loadInvitations(
    organization: Organization,
    filter: InvitationListFilter,
    previous: PagedResult<OrganizationInvitation> | null,
  ): Observable<ListState> {
    return this.api
      .listInvitations(organization.id, {
        status: filter.status ?? undefined,
        page: filter.page,
        pageSize: INVITATIONS_PAGE_SIZE,
      })
      .pipe(
        map((result): ListState => ({ kind: 'loaded', result })),
        catchError((cause: unknown) => {
          const failure = describeApiError(cause);
          switch (failure.kind) {
            case 'session-changed':
            case 'unauthenticated':
              return EMPTY;
            case 'forbidden':
              this.refreshPermissions(organization.id);
              return of<ListState>({ kind: 'forbidden' });
            case 'not-found':
              this.profile.set({ kind: 'not-found' });
              this.leave();
              return of<ListState>({ kind: 'idle' });
            default:
              return of<ListState>({ kind: 'failed', failure });
          }
        }),
        startWith<ListState>({ kind: 'loading', previous }),
      );
  }

  private loadRoles(
    organizationId: string,
    keep: boolean,
  ): Observable<RolesState> {
    const roles$ = this.api.listRoles(organizationId).pipe(
      map((roles): RolesState => ({ kind: 'loaded', roles })),
      catchError((cause: unknown) => {
        const kind = describeApiError(cause).kind;
        return kind === 'session-changed' || kind === 'unauthenticated'
          ? EMPTY
          : of<RolesState>({ kind: 'failed' });
      }),
    );
    return keep ? roles$ : roles$.pipe(startWith<RolesState>({ kind: 'idle' }));
  }

  /** Stops asking for this organization (after it answered 404). */
  private leave(): void {
    const load = this.loads;
    queueMicrotask(() => {
      if (load === this.loads) {
        this.viewed.next(null);
      }
    });
  }

  /**
   * After a 403 (or 422 NotActive), reads the profile again so the tabs and
   * this page reflect the membership as it is now. Nothing is resent. The
   * list is not asked for again here (no loop). Cancelled if the page goes
   * away.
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
