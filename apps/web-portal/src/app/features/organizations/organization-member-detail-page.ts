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
  OrganizationRole,
} from '@freight-platform/models';
import { AccessControl } from '@freight-platform/permissions';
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
  formatMemberDate,
  labelOf,
  MEMBER_STATUS_LABELS,
  memberNameOf,
  ORGANIZATION_ROLE_LABELS,
  sameId,
  UNKNOWN_MEMBER_NAME,
} from './organization-labels';
import {
  availableMemberActions,
  MemberAction,
  mayManageMembers,
} from './member-actions';
import { availableRoleChanges, mayAssignRoles } from './member-roles';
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

type RolesState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loaded'; readonly roles: readonly OrganizationRole[] }
  | { readonly kind: 'failed' };

/** A role assignment or removal (`MemberRolesHandler`). */
interface RoleChange {
  readonly kind: 'assign' | 'unassign';
  readonly role: string;
}

/** Any change this page sends: a status change or a role change. */
type Change = MemberAction | RoleChange;

type MutationState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running'; readonly action: Change }
  /**
   * The outcome is not known (network, 5xx, unexpected answer): shown in the
   * dialog, which stays open; the user may send it again. Never resent alone.
   */
  | {
      readonly kind: 'failed';
      readonly action: Change;
      readonly failure: ApiErrorDescription;
    };

interface Notice {
  readonly tone: 'success' | 'error';
  readonly text: string;
}

const DONE: Readonly<Record<MemberAction, string>> = {
  suspend: 'Đã tạm ngưng thành viên.',
  reactivate: 'Đã kích hoạt lại thành viên.',
  remove: 'Đã xóa thành viên khỏi tổ chức.',
};

function doneText(change: Change): string {
  if (typeof change === 'string') {
    return DONE[change];
  }
  const label = labelOf(ORGANIZATION_ROLE_LABELS, change.role);
  return change.kind === 'assign'
    ? `Đã thêm vai trò ${label}.`
    : `Đã gỡ vai trò ${label}.`;
}

/** Shown under the server's message when the latest state was read again. */
const RELOADED = 'Thông tin thành viên đã được tải lại.';

interface ConfirmText {
  readonly heading: string;
  readonly message: string;
  readonly confirm: string;
  readonly danger: boolean;
}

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
  /** The same roles with their codes (for the role changes). */
  readonly roles: readonly { readonly code: string; readonly label: string }[];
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
 * Members ranked below the viewer can be suspended, reactivated or removed
 * (see {@link availableMemberActions}), each after a confirmation. A change is
 * sent once; its answer replaces the member shown. When the outcome is unknown
 * (network, 5xx) the user may confirm again; nothing is resent by itself.
 *
 * A new organization, member or user clears the member at once and cancels
 * requests in flight (answers to a status change made before are ignored); the
 * active organization is never changed.
 */
