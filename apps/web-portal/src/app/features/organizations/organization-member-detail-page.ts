import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  ApiErrorDescription,
  describeApiError,
  OrganizationsApi,
} from '@freight-platform/api';
import { AuthSession } from '@freight-platform/auth';
import {
  Organization,
  OrganizationErrorCodes,
  OrganizationMember,
  OrganizationPermissions,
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

/** Static heading while the member is not (yet) known. */
export const MEMBER_DETAIL_HEADING = 'Chi tiết thành viên';
/** Shown for a date the API sent as null. */
export const NO_INFO = 'Chưa có thông tin';

type ProfileState =
  /** Nobody is signed in (e.g. while sign-out finishes): nothing is shown. */
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'loaded'; readonly organization: Organization }
  /** 404: no such organization, or no active membership (indistinguishable). */
  | { readonly kind: 'not-found' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

type DetailState =
  /** Not asked for: no organization yet, or this member may not be read. */
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'loaded'; readonly member: OrganizationMember }
  /** 403: the API refused; the permissions shown were out of date. */
  | { readonly kind: 'forbidden' }
  /** 404 `OrganizationMember.NotFound`: no such member in this organization. */
  | { readonly kind: 'not-found' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

interface DateField {
  readonly label: string;
  /** ISO value for `<time datetime>`; `null` when the API sent none. */
  readonly iso: string | null;
  readonly text: string;
}

interface MemberView {
  readonly member: OrganizationMember;
  readonly name: string;
  readonly unknownName: boolean;
  readonly isMe: boolean;
  readonly statusLabel: string;
  /** In the API's order (highest rank first); unknown codes shown as is. */
  readonly roleLabels: readonly string[];
  readonly updated: DateField;
  readonly lifecycle: readonly DateField[];
}

function dateField(label: string, value: string | null): DateField {
  return value
    ? { label, iso: value, text: formatMemberDate(value) }
    : { label, iso: null, text: NO_INFO };
}

/**
 * One member of one organization
 * (`GET /api/organizations/{id}/members/{memberId}`), read only.
 *
 * The organization's profile is loaded first; its own `membership` decides
 * whether the member is asked for at all (decision B1): one's own membership
 * (`membership.memberId`) always, anyone else's only with
 * ORGANIZATIONS.MEMBER.READ, as `GetMemberHandler` allows. Suspended and
 * closed organizations stay readable.
 *
 * A new organization, member or user clears the member at once and cancels
 * requests in flight; the active organization is never changed.
 */
@Component({
  selector: 'fp-organization-member-detail-page',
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
  templateUrl: './organization-member-detail-page.html',
  styleUrl: './organization-member-detail-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrganizationMemberDetailPage {
  private readonly api = inject(OrganizationsApi);
  private readonly access = inject(AccessControl);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly profile = signal<ProfileState>({ kind: 'loading' });
  protected readonly detail = signal<DetailState>({ kind: 'idle' });
  /** The member id in the URL. */
  protected readonly memberId = signal('');

  private readonly profileRetries = new Subject<void>();
  private readonly detailRetries = new Subject<void>();
  /** The organization whose member is wanted; `null` clears the member. */
  private readonly viewed = new BehaviorSubject<Organization | null>(null);
  /** Bumped by every new organization or user: older answers are ignored. */
  private loads = 0;

  protected readonly organization = computed(() => {
    const state = this.profile();
    return state.kind === 'loaded' ? state.organization : null;
  });
  protected readonly profileFailure = computed(() => {
    const state = this.profile();
    return state.kind === 'failed' ? state.failure : null;
  });
  /** MEMBER.READ in this organization's own membership (for the list link). */
  protected readonly canReadMembers = computed(() => {
    const organization = this.organization();
    return !!organization && this.mayReadAnyone(organization);
  });
  /** This member may not be read, or the API refused it (403). */
  protected readonly denied = computed(() => {
    const organization = this.organization();
    return (
      !!organization &&
      (!this.mayView(organization, this.memberId()) ||
        this.detail().kind === 'forbidden')
    );
  });
  protected readonly detailFailure = computed(() => {
    const state = this.detail();
    return state.kind === 'failed' ? state.failure : null;
  });
  protected readonly view = computed<MemberView | null>(() => {
    const state = this.detail();
    if (state.kind !== 'loaded') {
      return null;
    }
    const member = state.member;
    const name = memberNameOf(member);
    const me = this.organization()?.membership.memberId ?? '';
    const lifecycle = [dateField('Ngày tham gia', member.joinedAt)];
    if (member.status === 'SUSPENDED' || member.suspendedAt) {
      lifecycle.push(dateField('Ngày tạm ngưng', member.suspendedAt));
    }
    if (member.status === 'REMOVED' || member.leftAt) {
      lifecycle.push(dateField('Ngày rời tổ chức', member.leftAt));
    }
    return {
      member,
      name: name ?? UNKNOWN_MEMBER_NAME,
      unknownName: !name,
      isMe: sameId(member.id, me),
      statusLabel: labelOf(MEMBER_STATUS_LABELS, member.status),
      roleLabels: member.roles.map((role) =>
        labelOf(ORGANIZATION_ROLE_LABELS, role),
      ),
      updated: dateField('Cập nhật lần cuối', member.updatedAt),
      lifecycle,
    };
  });
  protected readonly heading = computed(
    () => this.view()?.name ?? MEMBER_DETAIL_HEADING,
  );
  protected readonly membersLink = computed(() => [
    '/organizations',
    this.organization()?.id ?? '',
    'members',
  ]);
  protected readonly profileLink = computed(() => [
    '/organizations',
    this.organization()?.id ?? '',
  ]);

  constructor() {
    // The organization's item shows its name, this route's the member's.
    bindBreadcrumbLabel(
      () => this.organization()?.organizationName,
      organizationRouteOf(this.route),
    );
    bindBreadcrumbLabel(() => this.view()?.name, this.route);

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
        // are ignored. The member is cleared (and its request cancelled) by
        // the `loading` or `signed-out` state below, which empties `viewed`.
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

    // The member to load: only for the organization in the URL right now, so
    // a profile and a member id from different URLs are never combined.
    const target$ = combineLatest([this.viewed, this.route.paramMap]).pipe(
      map(([organization, params]) => {
        const organizationId = params.get('organizationId') ?? '';
        return {
          organization:
            organization && sameId(organization.id, organizationId)
              ? organization
              : null,
          memberId: params.get('memberId') ?? '',
        };
      }),
      distinctUntilChanged(
        (a, b) =>
          a.organization === b.organization && a.memberId === b.memberId,
      ),
      tap(({ memberId }) => this.memberId.set(memberId)),
    );
    combineLatest([target$, this.detailRetries.pipe(startWith(undefined))])
      .pipe(
        // A new organization, member or retry cancels the request in flight,
        // so an older answer can never replace a newer one.
        switchMap(
          ([{ organization, memberId }]) =>
            organization && this.mayView(organization, memberId)
              ? this.loadMember(organization, memberId)
              : of<DetailState>({ kind: 'idle' }), // No request at all.
        ),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.detail.set(state));
  }

  protected retryProfile(): void {
    this.profileRetries.next();
  }

  protected retryDetail(): void {
    // The retry button only exists in the failed state; never twice at once.
    if (this.detail().kind === 'failed') {
      this.detailRetries.next();
    }
  }

  private mayReadAnyone(organization: Organization): boolean {
    return this.access.canFor(organization, {
      organizationPermissions: [OrganizationPermissions.MemberRead],
    });
  }

  /** One's own membership always; anyone else's with MEMBER.READ. */
  private mayView(organization: Organization, memberId: string): boolean {
    return (
      (!!memberId && sameId(memberId, organization.membership.memberId)) ||
      this.mayReadAnyone(organization)
    );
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

  private loadMember(
    organization: Organization,
    memberId: string,
  ): Observable<DetailState> {
    return this.api.getMember(organization.id, memberId).pipe(
      map((member): DetailState => ({ kind: 'loaded', member })),
      catchError((cause: unknown) => {
        const failure = describeApiError(cause);
        switch (failure.kind) {
          case 'session-changed':
          case 'unauthenticated':
            return EMPTY;
          case 'forbidden':
            this.refreshPermissions(organization.id);
            return of<DetailState>({ kind: 'forbidden' });
          case 'not-found':
            if (failure.error.errorCode === OrganizationErrorCodes.NotFound) {
              // Removed from the organization (or it is gone): the page shows
              // what the profile shows for that case.
              this.profile.set({ kind: 'not-found' });
              this.leave();
              return of<DetailState>({ kind: 'idle' });
            }
            // `OrganizationMember.NotFound`, or no code (e.g. not a GUID).
            return of<DetailState>({ kind: 'not-found' });
          default:
            return of<DetailState>({ kind: 'failed', failure });
        }
      }),
      startWith<DetailState>({ kind: 'loading' }),
    );
  }

  /** Stops asking for this organization's members (after it answered 404). */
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
   * membership as it is now. The member is not asked for again (no loop): the
   * user retries by navigating. Cancelled if the page goes away.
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