@Component({
  selector: 'fp-organization-member-detail-page',
  imports: [
    ButtonModule,
    ConfirmDialog,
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

  protected readonly roles = signal<RolesState>({ kind: 'idle' });
  protected readonly mutation = signal<MutationState>({ kind: 'idle' });
  /**
   * The change whose dialog is open: a confirmation, or (for an assignment,
   * sent without one) the failure whose outcome is not known.
   */
  protected readonly confirming = signal<Change | null>(null);
  protected readonly notice = signal<Notice | null>(null);

  private readonly profileRetries = new Subject<void>();
  private readonly roleRetries = new Subject<void>();
  private readonly detailRetries = new Subject<void>();
  /** The organization whose member is wanted; `null` clears the member. */
  private readonly viewed = new BehaviorSubject<Organization | null>(null);
  /** Bumped by every new organization or user: older answers are ignored. */
  private loads = 0;
  /**
   * Bumped by every new organization, member or user: the answer to a status
   * change (or a refresh after one) made before is ignored.
   */
  private epoch = 0;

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
      roles: member.roles.map((code) => ({
        code,
        label: labelOf(ORGANIZATION_ROLE_LABELS, code),
      })),
      updated: dateField('Cập nhật lần cuối', member.updatedAt),
      lifecycle,
    };
  });
  /** The member as loaded (also after a status change). */
  protected readonly member = computed(() => {
    const state = this.detail();
    return state.kind === 'loaded' ? state.member : null;
  });
  /** The status changes offered (see {@link availableMemberActions}). */
  protected readonly actions = computed(() => {
    const roles = this.roles();
    return availableMemberActions(
      this.organization(),
      this.member(),
      roles.kind === 'loaded' ? roles.roles : null,
    );
  });
  /** The role changes offered (see {@link availableRoleChanges}). */
  protected readonly roleChanges = computed(() => {
    const roles = this.roles();
    return availableRoleChanges(
      this.organization(),
      this.member(),
      roles.kind === 'loaded' ? roles.roles : null,
    );
  });
  protected readonly running = computed(
    () => this.mutation().kind === 'running',
  );
  /** The role code being assigned right now (its button shows a spinner). */
  protected readonly assigning = computed(() => {
    const state = this.mutation();
    return state.kind === 'running' &&
      typeof state.action !== 'string' &&
      state.action.kind === 'assign'
      ? state.action.role
      : null;
  });
  protected readonly rolesFailed = computed(
    () =>
      this.roles().kind === 'failed' &&
      worthRoles(this.organization()) &&
      !!this.member(),
  );
  protected readonly mutationFailure = computed(() => {
    const state = this.mutation();
    return state.kind === 'failed' ? state.failure : null;
  });
  protected readonly confirmText = computed<ConfirmText | null>(() => {
    const action = this.confirming();
    const name = this.view()?.name ?? '';
    const organization = this.organization()?.organizationName ?? '';
    if (action && typeof action !== 'string') {
      const label = labelOf(ORGANIZATION_ROLE_LABELS, action.role);
      return action.kind === 'assign'
        ? {
            heading: 'Thêm vai trò?',
            message: `Thêm vai trò ${label} cho ${name} trong tổ chức ${organization}.`,
            confirm: 'Thêm vai trò',
            danger: false,
          }
        : {
            heading: 'Gỡ vai trò?',
            message: `${name} sẽ không còn vai trò ${label} trong tổ chức ${organization}. Các vai trò khác và trạng thái thành viên được giữ nguyên.`,
            confirm: 'Gỡ vai trò',
            danger: true,
          };
    }
    switch (action) {
      case 'suspend':
        return {
          heading: 'Tạm ngưng thành viên?',
          message: `${name} sẽ không truy cập được tổ chức ${organization} cho đến khi được kích hoạt lại. Vai trò của họ được giữ nguyên.`,
          confirm: 'Tạm ngưng',
          danger: false,
        };
      case 'reactivate':
        return {
          heading: 'Kích hoạt lại thành viên?',
          message: `${name} sẽ truy cập lại được tổ chức ${organization} với các vai trò hiện có.`,
          confirm: 'Kích hoạt lại',
          danger: false,
        };
      case 'remove':
        return {
          heading: 'Xóa thành viên khỏi tổ chức?',
          message: `${name} sẽ không còn là thành viên của tổ chức ${organization}. Tài khoản người dùng của họ không bị xóa: chỉ tư cách thành viên trong tổ chức này kết thúc và được giữ lại trong lịch sử.`,
          confirm: 'Xóa khỏi tổ chức',
          danger: true,
        };
      default:
        return null;
    }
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
      tap(({ memberId }) => {
        // Another member, organization or user: forget any status change.
        this.epoch++;
        this.memberId.set(memberId);
        this.confirming.set(null);
        this.mutation.set({ kind: 'idle' });
        this.notice.set(null);
      }),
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

    // The roles' ranks decide which members the viewer outranks and which
    // roles they may grant; only asked for when status or role changes are
    // possible at all.
    combineLatest([this.viewed, this.roleRetries.pipe(startWith(undefined))])
      .pipe(
        switchMap(([organization]) =>
          organization && worthRoles(organization)
            ? this.loadRoles(organization.id)
            : of<RolesState>({ kind: 'idle' }),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.roles.set(state));
  }

  protected retryRoles(): void {
    this.roleRetries.next();
  }

  /** Opens the confirmation for `action` (only offered actions). */
  protected ask(action: MemberAction): void {
    if (this.running() || !this.actions().includes(action)) {
      return;
    }
    this.notice.set(null);
    this.mutation.set({ kind: 'idle' });
    this.confirming.set(action);
  }

  /** Opens the confirmation for removing `role` (only offered roles). */
  protected askUnassign(role: string): void {
    if (this.running() || !this.roleChanges().removable.includes(role)) {
      return;
    }
    this.notice.set(null);
    this.mutation.set({ kind: 'idle' });
    this.confirming.set({ kind: 'unassign', role });
  }

  /** Assigns `role` straight away (only offered roles; no confirmation). */
  protected assign(role: string): void {
    if (this.running()) {
      return;
    }
    this.notice.set(null);
    this.mutation.set({ kind: 'idle' });
    this.confirming.set(null);
    this.run({ kind: 'assign', role });
  }

  protected closeDialog(): void {
    if (this.running()) {
      return;
    }
    this.confirming.set(null);
    this.mutation.set({ kind: 'idle' });
  }

  /** Sends the confirmed change once; a failure is never resent by itself. */
  protected confirm(): void {
    const action = this.confirming();
    if (action) {
      this.run(action);
    }
  }

  /** Whether `change` is still offered for the member shown. */
  private allowed(change: Change): boolean {
    if (typeof change === 'string') {
      return this.actions().includes(change);
    }
    const offered = this.roleChanges();
    return change.kind === 'assign'
      ? offered.assignable.some((role) => role.code === change.role)
      : offered.removable.includes(change.role);
  }

  /** Sends `change` once, if still allowed; never resent by itself. */
  private run(action: Change): void {
    const organization = this.organization();
    const member = this.member();
    if (!organization || !member || this.running()) {
      return;
    }
    if (!this.allowed(action)) {
      this.confirming.set(null); // No longer allowed: nothing is sent.
      return;
    }
    const epoch = this.epoch;
    this.mutation.set({ kind: 'running', action });
    this.send(action, organization.id, member.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          if (epoch !== this.epoch) {
            return; // Another member, organization or user since.
          }
          this.detail.set({ kind: 'loaded', member: updated });
          this.mutation.set({ kind: 'idle' });
          this.confirming.set(null);
          this.notice.set({ tone: 'success', text: doneText(action) });
        },
        error: (cause: unknown) => {
          if (epoch === this.epoch) {
            this.mutationFailed(action, organization.id, member.id, cause);
          }
        },
      });
  }

  private send(
    action: Change,
    organizationId: string,
    memberId: string,
  ): Observable<OrganizationMember> {
    if (typeof action !== 'string') {
      return action.kind === 'assign'
        ? this.api.assignRole(organizationId, memberId, action.role)
        : this.api.removeRole(organizationId, memberId, action.role);
    }
    switch (action) {
      case 'suspend':
        return this.api.suspendMember(organizationId, memberId);
      case 'reactivate':
        return this.api.reactivateMember(organizationId, memberId);
      case 'remove':
        return this.api.removeMember(organizationId, memberId);
    }
  }

  private mutationFailed(
    action: Change,
    organizationId: string,
    memberId: string,
    cause: unknown,
  ): void {
    const failure = describeApiError(cause);
    const close = (notice: Notice | null) => {
      this.mutation.set({ kind: 'idle' });
      this.confirming.set(null);
      this.notice.set(notice);
    };
    switch (failure.kind) {
      // The session moved on (the page resets) or ended (sign-in page).
      case 'session-changed':
      case 'unauthenticated':
        close(null);
        return;
      // 403 Organization.Forbidden or OrganizationMember.NotManageable: the
      // permissions or the member's roles changed. Read both again.
      case 'forbidden':
        close({ tone: 'error', text: failure.message });
        this.refreshPermissions(organizationId);
        this.refreshMember(organizationId, memberId);
        return;
      case 'not-found':
        close(null);
        if (failure.error.errorCode === OrganizationErrorCodes.NotFound) {
          this.profile.set({ kind: 'not-found' });
          this.leave();
        } else {
          this.detail.set({ kind: 'not-found' });
        }
        return;
      // 409: changed concurrently. 422: the member's status (e.g. already
      // suspended, possibly by an earlier attempt), the organization's, the
      // last owner, the member's last role. 400 `OrganizationRole.Unknown`:
      // the organization's roles changed. Show the latest state.
      case 'conflict':
      case 'business-rule':
      case 'validation':
        close({ tone: 'error', text: `${failure.message} ${RELOADED}` });
        if (failure.error.errorCode === OrganizationErrorCodes.NotActive) {
          this.refreshPermissions(organizationId); // The organization's status.
        }
        if (failure.error.errorCode === OrganizationErrorCodes.RoleUnknown) {
          this.roleRetries.next(); // The organization's roles.
        }
        this.refreshMember(organizationId, memberId);
        return;
      default:
        // Unknown outcome: the dialog stays (or, for an assignment, comes)
        // open with the error; the user may confirm again.
        this.mutation.set({ kind: 'failed', action, failure });
        this.confirming.set(action);
    }
  }

  /** Reads the member again after a refused change (no spinner). */
  private refreshMember(organizationId: string, memberId: string): void {
    const epoch = this.epoch;
    this.api
      .getMember(organizationId, memberId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (member) => {
          if (epoch === this.epoch) {
            this.detail.set({ kind: 'loaded', member });
          }
        },
        error: (cause: unknown) => {
          if (
            epoch === this.epoch &&
            describeApiError(cause).error.errorCode ===
              OrganizationErrorCodes.MemberNotFound
          ) {
            this.detail.set({ kind: 'not-found' });
          }
        },
      });
  }

  private loadRoles(organizationId: string): Observable<RolesState> {
    return this.api.listRoles(organizationId).pipe(
      map((roles): RolesState => ({ kind: 'loaded', roles })),
      catchError((cause: unknown) => {
        const kind = describeApiError(cause).kind;
        return kind === 'session-changed' || kind === 'unauthenticated'
          ? EMPTY
          : of<RolesState>({ kind: 'failed' });
      }),
      startWith<RolesState>({ kind: 'idle' }),
    );
  }

  protected roleLabel(code: string): string {
    return labelOf(ORGANIZATION_ROLE_LABELS, code);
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

/** Whether status or role changes are possible at all (the roles are worth loading). */
function worthRoles(organization: Organization | null): boolean {
  return mayManageMembers(organization) || mayAssignRoles(organization);
}
